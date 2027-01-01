import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import * as crypto from "node:crypto";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import load from "./helpers/load-typescript.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const config=load(root,"lib/punchout/config.ts",{"node:path":path});
const security=load(root,"lib/punchout/security.ts",{"node:crypto":crypto});
const {PunchOutSessionStore}=load(root,"lib/punchout/session.ts",{"node:crypto":crypto,"node:sqlite":{DatabaseSync}});
const {privateKey,publicKey}=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
const secret=crypto.randomBytes(32).toString("hex");
const cred=identity=>({domain:"NetworkID",identity});
const profile={
  id:"a",companyId:12,storeCode:"default",customerIds:[17],allowedReturnHosts:["buyer.example.org"],
  priceTaxBasis:"EX_VAT",deploymentMode:"test",credentials:{from:cred("buyer"),to:cred("shop"),sender:cred("network")},
  revision:3,digest:crypto.createHash("sha256").update(secret).digest("hex"),
};
const env={NODE_ENV:"production",PUNCHOUT_CONFIG_SOURCE:"commerce",PUNCHOUT_ENABLED:"1",
  PUNCHOUT_AUTH_MODE:"fluid_exchange",PUNCHOUT_ASSERTION_ISSUER:"store",PUNCHOUT_ASSERTION_AUDIENCE:"commerce",
  PUNCHOUT_ASSERTION_KEY_ID:"key",PUNCHOUT_ASSERTION_PRIVATE_KEY_B64:Buffer.from(privateKey.export({type:"pkcs8",format:"pem"})).toString("base64"),
  PUNCHOUT_SESSION_DB_PATH:"/tmp/unused",PUNCHOUT_STORE_ORIGIN:"https://store.example.org"};
function managed(request) {
  return load(root,"lib/punchout/managed.ts",{"node:crypto":crypto,"@/lib/punchout/config":config,
    "@/lib/magento/client":{magentoGraphQL:request}});
}

test("signed Commerce profile, secret rotation, mode, session revision and disable",async()=>{
  const nonces=new Set();
  let profiles=[profile];
  const service=managed(async(query,{proof})=>{
    assert.match(query,/cssPunchOutRegistry/);
    const [time,nonce,signature]=proof.split(".");
    const msg=["css-punchout-registry-v1","store","commerce","key","default",time,nonce].join("\n");
    assert.ok(crypto.verify("RSA-SHA256",Buffer.from(msg),publicKey,Buffer.from(signature,"base64")));
    assert.ok(!nonces.has(nonce));nonces.add(nonce);
    return {cssPunchOutRegistry:JSON.stringify(profiles)};
  });
  const cfg=await service.runtimeConfig(env);
  const req={...profile.credentials,sender:{...profile.credentials.sender,sharedSecret:secret},
    operation:"create",buyerCookie:"cookie",payloadId:"req",timestamp:new Date().toISOString(),
    deploymentMode:"test",browserFormPost:"https://buyer.example.org/return"};
  const {setup}=security.validatePunchOutSetup(req,cfg);
  assert.throws(()=>security.validatePunchOutSetup({...req,deploymentMode:"production"},cfg));
  assert.throws(()=>security.validatePunchOutSetup({...req,sender:{...req.sender,sharedSecret:profile.digest}},cfg));
  const db=new PunchOutSessionStore(":memory:");
  const entry=db.create(setup,cfg.profiles[0],cfg);
  assert.equal(db.peekEntry(entry.entryToken).revision,3);
  const {browserToken}=db.consumeEntryToken(entry.entryToken);
  const active=load(root,"lib/punchout/active-session.ts",{
    "@/lib/punchout/browser-session":{getPunchOutBrowserToken:async()=>browserToken},
    "@/lib/punchout/managed":{runtimeConfig:()=>service.runtimeConfig(env)},
    "@/lib/punchout/session":{PunchOutSessionStore:class {
      getActiveByBrowserToken(t){return db.getActiveByBrowserToken(t);}
      close(){}
    }},
  });
  assert.equal((await active.getActivePunchOutSession()).profile.id,"a");
  profiles=[{...profile,revision:4,digest:"a".repeat(64)}];
  assert.equal(await active.getActivePunchOutSession(),null);
  const changed=await service.runtimeConfig(env);
  assert.throws(()=>security.validatePunchOutSetup(req,changed));
  profiles=[];
  assert.equal((await service.runtimeConfig(env)).enabled,false);
  db.close();
});
test("no environment fallback on outage or malformed managed reservation",async()=>{
  await assert.rejects(managed(async()=>{throw Error("offline")}).runtimeConfig(env),/offline/);
  await assert.rejects(managed(async()=>({})).managedReservation("shopper"));
  assert.equal(await managed(async()=>({css_punchout_reserved:true})).managedReservation("reserved"),true);
});

test("mapped accounts cannot silently become a legacy pool",async()=>{
  const read=async p=>managed(async()=>({cssPunchOutRegistry:JSON.stringify([p])})).runtimeConfig(env);
  const p={...profile,customerIds:undefined,mappedCustomerIds:[17],buyerLinks:[{user:"test-buyer",customer:17}]};
  assert.equal((await read(p)).profiles[0].buyerLinks[0].customer,17);
  await assert.rejects(read({...p,customerIds:[17]}));
  await assert.rejects(read({...p,buyerLinks:[]}));
  await assert.rejects(read({...p,buyerLinks:[{user:"test-buyer",customer:98}]}));
});
