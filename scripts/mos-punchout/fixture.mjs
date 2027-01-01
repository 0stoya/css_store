// Local Store contract exercise. No Magento, network, application cookies or persistent DB.
import * as crypto from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {SaxesParser} from "saxes";
import load from "../../tests/helpers/load-typescript.mjs";
import {check,startPage} from "./buyer.mjs";

const root=fileURLToPath(new URL("../../",import.meta.url));
const read=(name,imports)=>load(root,"lib/punchout/"+name+".ts",imports);
const cxml=read("cxml",{saxes:{SaxesParser}});
const security=read("security",{"node:crypto":crypto});
const {PunchOutSessionStore}=read("session",{"node:crypto":crypto,"node:sqlite":{DatabaseSync}});
const {buildPunchOutOrderMessage}=read("order-message");
const {getPunchOutConfig}=read("config",{"node:path":path});
const origin="https://store.example.test";
export const callback="https://buyer.example.test/return";
export function fixture(request,secret,field,quantity=2) {
  check(Number.isSafeInteger(quantity) && quantity>=1 && quantity<=100);
  const cred=identity=>({domain:"NetworkID",identity});
  const config=getPunchOutConfig({
    NODE_ENV:"development",PUNCHOUT_ENABLED:"1",PUNCHOUT_AUTH_MODE:"preauthenticated",
    PUNCHOUT_STORE_ORIGIN:origin,PUNCHOUT_SESSION_DB_PATH:"/tmp/unused-mos",
    PUNCHOUT_RESERVED_CUSTOMER_IDS:"101",PUNCHOUT_PROFILES_JSON:JSON.stringify([{
      id:"mos_lab",credentials:{from:cred("MOS_BUYER"),to:cred("CSS"),sender:cred("MOS_NETWORK")},
      sharedSecret:secret,companyId:50,customerIds:[101],storeCode:"default",
      allowedReturnHosts:["buyer.example.test"],priceTaxBasis:"EX_VAT",deploymentMode:"test",
      browserFormField:field,defaultUom:"EA",requireUnspsc:false,lineMetadata:{}
    }])
  });
  const {profile,setup}=security.validatePunchOutSetup(cxml.parsePunchOutSetupRequest(request.xml),config);
  const db=new PunchOutSessionStore(":memory:");
  try {
    const entry=db.create(setup,profile,config);
    const stamp=()=>({payloadId:crypto.randomUUID(),timestamp:new Date().toISOString()});
    const url=startPage(cxml.buildPunchOutSetupResponse({...stamp(),
      startPageUrl:origin+"/punchout/session/"+entry.entryToken}),origin);
    const {session,browserToken}=db.consumeEntryToken(url.split("/").pop());
    const money=value=>({currency:"GBP",value});
    const item=(sku,name,quantity,price)=>({product:{sku,name},quantity,
      prices:{price:money(price),row_total:money(price*quantity)}});
    const cart={itemsV2:{items:[item("DEMO-07","Safety gloves",quantity,2.89),
      {...item("DEMO-P","Polo",1,11.10),configured_variant:{sku:"DEMO-P-XL",name:"Polo • XL"}}]},
      css_company_discount:{applied:false},css_purchase_eligibility:{approval_status:"ALLOWED"}};
    const xml=buildPunchOutOrderMessage({...stamp(),profile,session,cart});
    db.markReturned(browserToken);
    check(!db.getActiveByBrowserToken(browserToken));
    return new URLSearchParams({[field]:field==="cXML-base64"?Buffer.from(xml).toString("base64"):xml});
  } finally {db.close();}
}
