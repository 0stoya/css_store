import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {setup,receive,startPage} from "../scripts/mos-punchout/buyer.mjs";
import {fixture,callback} from "../scripts/mos-punchout/fixture.mjs";
import {simulator} from "../scripts/mos-punchout/server.mjs";

const secret="a".repeat(64), access="b".repeat(64), origin="https://demo-store.csscdn.co.uk";
const field="cXML-urlencoded";
for (const encoding of [field,"cXML-base64"]) {
  test("MOS synthetic round trip "+encoding,()=>{
    const r=setup(secret,callback);
    const form=fixture(r,secret,encoding);
    const state={...r,expires:Date.now()+10000,field:encoding};
    const result=receive(form,state);
    assert.equal(result.total,"16.88");
    assert.equal(result.rows[1][0],"DEMO-P-XL");
    assert.throws(()=>receive(form,{...state,id:"wrong"}));
    assert.throws(()=>receive(form,{...state,cookie:"wrong"}));
    assert.throws(()=>receive(form,{...state,expires:1}));
    form.append(encoding,"extra");
    assert.throws(()=>receive(form,state));
  });
}
test("MOS rejects invalid setup, return values and production hosts",()=>{
  const r=setup(secret,callback);
  assert.throws(()=>fixture(r,access,field));
  assert.throws(()=>fixture(setup(secret,"https://other.example.test/"),secret,field));
  assert.throws(()=>simulator({origin:"https://store.csscdn.co.uk",secret,access}));
  assert.throws(()=>startPage(response("https://store.csscdn.co.uk"),origin));
  const xml=fixture(r,secret,field).get(field);
  for(const [before,after] of [["GBP","USD"],["16.88","16.89"],["test\" inReplyTo","production\" inReplyTo"],
    ['quantity="2"','quantity="-1"'],["<cXML ","<!DOCTYPE cXML><cXML "]]) {
    assert.ok(xml.includes(before));
    assert.throws(()=>receive(new URLSearchParams({[field]:xml.replace(before,after)}),{...r,field,expires:Date.now()+10000}));
  }
});
function response(host) {
  return '<cXML payloadID="response"><Response><Status code="200"/><PunchOutSetupResponse><StartPage><URL>'+
    host+'/punchout/session/'+'x'.repeat(43)+'</URL></StartPage></PunchOutSetupResponse></Response></cXML>';
}
test("MOS HTTP launch and single return with simulated Store transport",async t=>{
  let request;
  const receipts=[];
  const server=simulator({origin,secret,access,onReceipt:r=>receipts.push(r),send:async(url,options)=>{
    assert.equal(url,origin+"/api/punchout/cxml");
    assert.equal(options.redirect,"error");
    request=options.body;
    return new Response(response(origin));
  }});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const {request:post}=await import("node:http");
  let cookie="";
  function submit(route,form,source=origin) {
    return new Promise((resolve,reject)=>{
      const req=post({host:"127.0.0.1",port:server.address().port,path:"/_mos-buyer/"+route,method:"POST",
        headers:{Cookie:cookie,Host:new URL(origin).host,Origin:source,"Content-Type":"application/x-www-form-urlencoded"}},res=>{
        if(res.statusCode===303) cookie=res.headers["set-cookie"][0].split(";")[0];
        res.resume();resolve(res.statusCode);
      });
      req.on("error",reject);
      req.end(form.toString());
    });
  }
  const login=new URLSearchParams({access,user:"test-buyer"});
  assert.equal(await submit("launch",login,"https://invalid.test"),400);
  assert.equal(await submit("launch","access=no"),400);
  assert.equal(await submit("launch",login),303);
  assert.equal(await submit("launch",login),409);
  assert.ok(request.includes('<Extrinsic name="UniqueName">test-buyer</Extrinsic>'));
  assert.ok(request.includes(origin+"/_mos-buyer/return"));
  const basket=fixture({xml:request.replace(origin+"/_mos-buyer/return",callback)},secret,field);
  assert.equal(await submit("return",basket,"https://invalid.test"),400);
  const saved=cookie;
  cookie="";
  assert.equal(await submit("return",basket,"null"),400);
  cookie=saved;
  assert.deepEqual(receipts,[]);
  assert.equal(await submit("return",basket,"null"),200);
  assert.equal(await submit("return",basket),400);
  assert.equal(receipts.length,1);
  assert.deepEqual(receipts[0].units,[{uom:"EA",quantity:"3"}]);
  assert.equal(receipts[0].lines,2);
  assert.equal(receipts[0].total,"16.88");
});

test("MOS validates arbitrary variants, quantities and mixed units without a predefined basket",()=>{
  const request=setup(secret,callback);
  const state={...request,field,expires:Date.now()+10000};
  const raw=fixture(request,secret,field).get(field);
  const xml=raw.replace("DEMO-07","A800/07").replace("DEMO-P-XL","MLAC/3200/NV/XS/XTW041")
    .replace(">11.1<",">14.76<").replace(">16.88<",">20.54<");
  const read=text=>receive(new URLSearchParams({[field]:text}),state);
  const {rows,receipt}=read(xml);
  assert.equal(rows[1][0],"MLAC/3200/NV/XS/XTW041");
  assert.equal(receipt.total,"20.54");
  assert.equal(receipt.currency,"GBP");
  assert.match(receipt.requestHash,/^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(receipt).includes(request.cookie));
  const mixed=xml.replace('quantity="2"','quantity="1.5"').replace(">EA<",">PR<");
  assert.throws(()=>read(mixed));
  assert.deepEqual(read(mixed.replace(">20.54<",">19.10<")).receipt.units,
    [{uom:"PR",quantity:"1.5"},{uom:"EA",quantity:"1"}]);
});

for(const reject of [true,false]) test("Inbound MOS decision reject="+reject,async t=>{
  let request;
  const receipts=[];
  const pos=[];
  const server=simulator({sendOrder:async opts=>{
    pos.push(opts.body);
    return new Response('<cXML payloadID="ack"><Response><Status code="200" text="'+(pos.length===1?"TEST":"DUPLICATE")+'"/></Response></cXML>');
  },origin,secret,access,onReceipt:r=>receipts.push(r),send:async(url,options)=>{
    assert.equal(url,origin+"/api/punchout/cxml");
    assert.equal(options.redirect,"error");
    request=options.body;
    return new Response(response(origin));
  }});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const {request:post}=await import("node:http");
  let cookie="";
  function submit(route,form,source=origin) {
    return new Promise((resolve,reject)=>{
      const req=post({host:"127.0.0.1",port:server.address().port,path:"/_mos-buyer/"+route,method:"POST",
        headers:{Cookie:cookie,Host:new URL(origin).host,Origin:source,"Content-Type":"application/x-www-form-urlencoded"}},res=>{
        if(res.statusCode===303) cookie=res.headers["set-cookie"][0].split(";")[0];
        res.resume();resolve(res.statusCode);
      });
      req.on("error",reject);
      req.end(form.toString());
    });
  }
  const login=new URLSearchParams({access});
  assert.equal(await submit("launch",login,"https://invalid.test"),400);
  assert.equal(await submit("launch","access=no"),400);
  assert.equal(await submit("launch",login),303);
  assert.equal(await submit("launch",login),409);
  assert.ok(request.includes(origin+"/_mos-buyer/return"));
  const basket=fixture({xml:request.replace(origin+"/_mos-buyer/return",callback)},secret,field);
  assert.equal(await submit("return",basket,"https://invalid.test"),400);
  const saved=cookie;
  cookie="";
  assert.equal(await submit("return",basket,"null"),400);
  cookie=saved;
  assert.deepEqual(receipts,[]);
  assert.equal(await submit("return",basket,"null"),200);
  assert.equal(await submit("return",basket),400);
  assert.equal(await submit("decision","action=send"),400);
  assert.equal(await submit("decision","action=approve","null"),400);
  if(reject) {
    assert.equal(await submit("decision","action=reject"),200);
    assert.equal(await submit("decision","action=approve"),400);
    assert.equal(pos.length,0);
    return;
  }
  assert.equal(await submit("decision","action=approve"),200);
  assert.equal(await submit("decision","action=send"),200);
  assert.equal(await submit("decision","action=send"),400);
  assert.equal(await submit("decision","action=resend"),200);
  assert.equal(pos.length,2);
  assert.match(pos[0],/deploymentMode="test"/);
  assert.equal(pos[0].match(/orderID="(.*?)"/)[1],pos[1].match(/orderID="(.*?)"/)[1]);
  assert.equal(receipts.length,1);
  assert.deepEqual(receipts[0].units,[{uom:"EA",quantity:"3"}]);
  assert.equal(receipts[0].lines,2);
  assert.equal(receipts[0].total,"16.88");
});
