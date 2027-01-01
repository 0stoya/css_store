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
  const server=simulator({origin,secret,access,send:async(url,options)=>{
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
  assert.equal(await submit("return",basket,"null"),200);
  assert.equal(await submit("return",basket),400);
});
