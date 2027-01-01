import { SaxesParser, type SaxesTagPlain } from "saxes";

export type PunchOutCredential = { domain: string; identity: string };
export type PunchOutSetupRequest = {
  payloadId: string;
  timestamp: string;
  version: string | null;
  from: PunchOutCredential;
  to: PunchOutCredential;
  sender: PunchOutCredential & { sharedSecret: string };
  operation: string;
  deploymentMode?: string;
  uniqueNames?: string[];
  buyerCookie: string;
  browserFormPost: string;
};
type XmlNode = { name: string; attributes: Record<string, string>; text: string; children: XmlNode[] };

export class PunchOutCxmlError extends Error {
  constructor(message: string) { super(message); this.name = "PunchOutCxmlError"; }
}

function localName(name: string) {
  const pieces = name.split(":");
  return pieces[pieces.length - 1];
}
function attributes(tag: SaxesTagPlain) {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(tag.attributes)) result[localName(name)] = String(value);
  return result;
}
function oneChild(node: XmlNode, name: string) {
  const found = node.children.filter((child) => child.name === name);
  if (found.length !== 1) throw new PunchOutCxmlError("Expected exactly one " + name + " element.");
  return found[0];
}
function nodeText(node: XmlNode, label: string) {
  const value = node.text.trim();
  if (!value) throw new PunchOutCxmlError(label + " is required.");
  return value;
}
function credential(parent: XmlNode, label: string) {
  const node = oneChild(parent, "Credential");
  const domain = node.attributes.domain?.trim() || "";
  if (!domain) throw new PunchOutCxmlError(label + " credential domain is required.");
  return { domain, identity: nodeText(oneChild(node, "Identity"), label + " identity"), node };
}

function documentRoot(xml: string, maxBodyBytes: number, order = false) {
  if (!xml.trim()) throw new PunchOutCxmlError("cXML request body is empty.");
  if (Buffer.byteLength(xml, "utf8") > maxBodyBytes) throw new PunchOutCxmlError("cXML request body is too large.");

  const roots: XmlNode[] = [];
  const stack: XmlNode[] = [];
  let nodeCount = 0;
  const parser = new SaxesParser({ xmlns: false });

  parser.on("doctype", (doctype) => {
    if (order || doctype.includes("[") || /<!ENTITY/i.test(doctype)) {
      throw new PunchOutCxmlError("Internal DTD/entity declarations are not accepted.");
    }
  });
  parser.on("opentag", (tag) => {
    nodeCount += 1;
    if (nodeCount > (order ? 4096 : 512)) throw new PunchOutCxmlError("cXML document contains too many elements.");
    if (stack.length >= 32) throw new PunchOutCxmlError("cXML document is too deeply nested.");
    if (order && (tag.name.includes(":") || Object.keys(tag.attributes).some(k=>k.includes(":") && k!=="xml:lang"))) {
      throw new PunchOutCxmlError("Unexpected namespace.");
    }
    const node: XmlNode = { name: localName(tag.name), attributes: attributes(tag), text: "", children: [] };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node); else roots.push(node);
    stack.push(node);
  });
  const appendText = (value: string) => { const current = stack[stack.length - 1]; if (current) current.text += value; };
  parser.on("text", appendText);
  parser.on("cdata", appendText);
  parser.on("closetag", () => { stack.pop(); });

  try { parser.write(xml).close(); }
  catch (error) {
    if (error instanceof PunchOutCxmlError) throw error;
    throw new PunchOutCxmlError("Malformed cXML request.");
  }

  if (roots.length !== 1 || roots[0].name !== "cXML") throw new PunchOutCxmlError("Expected one cXML document root.");
  return roots[0];
}

export function parsePunchOutSetupRequest(xml: string, maxBodyBytes = 262144): PunchOutSetupRequest {
  const root = documentRoot(xml, maxBodyBytes);
  const header = oneChild(root, "Header");
  const setup = oneChild(oneChild(root, "Request"), "PunchOutSetupRequest");
  const from = credential(oneChild(header, "From"), "From");
  const to = credential(oneChild(header, "To"), "To");
  const sender = credential(oneChild(header, "Sender"), "Sender");
  const payloadId = root.attributes.payloadID?.trim() || "";
  const timestamp = root.attributes.timestamp?.trim() || "";
  if (!payloadId) throw new PunchOutCxmlError("cXML payloadID is required.");
  if (!timestamp) throw new PunchOutCxmlError("cXML timestamp is required.");

  return {
    payloadId,
    timestamp,
    version: root.attributes.version?.trim() || null,
    from: { domain: from.domain, identity: from.identity },
    to: { domain: to.domain, identity: to.identity },
    sender: {
      domain: sender.domain,
      identity: sender.identity,
      sharedSecret: nodeText(oneChild(sender.node, "SharedSecret"), "Sender SharedSecret"),
    },
    deploymentMode: oneChild(root, "Request").attributes.deploymentMode,
    operation: setup.attributes.operation?.trim() || "",
    uniqueNames: setup.children.filter(n=>n.name==="Extrinsic" && n.attributes.name==="UniqueName")
      .map(n=>n.children.length ? "" : n.text),
    buyerCookie: nodeText(oneChild(setup, "BuyerCookie"), "BuyerCookie"),
    browserFormPost: nodeText(oneChild(oneChild(setup, "BrowserFormPost"), "URL"), "BrowserFormPost URL"),
  };
}

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

export function buildPunchOutSetupResponse(input: {
  payloadId: string;
  timestamp: string;
  startPageUrl: string;
  version?: string | null;
}) {
  const version = input.version ? " version=\"" + escapeXml(input.version) + "\"" : "";
  return [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<cXML payloadID=\"" + escapeXml(input.payloadId) + "\" timestamp=\"" + escapeXml(input.timestamp) + "\"" + version + ">",
    "<Response><Status code=\"200\" text=\"OK\">OK</Status><PunchOutSetupResponse><StartPage><URL>",
    escapeXml(input.startPageUrl),
    "</URL></StartPage></PunchOutSetupResponse></Response></cXML>",
  ].join("");
}

export function buildPunchOutStatusResponse(input: {
  payloadId: string;
  timestamp: string;
  code: number;
  text: string;
  message: string;
  version?: string | null;
}) {
  const version = input.version ? " version=\"" + escapeXml(input.version) + "\"" : "";
  return [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<cXML payloadID=\"" + escapeXml(input.payloadId) + "\" timestamp=\"" + escapeXml(input.timestamp) + "\"" + version + ">",
    "<Response><Status code=\"" + String(input.code) + "\" text=\"" + escapeXml(input.text) + "\">",
    escapeXml(input.message),
    "</Status></Response></cXML>",
  ].join("");
}

// Narrow new-order contract. The buyer echoes its original SetupRequest payloadID
// as requisitionID. Only the configured delivery site can be requested.
export function parseInbound(xml: string, limit: number) {
  const root = documentRoot(xml, limit, true);
  function valid(ok: unknown) {
    if (!ok) throw new PunchOutCxmlError("Unsupported purchase order.");
  }
  function only(n: XmlNode, tags: string[], attrs: string[] = []) {
    valid(!n.text.trim() && n.children.every(c=>tags.includes(c.name)) &&
      Object.keys(n.attributes).every(a=>attrs.includes(a)));
  }
  function leaf(n: XmlNode) {
    valid(!n.children.length);
    return nodeText(n,n.name);
  }
  function money(n: XmlNode) {
    only(n,["Money"]);
    const m=oneChild(n,"Money"), value=leaf(m);
    valid(m.attributes.currency==="GBP" && /^\d{1,8}(\.\d{1,2})?$/.test(value));
    return Number(value);
  }
  only(root,["Header","Request"],["version","payloadID","timestamp","lang"]);
  const header=oneChild(root,"Header"), request=oneChild(root,"Request");
  only(header,["From","To","Sender"]);
  const identity=(name:string)=>{
    const part=oneChild(header,name);
    only(part,name==="Sender"?["Credential","UserAgent"]:["Credential"]);
    const cred=credential(part,name);
    only(cred.node,name==="Sender"?["Identity","SharedSecret"]:["Identity"],["domain"]);
    return {identity:leaf(oneChild(cred.node,"Identity")),domain:cred.domain};
  };
  only(request,["OrderRequest"],["deploymentMode"]);
  const order=oneChild(request,"OrderRequest");
  only(order,["OrderRequestHeader","ItemOut"]);
  const h=oneChild(order,"OrderRequestHeader");
  only(h,["Total","ShipTo"],["orderID","orderDate","type","requisitionID"]);
  const {orderID:po,requisitionID:ref,type,orderDate}=h.attributes;
  valid(type==="new" && !!po && /^[A-Z0-9][A-Z0-9-]{0,15}$/.test(po) && po!=="0" &&
    !!ref && ref.length<=512 && Number.isFinite(Date.parse(orderDate)));
  const ship=oneChild(h,"ShipTo");
  only(ship,["Address"]);
  const address=oneChild(ship,"Address");
  only(address,["Name"],["addressID"]);
  if(address.children.length) leaf(oneChild(address,"Name"));
  const seen=new Set<string>();
  const items=order.children.filter(c=>c.name==="ItemOut");
  valid(items.length && items.length<=250);
  const lines=items.map(item=>{
    only(item,["ItemID","ItemDetail"],["lineNumber","quantity"]);
    const {lineNumber,quantity}=item.attributes;
    valid(!!lineNumber && /^[1-9]\d{0,5}$/.test(lineNumber) && !seen.has(lineNumber) &&
      !!quantity && /^[1-9]\d{0,4}$/.test(quantity));
    seen.add(lineNumber);
    const id=oneChild(item,"ItemID"), detail=oneChild(item,"ItemDetail");
    only(id,["SupplierPartID"]);
    only(detail,["UnitPrice","Description","UnitOfMeasure","Classification"]);
    return {supplierPartId:leaf(oneChild(id,"SupplierPartID")),quantity:Number(quantity),
      unitPrice:money(oneChild(detail,"UnitPrice")),currency:"GBP",uom:leaf(oneChild(detail,"UnitOfMeasure"))};
  });
  const total=Math.round(money(oneChild(h,"Total"))*100);
  valid(total>0 && total===lines.reduce((sum,l)=>sum+Math.round(l.unitPrice*100)*l.quantity,0));
  return {po,ref,lines,total,site:address.attributes.addressID,mode:request.attributes.deploymentMode,
    payload:root.attributes.payloadID,time:root.attributes.timestamp,
    from:identity("From"),to:identity("To"),sender:identity("Sender"),
    secret:leaf(oneChild(oneChild(oneChild(header,"Sender"),"Credential"),"SharedSecret"))};
}
