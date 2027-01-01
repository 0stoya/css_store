import test from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {SaxesParser} from "saxes";
import {fileURLToPath} from "node:url";
import load from "./helpers/load-typescript.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const {parseInbound}=load(root,"lib/punchout/cxml.ts",{saxes:{SaxesParser}});
const {partner,basketDigest,hash}=load(root,"lib/punchout/inbound.ts",{"node:crypto":crypto});
const {PunchOutSessionStore}=load(root,"lib/punchout/session.ts",{"node:crypto":crypto,"node:sqlite":{DatabaseSync}});
const cred=(tag,name)=>'<'+tag+'><Credential domain="NetworkID"><Identity>'+name+'</Identity>'+
  (tag==="Sender"?"<SharedSecret>fixture</SharedSecret>":"")+'</Credential></'+tag+'>';
const now=new Date().toISOString();
const xml='<cXML payloadID="po1" timestamp="'+now+'"><Header>'+cred("From","f")+cred("To","t")+cred("Sender","s")+
  '</Header><Request deploymentMode="test"><OrderRequest><OrderRequestHeader orderDate="'+now+
  '" type="new" orderID="PO-1" requisitionID="req"><Total><Money currency="GBP">5.78</Money></Total>'+
  '<ShipTo><Address addressID="D1"/></ShipTo></OrderRequestHeader><ItemOut quantity="2" lineNumber="1">'+
  '<ItemID><SupplierPartID>A800/07</SupplierPartID></ItemID><ItemDetail><UnitPrice><Money currency="GBP">2.89</Money>'+
  '</UnitPrice><UnitOfMeasure>EA</UnitOfMeasure></ItemDetail></ItemOut></OrderRequest></Request></cXML>';
const parse=x=>parseInbound(x,65536);
const o=parse(xml);
const profile={id:"buyer",storeCode:"default",deploymentMode:"test",companyId:10,customerIds:[98],revision:2,
  credentials:{from:o.from,to:o.to,sender:o.sender},inboundShipTo:"D1",secretDigest:hash("fixture")};
const config={profiles:[profile],maxClockSkewSeconds:60,sessionTtlSeconds:600};
test("new GBP PO is authenticated and bound to the site and environment",()=>{
  assert.equal(o.total,578);
  assert.equal(partner(config,o),profile);
  for(const bad of [{mode:"production"},{site:"D2"},{secret:"wrong"},{time:"invalid"},{sender:{}}])
    assert.equal(partner(config,{...o,...bad}),null);
  for(const bad of [xml.replace("5.78","5.77"),xml.replace("GBP","USD"),xml.replace("new","delete"),
    xml.replace("ItemOut ","ItemOut unknown='x' "),xml.replace("EA</UnitOfMeasure>","EA</UnitOfMeasure><UnitOfMeasure>PR</UnitOfMeasure>"),
    '<!DOCTYPE cXML>'+xml,xml.replace('quantity="2"','quantity="-2"')]) assert.throws(()=>parse(bad));
});
test("only a committed return with the same company, revision, SKU, price and units matches",()=>{
  const db=new PunchOutSessionStore(":memory:");
  try {
    const {entryToken}=db.create({buyerCookie:"abc",browserFormPost:"https://example.org",payloadId:"req",from:o.from},profile,config);
    const {browserToken}=db.consumeEntryToken(entryToken);
    const key=hash(o.ref),digest=basketDigest(o.lines);
    assert.equal(db.matchesReturn(profile,key,digest),false);
    db.markReturned(browserToken,Date.now(),digest);
    assert.equal(db.matchesReturn(profile,key,digest),true);
    assert.equal(db.matchesReturn(profile,key,digest,Date.now()+31*86400000),false);
    for(const bad of [{companyId:11},{id:"other"},{revision:3}])
      assert.equal(db.matchesReturn({...profile,...bad},key,digest),false);
    for(const bad of [{supplierPartId:"A"},{unitPrice:1},{uom:"PR"},{quantity:1}])
      assert.equal(db.matchesReturn(profile,key,basketDigest([{...o.lines[0],...bad}])),false);
  } finally {db.close();}
});
