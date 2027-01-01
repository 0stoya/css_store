import { createSign, randomBytes } from "node:crypto";
import { magentoGraphQL } from "@/lib/magento/client";
import { getPunchOutConfig, type PunchOutConfig } from "@/lib/punchout/config";

const snapshot = "mutation StorePunchOutProfiles($proof:String!){cssPunchOutRegistry(proof:$proof)}";

// Server-only. Never serve an old profile on an outage or after disable/rotation.
export async function runtimeConfig(env = process.env): Promise<PunchOutConfig> {
  if (env.PUNCHOUT_CONFIG_SOURCE && !["commerce","environment"].includes(env.PUNCHOUT_CONFIG_SOURCE)) {
    throw new Error("Invalid PunchOut profile source.");
  }
  if (env.PUNCHOUT_CONFIG_SOURCE !== "commerce" || env.PUNCHOUT_ENABLED?.trim() !== "1") {
    return getPunchOutConfig(env);
  }
  if (env.PUNCHOUT_AUTH_MODE !== "fluid_exchange") throw new Error("Commerce requires Fluid exchange.");
  const store = env.MAGENTO_STORE_CODE?.trim() || "default";
  const time = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(24).toString("hex");
  const signed = ["css-punchout-registry-v1", env.PUNCHOUT_ASSERTION_ISSUER?.trim(),
    env.PUNCHOUT_ASSERTION_AUDIENCE?.trim(), env.PUNCHOUT_ASSERTION_KEY_ID?.trim(), store, time, nonce].join("\n");
  const key = Buffer.from(env.PUNCHOUT_ASSERTION_PRIVATE_KEY_B64 || "", "base64");
  const signature = createSign("RSA-SHA256").update(signed).sign(key, "base64");
  const result = await magentoGraphQL<{cssPunchOutRegistry:string}>(snapshot, {proof:[time,nonce,signature].join(".")});
  const profiles = JSON.parse(result.cssPunchOutRegistry);
  if (!Array.isArray(profiles)) throw new Error("Invalid PunchOut registry.");
  if (!profiles.length) return {enabled:false};
  for (const p of profiles) {
    if (p.buyerLinks?.length) {
      if (p.customerIds!==undefined || !Array.isArray(p.mappedCustomerIds)) throw new Error("Ambiguous account pool.");
      p.customerIds=p.mappedCustomerIds;
    } else if (p.mappedCustomerIds!==undefined) throw new Error("Missing buyer mapping.");
    if (!/^[a-f0-9]{64}$/.test(p.digest) || !Number.isSafeInteger(p.revision) || p.revision < 1 ||
        p.priceTaxBasis !== "EX_VAT" || !Array.isArray(p.customerIds)) throw new Error("Invalid managed profile.");
  }
  const config = getPunchOutConfig({
    ...env, PUNCHOUT_RESERVED_CUSTOMER_IDS:profiles.flatMap(p=>p.customerIds).join(","),
    PUNCHOUT_PROFILES_JSON:JSON.stringify(profiles.map(p=>({...p,sharedSecret:p.digest}))),
  });
  if (!config.enabled) throw new Error("Invalid PunchOut configuration.");
  config.profiles.forEach((profile,i)=>{
    profile.secretDigest = profiles[i].digest;
    profile.sharedSecret = "";
    profile.revision = profiles[i].revision;
    const links=profiles[i].buyerLinks;
    if (links !== undefined) {
      if (!Array.isArray(links) || links.length>100 || links.some(link=>!link || typeof link.user!=="string" ||
          !/^[A-Za-z0-9_-]{1,64}$/.test(link.user) || !profile.customerIds.includes(link.customer)) ||
          new Set(links.map(l=>l.user)).size!==links.length || new Set(links.map(l=>l.customer)).size!==links.length)
        throw new Error("Invalid buyer mapping.");
      profile.buyerLinks=links;
    }
    if (profiles[i].inboundShipTo) {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(profiles[i].inboundShipTo)) throw new Error("Invalid site code.");
      profile.inboundShipTo = profiles[i].inboundShipTo;
    }
  });
  return config;
}

export async function managedReservation(token: string) {
  const result = await magentoGraphQL<{css_punchout_reserved:boolean}>(
    "query MyPunchOutReservation { css_punchout_reserved }", {}, token,
  );
  if (typeof result.css_punchout_reserved !== "boolean") throw new Error("Cannot verify technical account.");
  return result.css_punchout_reserved;
}
