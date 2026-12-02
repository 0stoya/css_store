import { getMagentoConfig } from "@/lib/config";
import { validDelegationToken } from "@/lib/delegation-session";
import { validBrowserGeneration } from "@/lib/delegated-origin";

type DelegationStatus = {
  actor_user_id: number;
  actor_name: string;
  target_user_id: number;
  target_name: string;
  company_id: number;
  expires_at: number;
  browser_generation: string | null;
  checkout_available: boolean;
};

async function request<T>(query: string, variables: Record<string, unknown>, token?: string) {
  if (token !== undefined && !validDelegationToken(token)) throw new Error("Invalid delegated session.");
  const { graphqlUrl, storeCode } = getMagentoConfig();
  const response = await fetch(graphqlUrl, {
    method: "POST",
    headers: {
      Store: storeCode,
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json() as { data?: T; errors?: unknown[] };
  if (!response.ok || body.errors?.length || !body.data) throw new Error("Delegated session unavailable.");
  return body.data;
}

function validId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
}

function validExpiry(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isInteger(value)) return false;
  const ttl = value - Math.floor(Date.now() / 1000);
  return ttl > 0 && ttl <= 900;
}

export async function exchangeDelegation(code: string, verifier: string) {
  const data = await request<{ cssExchangeCompanyImpersonation: { token: string; expires_at: number } }>(
    "mutation StoreDelegationExchange($code: String!, $verifier: String!) { cssExchangeCompanyImpersonation(code: $code, code_verifier: $verifier) { token expires_at } }",
    { code, verifier },
  );
  const result = data.cssExchangeCompanyImpersonation;
  if (!result || !validDelegationToken(result.token) || !validExpiry(result.expires_at)) {
    throw new Error("Invalid delegated exchange.");
  }
  return result;
}

export async function getDelegationStatus(token: string) {
  const data = await request<{ css_company_impersonation_status: DelegationStatus }>(
    "query StoreDelegationStatus { css_company_impersonation_status { actor_user_id actor_name target_user_id target_name company_id expires_at browser_generation checkout_available } }",
    {}, token,
  );
  const status = data.css_company_impersonation_status;
  if (!status || !validId(status.actor_user_id) || !validId(status.target_user_id)
    || status.actor_user_id === status.target_user_id || !validId(status.company_id)
    || typeof status.actor_name !== "string" || typeof status.target_name !== "string"
    || !validExpiry(status.expires_at) || typeof status.checkout_available !== "boolean"
    || (status.browser_generation !== null && !validBrowserGeneration(status.browser_generation))
    || (status.checkout_available && status.browser_generation === null)) {
    throw new Error("Invalid delegated session status.");
  }
  return status;
}

export async function stopDelegation(token: string) {
  const data = await request<{ cssStopCompanyImpersonation: boolean }>(
    "mutation StoreDelegationStop { cssStopCompanyImpersonation }", {}, token,
  );
  if (data.cssStopCompanyImpersonation !== true) throw new Error("Session exit was not confirmed.");
}
