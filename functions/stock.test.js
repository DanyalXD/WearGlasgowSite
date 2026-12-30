"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {stockAction} = require("./stock");
const item = {action:"create", id:"WG-ABCD0001", name:"Linen", category:"Fabric", unit:"m", quantity:350, cost:795};
const zip = {...item,id:"WG-ABCD0002",name:"Zip",category:"Fastenings",quantity:500,unit:"each"};
function fixture() {
  const rows = new Map();
  function collection(path) {
    return {
      doc(id) {
        const key = path+"/"+id;
        return {key,id,collection:name=>collection(key+"/"+name)};
      },
      orderBy(field,dir) {
        let after = "";
        return {
          startAfter(cursor) { after=cursor; return this; },
          limit(count) {
            const docs = [...rows.entries()].filter(([k]) => k.slice(0,k.lastIndexOf("/"))===path)
              .map(([,row]) => row).filter(row => !after || row.id>after)
              .sort((a,b)=> (a[field]>b[field]?1:-1)*(dir==="desc"?-1:1)).slice(0,count);
            return {get:async()=>({docs:docs.map(r=>({id:r.id,data:()=>r}))})};
          }
        };
      }
    };
  }
  const db = {collection,runTransaction:async fn=>{
    const writes = new Map();
    const result = await fn({getAll:async(...refs)=>refs.map(r=>({data:()=>rows.get(r.key)})),
      create:(ref,data)=>{assert(!rows.has(ref.key)); writes.set(ref.key,data);},
      set:(ref,data)=>writes.set(ref.key,data)});
    for(const [k,v] of writes) rows.set(k,v);
    return result;
  }};
  return body=> stockAction(db,body,"studio");
}
test("units, item codes and costs are validated, labels survive edits",async()=>{
  const run=fixture();
  for(const bad of [{id:"../x"},{name:" "},{cost:1.25},{minimum:-1},{quantity:1.2},{unit:"bag"},{unit:"each"}])
    await assert.rejects(run({...item,...bad}),{status:400});
  await run(item);
  await assert.rejects(run(item),{status:409});
  const {items:[row]}=await run({...item,action:"edit",version:1,unit:"each",name:"Green linen",quantity:0,archived:true});
  assert.equal(row.name,"Green linen");
  assert.equal(row.unit,"m");
  assert.equal(row.quantity,350);
  assert.equal(row.archived,false);
});
test("movements protect against retries, stale counts and negative stock",async()=>{
  const run=fixture();
  await run(item);
  const use={action:"use",id:item.id,version:1,quantity:125,note:"Dress"};
  await run(use);
  await assert.rejects(run(use),{status:409});
  await assert.rejects(run({...use,version:2,quantity:226}),{status:400});
  await run({...use,action:"receive",version:2,quantity:100});
  const {events}=await run({action:"history",id:item.id});
  assert.deepEqual(events.map(e=>e.after),[325,225,350]);
  assert.equal(events[1].note,"Dress");
  assert.equal(events[1].uid,"studio");
});
test("stocktake validates the whole batch and records zero and unchanged counts",async()=>{
  const run=fixture();
  await run(item); await run(zip);
  const a={id:item.id,version:1,quantity:0},b={id:zip.id,version:1,quantity:500};
  const count=entries=>run({action:"count",entries});
  await assert.rejects(count([a,{...b,version:0}]),{status:409});
  await assert.rejects(count([a,a]),{status:400});
  await assert.rejects(count([a,{...b,quantity:25}]),{status:400});
  assert.equal((await run({action:"list"})).items[0].quantity,350);
  const {items}=await count([a,b]);
  assert.deepEqual(items.map(r=>r.quantity),[0,500]);
  assert.deepEqual(items.map(r=>r.version),[2,2]);
  await assert.rejects(run({action:"archive",id:zip.id,version:2}));
  await run({action:"archive",id:item.id,version:2});
  await assert.rejects(count([{...a,version:3}]),{status:409});
  const result=await run({action:"restore",id:item.id,version:3});
  assert.equal(result.items[0].archived,false);
});
test("paged reads include every stock code once",async()=>{
  const run=fixture();
  for(let n=0;n<251;n++) await run({...item,id:"WG-"+String(n).padStart(8,"0")});
  const first=await run({action:"list"});
  assert.equal(first.items.length,250);
  const last=await run({action:"list",after:first.next});
  assert.equal(last.items[0].id,"WG-00000250");
  assert.equal(last.next,null);
});
