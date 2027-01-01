import { randomUUID } from "node:crypto";
import { magentoGraphQL } from "@/lib/magento/client";
import { runtimeConfig } from "@/lib/punchout/managed";
import { parseInbound,buildPunchOutStatusResponse } from "@/lib/punchout/cxml";
import { readBoundedTextBody } from "@/lib/punchout/http";
import { PunchOutSessionStore } from "@/lib/punchout/session";
import { partner,envelope,hash,basketDigest } from "@/lib/punchout/inbound";

export const runtime="nodejs";
const submit="mutation ReceivePO($body:String!,$proof:String!){cssReceivePunchOutOrder(body:$body,proof:$proof)}";
function reply(code:number,label:string) {
  return new Response(buildPunchOutStatusResponse({payloadId:randomUUID()+"@css-store",timestamp:new Date().toISOString(),
    code,text:label,message:label}),{status:code,headers:{"Content-Type":"text/xml; charset=utf-8","Cache-Control":"no-store"}});
}
export async function POST(request:Request) {
  if(process.env.PUNCHOUT_CONFIG_SOURCE!=="commerce" || process.env.PUNCHOUT_INBOUND_ENABLED!=="1")
    return reply(404,"Disabled");
  if(!/^(text\/xml|application\/(xml|cxml))(\s*;|$)/i.test(request.headers.get("content-type")||""))
    return reply(415,"XML required");
  try {
    const config=await runtimeConfig();
    if(!config.enabled) return reply(404,"Disabled");
    let order;
    try { order=parseInbound(await readBoundedTextBody(request,config.maxBodyBytes),config.maxBodyBytes); }
    catch {return reply(400,"Invalid purchase order");}
    const p=partner(config,order);
    if(!p || order.mode!=="test") return reply(403,"Partner denied");
    const db=new PunchOutSessionStore(config.sessionDbPath);
    let requester:string|undefined;
    try {
      if(p.buyerLinks?.length) {
        const customer=db.returnedCustomer(p.id,hash(order.ref));
        requester=p.buyerLinks.find(l=>l.customer===customer)?.user;
        if(!requester) return reply(409,"Unmapped returned basket");
      }
      if(!db.matchesReturn(p,hash(order.ref),basketDigest(order.lines))) return reply(409,"Basket mismatch");
    } finally { db.close(); }
    const {cssReceivePunchOutOrder:status}=await magentoGraphQL<{cssReceivePunchOutOrder:string}>(submit,envelope(config,order,p,requester));
    if(status==="CONFLICT") return reply(409,"Conflicting order");
    if(["TEST","DUPLICATE"].includes(status)) return reply(200,status);
  } catch { /* Never log cXML, credentials or GraphQL input. */ }
  return reply(503,"Receipt unconfirmed");
}
