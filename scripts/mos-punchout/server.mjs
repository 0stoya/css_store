import {createServer} from "node:http";
import {randomBytes,timingSafeEqual} from "node:crypto";
import {pathToFileURL} from "node:url";
import {check,escape,setup,startPage,receive,purchaseOrder,receiptStatus} from "./buyer.mjs";

const prefix="/_mos-buyer/";
const local="http://127.0.0.1:3186";
const token=()=>randomBytes(32).toString("hex");
const field="cXML-urlencoded";

function page(label,content) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MOS • PunchOut buyer</title><style>
body{margin:0;background:#f4f8fb;color:#082c45;font:16px/1.55 system-ui}
main{max-width:840px;margin:6vh auto;padding:20px}
section{background:white;padding:clamp(18px,4vw,38px);border:1px solid #cedbe3;border-radius:16px;overflow:auto}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:22px 0}
b,a{color:#0063a6}small{font-weight:700;letter-spacing:.08em}
small{border-left:4px solid #ffda29;padding-left:10px}
p{color:#4b6577}h1{font-size:clamp(25px,4vw,36px);line-height:1.2;margin:10px 0}
form{display:flex;gap:16px;align-items:end;flex-wrap:wrap}input,button{font:inherit;padding:11px;border-radius:8px;border:1px solid #a9bdcb;max-width:100%;box-sizing:border-box}
input{display:block}button{cursor:pointer;background:#0063a6;color:white;border:0;font-weight:bold;padding:12px 22px}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:12px 8px;border-bottom:1px solid #dde6eb}
th{background:#eff7fc}td:last-child,th:last-child{text-align:right}
strong{font-size:26px}label{min-width:0}
</style><main><header><b>CSS &nbsp; / &nbsp; PunchOut buyer</b><small>${label}</small></header>
<section>${content}</section><p>Test mode · No sales order or OGL export</p></main></html>`;
}

async function limited(stream,limit) {
  const chunks=[];
  let size=0;
  for await (const chunk of stream) {
    size+=chunk.length;
    check(size<=limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function simulator({origin=local,secret=token(),access=token(),send=fetch,sendOrder,onReceipt=()=>{}}={}) {
  const mos=origin!==local;
  if(mos) {
    check(/^https:\/\/(?:demo|mos|demo-store|store-demo|mos-store|store-mos)\.(?:csscdn\.co\.uk|ostoya\.io)$/.test(origin)
      && origin!=="https://mos.ostoya.io" && /^[a-f0-9]{64}$/.test(secret) && /^[a-f0-9]{64}$/.test(access) && access!==secret);
  }
  const label=mos?"MOS • CONNECTED":"LOCAL • SIMULATED CART";
  let pending, decision;
  const buttons=actions=>'<form method="post" action="'+prefix+'decision">'+
    actions.map(([action,title])=>'<button name="action" value="'+action+'">'+title+'</button>').join("")+'</form>';
  const server=createServer(async(req,res)=>{
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("Referrer-Policy","same-origin");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    const reply=(status,html)=>{res.statusCode=status;res.end(page(label,html));};
    const back='<a href="'+prefix+'">Back to buyer</a>';
    let stage="Request";
    try {
      check(req.headers.host===new URL(origin).host);
      if(req.method==="GET" && req.url===prefix) {
        return reply(200,`<h1>Start a requisition</h1>
<p>${mos?"Use a fresh private window. Choose any permitted products and quantities. Return your basket here for validation. A configured MOS worker may process approved test POs.":"Exercise Store cXML and SQLite with a sample basket. No connection to Magento."}</p>
<form method="post" action="${prefix}launch" autocomplete="off">
${mos?'<label>Procurement ID<input name="user" placeholder="test-buyer" maxlength="64" pattern="[A-Za-z0-9_\\-]+"></label><label>Operator code<input type="password" required name="access" maxlength="64"></label>':
'<label>Safety gloves · £2.89<input name="qty" type="number" value="2" required min="1" max="100"></label><p>+ 1 Polo XL · £11.10</p>'}
<button>${mos?"Open MOS catalogue →":"Run round trip →"}</button></form>`);
      }
      check(req.method==="POST" &&
        req.headers["content-type"]?.split(";")[0]==="application/x-www-form-urlencoded");
      if(mos && sendOrder && req.url===prefix+"decision") {
        const d=decision;
        check(d && d.expires>Date.now() && req.headers.origin===origin &&
          (req.headers.cookie||"").split(/; */).includes("__Secure-mosBuyer="+d.binding));
        const form=new URLSearchParams(await limited(req,512));
        check(form.size===1 && decision===d && d.expires>Date.now());
        const action=form.get("action");
        if(action==="reject" && d.state==="review") {
          decision=undefined;
          return reply(200,"<h1>Requisition rejected</h1><p>No PO sent.</p>"+back);
        }
        if(action==="approve" && d.state==="review") {
          d.po="MOS-"+token().slice(0,12).toUpperCase();
          d.state="approved";
          return reply(200,"<h1>Approved · "+d.po+"</h1><p>MOS-DELIVERY · £"+escape(d.data.total)+
            "</p>"+buttons([["send","Send test PO to Magento"]]));
        }
        check((action==="send" && d.state==="approved") || (action==="resend" && d.state==="sent"));
        d.state="sending";
        const retry=buttons([["resend","Resend same PO"]]);
        try {
          const xml=purchaseOrder(secret,d.id,d.data,d.po);
          const response=await sendOrder({method:"POST",redirect:"error",headers:{"Content-Type":"text/xml"},
            body:xml,signal:AbortSignal.timeout(15000)});
          check(response.status===200);
          const result=receiptStatus(await limited(response.body,65536));
          return reply(200,"<h1>"+d.po+" · "+result+"</h1><p>Check Incoming orders for one test receipt.</p>"+retry);
        } catch {
          return reply(502,"<h1>Receipt unconfirmed</h1><p>Check "+d.po+" in Admin before retrying.</p>"+retry);
        } finally {d.state="sent";}
      }
      const launch=req.url===prefix+"launch";
      check(launch || (mos && req.url===prefix+"return"));
      const bound=pending;
      if (launch) check(req.headers.origin===origin);
      else {
        // Store's no-referrer form may arrive with a literal null Origin.
        // Require the initiating browser as well as both cXML correlations.
        check(pending && [origin,"null"].includes(req.headers.origin));
        check((req.headers.cookie||"").split(/; */).includes("__Secure-mosBuyer="+pending.binding));
      }
      const form=new URLSearchParams(await limited(req,launch?1024:4194304));
      let data;
      if(launch) {
        if(mos) {
          const supplied=Buffer.from(form.get("access")||"");
          check(supplied.length===64 && timingSafeEqual(supplied,Buffer.from(access)));
          if((decision && decision.expires>Date.now()) || (pending && pending.expires>Date.now())) return reply(409,"<h1>Session in progress</h1>"+back);
        }
        stage="Setup";
        const lab=mos?null:await import("./fixture.mjs");
        check(form.getAll("user").length<=1);
        const request=setup(secret,mos?origin+prefix+"return":lab.callback,mos?form.get("user")||"":"");
        const state={cookie:request.cookie,id:request.id,field,expires:Date.now()+1800000};
        if(mos) {
          state.binding=token();
          pending=state;
          const response=await send(origin+"/api/punchout/cxml",{method:"POST",redirect:"error",
            headers:{"content-type":"text/xml"},body:request.xml,signal:AbortSignal.timeout(12000)});
          stage="Setup HTTP "+response.status;
          check(response.status===200);
          const url=startPage(await limited(response.body,65536),origin);
          res.setHeader("Set-Cookie","__Secure-mosBuyer="+state.binding+"; Path="+prefix+"; Max-Age=1800; Secure; HttpOnly; SameSite=Strict");
          res.writeHead(303,{Location:url});
          return res.end();
        }
        data=receive(lab.fixture(request,secret,field,Number(form.get("qty"))),state);
      } else {
        stage="Basket validation";
        check(bound && bound===pending);
        data=receive(form,bound);
        pending=undefined;
        onReceipt(data.receipt);
        if(sendOrder) decision={binding:bound.binding,id:bound.id,expires:bound.expires,data,state:"review"};
        else res.setHeader("Set-Cookie","__Secure-mosBuyer=; Path="+prefix+"; Max-Age=0; Secure; HttpOnly; SameSite=Strict");
      }
      const quantities=data.receipt.units.map(({quantity,uom})=>escape(quantity)+" "+escape(uom)).join(" · ");
      const rows=data.rows.map(row=>"<tr>"+row.map(cell=>"<td>"+escape(cell)+"</td>").join("")+"</tr>").join("");
      reply(200,`<h1>Basket received</h1><p>Test mode, buyer cookie, request ID and GBP total matched.</p>
<p><strong>${data.rows.length} ${data.rows.length===1?"line":"lines"} · ${quantities}</strong></p>
<table><thead><tr><th>SKU</th><th>Product</th><th>Qty</th><th>UOM</th><th>Unit £</th></tr></thead>
<tbody>${rows}</tbody></table><footer>${back}<strong>£${escape(data.total)}</strong></footer>
${mos && sendOrder ? buttons([["approve","Approve and generate PO"],["reject","Reject"]]) : ""}`);
    } catch {
      reply(400,"<h1>"+escape(stage)+" rejected</h1><p>Check the test profile and session. Failed or uncertain MOS launches stay locked for 30 minutes.</p>"+back);
    }
  });
  server.requestTimeout=20000;
  return server;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const mode=process.argv[2]||"fixture";
  check(["fixture","mos"].includes(mode));
  const env=process.env;
  const options={};
  if(mode==="mos") {
    check(env.MOS_CONFIRM==="ISOLATED_TEST_ACCOUNT" && env.MOS_STORE_ORIGIN && env.MOS_SHARED_SECRET && env.MOS_OPERATOR_CODE);
    if(env.MOS_INBOUND==="1") options.sendOrder=opts=>fetch("http://127.0.0.1:3187/api/punchout/orders",opts);
    Object.assign(options,{origin:env.MOS_STORE_ORIGIN,secret:env.MOS_SHARED_SECRET,access:env.MOS_OPERATOR_CODE});
  }
  simulator(options).listen(3186,"127.0.0.1",()=>console.log("Buyer simulator",mode,(options.origin||local)+prefix));
}
