import { createHash, createSign, randomBytes, timingSafeEqual } from "node:crypto";
import type { PunchOutConfig } from "./config";
import type { parseInbound } from "./cxml";

type Order = ReturnType<typeof parseInbound>;
type Config = Extract<PunchOutConfig,{enabled:true}>;
export const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
export function basketDigest(lines:Order["lines"]) {
  return hash(JSON.stringify(lines.map(l=>[l.supplierPartId,l.quantity,l.unitPrice,l.currency,l.uom])));
}

export function partner(config:Config,o:Order) {
  const p=config.profiles.find(candidate=>(["from","to","sender"] as const).every(k=>
    candidate.credentials[k].domain===o[k].domain && candidate.credentials[k].identity===o[k].identity));
  if(!p?.revision || !p.secretDigest || !p.inboundShipTo || p.inboundShipTo!==o.site ||
    p.deploymentMode!==o.mode || !o.payload || o.payload.length>512 || !o.time ||
    !Number.isFinite(Date.parse(o.time)) || Math.abs(Date.parse(o.time)-Date.now())>config.maxClockSkewSeconds*1000 ||
    !timingSafeEqual(Buffer.from(p.secretDigest,"hex"),Buffer.from(hash(o.secret),"hex"))) return null;
  return p;
}

export function envelope(config:Config,o:Order,p:Config["profiles"][number],requester?:string) {
  const key=config.assertion;
  if(!key) throw new Error("Missing signing configuration.");
  const body=JSON.stringify({company:p.companyId,partner:p.id,revision:p.revision,site:o.site,mode:o.mode,
    po:o.po,request:hash(o.ref),payload:hash(o.payload),total:o.total,
    lines:o.lines.map(l=>[l.supplierPartId,l.quantity,Math.round(l.unitPrice*100),l.uom]),requester});
  const time=Math.floor(Date.now()/1000), nonce=randomBytes(24).toString("hex");
  const message=["css-inbound-v1",key.issuer,key.audience,key.keyId,p.storeCode,time,nonce,hash(body)].join("\n");
  const sig=createSign("RSA-SHA256").update(message).sign(key.privateKeyPem,"base64");
  return {body,proof:[time,nonce,sig].join(".")};
}
