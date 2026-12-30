"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const {jobAction} = require("./jobs");
const {invoiceAction} = require("./invoices");
const stockId = "WG-1234ABCD";
const path = "websiteStock/"+stockId;
const id = randomUUID(), jobPath = "websiteEnquiries/"+id;
const counter = "websiteStudioPrivate/invoiceCounter";
const raw = {name:"Sample",email:"sample@example.com",message:"Repair",title:"Alterations",
  total:10000,deposit:2500,jobVersion:1,createdAt:{toMillis:()=>123}};
function setup() {
  const rows = new Map([[jobPath,raw],[path,{id:stockId,name:"Silk",unit:"m",quantity:300,cost:405,version:1,archived:false}],
    [counter,{last:14}]]);
  const collection = name => ({
    doc:key=>{
      const path=name+"/"+key;
      return {id:key,path,collection:child=>collection(path+"/"+child),
        get:async()=>({exists:rows.has(path),data:()=>rows.get(path)})};
    },
    orderBy:()=>({limit:()=>({get:async()=>({docs:[]})})})
  });
  const db={collection,runTransaction:async fn=>{
    const writes=new Map();
    const result=await fn({
      get:ref=>{ assert(!writes.size,"All reads before writes"); return ref.get(); },
      update:(ref,obj)=>writes.set(ref.path,{...rows.get(ref.path),...obj}),
      set:(ref,obj)=>writes.set(ref.path,obj),
      create:(ref,obj)=>{assert(!rows.has(ref.path)); writes.set(ref.path,obj);}
    });
    for (const [p,v] of writes) rows.set(p,v);
    return result;
  }};
  const run = (action,args={})=>jobAction(db,{action,id,version:rows.get(jobPath).jobVersion,...args},"admin");
  const inv = (action,args={})=>invoiceAction(db,{action,id:rows.get(jobPath).invoiceId,...args},"admin");
  return {run,inv,rows};
}
const use = {stockId,stockVersion:1,quantity:150,price:1250};
test("job use and partial returns update stock and history exactly once",async()=>{
  const {run,rows}=setup();
  const job=await run("useMaterial",{...use,cost:1,name:"Injected"});
  const {lineId,cost}=job.materials[0];
  assert.equal(cost,405);
  assert.equal(rows.get(path).quantity,150);
  assert.equal(rows.get(path+"/history/2").jobId,id);
  assert.equal(job.extra,1875);
  await assert.rejects(run("useMaterial",{...use,version:1}),{status:409});
  await assert.rejects(run("useMaterial",use),{status:409});
  await assert.rejects(run("useMaterial",{...use,stockVersion:2,quantity:151}),{status:409});
  assert.equal(rows.get(path).quantity,150);
  await run("priceMaterial",{lineId,price:1000});
  assert.equal(rows.get(path).version,2);
  await assert.rejects(run("returnMaterial",{lineId,stockVersion:2,quantity:151}));
  const result=await run("returnMaterial",{lineId,stockVersion:2,quantity:50});
  assert.equal(result.extra,1000);
  assert.equal(rows.get(path).quantity,200);
  assert.equal(rows.get(path+"/history/3").action,"return");
  await run("returnMaterial",{lineId,stockVersion:3,quantity:100});
  assert.deepEqual(rows.get(jobPath).materials,[]);
  assert.equal(rows.get(path).quantity,300);
});
test("cannot attach partial pieces, invalid prices or stock from other paths",async()=>{
  const {run,rows}=setup();
  rows.get(path).unit="each";
  for (const patch of [{quantity:50},{quantity:0},{quantity:-100},{price:1.5},{price:-1},{stockId:"../abc"}])
    await assert.rejects(run("useMaterial",{...use,quantity:100,...patch}));
  assert.equal(rows.get(path).version,1);
  assert.equal(rows.get(jobPath).jobVersion,1);
});
test("invoice stage allocates one real draft, excludes private costs and leaves stock alone",async()=>{
  const {run,inv,rows}=setup();
  const job=await run("useMaterial",use);
  await run("useMaterial",{stockId,stockVersion:2,quantity:100,price:null});
  const enter=()=>run("move",{stage:"invoice"});
  assert.equal((await enter()).invoiceNumber,"WG-0015");
  const link=await run("invoice");
  const {invoice}=link;
  assert.equal(invoice.total,9375);
  assert.equal(invoice.items.length,2);
  assert.equal(invoice.items[1].quantity,150);
  assert.equal(invoice.items[1].price,1250);
  assert.equal(invoice.status,"draft");
  assert.equal(invoice.needsReview,true);
  assert(!("cost" in invoice.items[1]));
  for (const action of ["markSent","compose","pdf","draft"]) await assert.rejects(inv(action,{version:1}),{status:409});
  await run("move",{stage:"ready"});
  await enter();
  assert.equal(rows.get(counter).last,15);
  assert.equal(rows.get(path).quantity,50);
  assert.equal((await run("invoice")).invoiceId,invoice.id);
  const lineId=job.materials[0].lineId;
  await run("returnMaterial",{lineId,stockVersion:3,quantity:50});
  assert.equal((await run("invoice")).invoice.total,8750);
  const save={invoice:{...invoice,contact:"Studio",address:"Customer address",items:[{description:"Reviewed",price:"87.50",quantity:"1"}]}};
  await assert.rejects(inv("save",{...save,version:1}),{status:409});
  const reviewed=await inv("save",{...save,version:2});
  assert.equal(reviewed.jobId,id);
  await run("priceMaterial",{lineId,price:1100});
  assert.deepEqual((await run("invoice")).invoice,reviewed);
  const sent=await inv("markSent",{version:reviewed.version});
  await run("move",{stage:"completed"});
  await enter();
  assert.deepEqual((await run("invoice")).invoice,sent);
  assert.equal(rows.get(counter).last,15);
});
test("an earlier manual link is reused and prepaid jobs can bill only extra materials",async()=>{
  const {run,rows}=setup();
  rows.set(jobPath,{...raw,deposit:10000});
  const link=await run("invoice");
  await run("useMaterial",use);
  await run("move",{stage:"invoice"});
  const {invoice}=await run("invoice");
  assert.equal(link.invoiceId,invoice.id);
  assert.equal(invoice.items.length,1);
  assert.equal(invoice.total,1875);
});
