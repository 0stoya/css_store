import {randomUUID} from "node:crypto";
import {SaxesParser} from "saxes";

export function check(value) {
  if (!value) throw new Error("Invalid simulator input");
}
export const escape = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&apos;");

export function setup(secret, callback) {
  const id = randomUUID() + "@mos.test", cookie = randomUUID();
  const credential = (role, identity, extra="") =>
    '<'+role+'><Credential domain="NetworkID"><Identity>'+identity+'</Identity>'+extra+'</Credential>'+
    (role==="Sender" ? '<UserAgent>CSS MOS buyer</UserAgent>' : '')+'</'+role+'>';
  const xml = '<?xml version="1.0" encoding="UTF-8"?>'+
    '<cXML version="1.2.067" timestamp="'+new Date().toISOString()+'" payloadID="'+id+'"><Header>'+
    credential("From","MOS_BUYER")+credential("To","CSS")+credential("Sender","MOS_NETWORK",
      '<SharedSecret>'+escape(secret)+'</SharedSecret>')+
    '</Header><Request deploymentMode="test"><PunchOutSetupRequest operation="create">'+
    '<BuyerCookie>'+cookie+'</BuyerCookie><BrowserFormPost><URL>'+escape(callback)+'</URL>'+
    '</BrowserFormPost></PunchOutSetupRequest></Request></cXML>';
  return {id,cookie,xml};
}

function parse(xml) {
  check(Buffer.byteLength(xml)<=1048576);
  const parser = new SaxesParser(), stack = [];
  let root, count=0;
  parser.on("doctype",()=>check(false));
  parser.on("opentag",({name,attributes})=>{
    check(++count<=15000 && stack.length<24);
    const node={name,attributes,children:[],text:""};
    if (!stack.length) root=node;
    else stack.at(-1).children.push(node);
    stack.push(node);
  });
  parser.on("closetag",()=>stack.pop());
  parser.on("text",s=>{if(stack.length) stack.at(-1).text+=s;});
  parser.on("cdata",()=>check(false));
  parser.write(xml).close();
  check(root?.name==="cXML" && root.attributes.payloadID);
  return root;
}
function one(node,...path) {
  for (const name of path) {
    const matches=node.children.filter(n=>n.name===name);
    check(matches.length===1);
    node=matches[0];
  }
  return node;
}
function value(node,...path) {
  const leaf=one(node,...path);
  check(!leaf.children.length && leaf.text.trim());
  return leaf.text.trim();
}
export function startPage(xml,origin) {
  const response=one(parse(xml),"Response");
  check(one(response,"Status").attributes.code==="200");
  const start=value(response,"PunchOutSetupResponse","StartPage","URL");
  check(start.startsWith(origin+"/punchout/session/") &&
    /^[A-Za-z0-9_-]{43}$/.test(start.slice((origin+"/punchout/session/").length)));
  return start;
}

function micros(s) {
  check(/^\d{1,10}(?:\.\d{1,6})?$/.test(s));
  const [whole,fraction=""]=s.split(".");
  return BigInt(whole)*1000000n+BigInt(fraction.padEnd(6,"0"));
}
export function receive(form,pending) {
  check(pending && pending.expires>Date.now() && form.size===1);
  const raw=form.get(pending.field);
  check(raw);
  const xml=pending.field==="cXML-base64" ? Buffer.from(raw,"base64").toString("utf8") : raw;
  if(pending.field==="cXML-base64") check(Buffer.from(xml).toString("base64")===raw);
  const message=one(parse(xml),"Message");
  check(message.attributes.deploymentMode==="test" && message.attributes.inReplyTo===pending.id);
  const order=one(message,"PunchOutOrderMessage");
  check(value(order,"BuyerCookie")===pending.cookie);
  const header=one(order,"PunchOutOrderMessageHeader");
  const total=one(header,"Total","Money");
  check(header.attributes.operationAllowed==="create" && total.attributes.currency==="GBP" &&
    !total.children.length && /^\d{1,14}\.\d{2}$/.test(total.text));
  const items=order.children.filter(n=>n.name==="ItemIn");
  check(items.length>0 && items.length<=250);
  let sum=0n;
  const rows=items.map(item=>{
    const detail=one(item,"ItemDetail"), price=one(detail,"UnitPrice","Money");
    const quantity=item.attributes.quantity;
    check(price.attributes.currency==="GBP" && !price.children.length && micros(quantity)>0n);
    sum+=micros(quantity)*micros(price.text);
    return [value(item,"ItemID","SupplierPartID"),value(detail,"Description"),quantity,
      value(detail,"UnitOfMeasure"),price.text];
  });
  check((sum+5000000000n)/10000000000n===BigInt(total.text.replace(".","")));
  return {rows,total:total.text};
}
