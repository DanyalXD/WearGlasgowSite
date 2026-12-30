const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {jobAction,publicJob}=require("./jobs");
const {dates}=require("./availability");
const {studioAction}=require("./studio");
const id=randomUUID();
const base={action:"create",id,version:0,source:"Walk-in",stage:"enquiry",name:"Sample",message:"Hem"};
function setup() {
  const data=new Map(), files=new Map();
  function doc(path) {
    return {path,get:async()=>({data:()=>data.get(path)})};
  }
  const db={collection:name=>({doc:id=>doc(name+"/"+id)}),
    runTransaction:async callback=>callback({
      get:r=>r.get(),create:(r,row)=>data.set(r.path,row),set:(r,row)=>data.set(r.path,row),
      update:(r,patch)=>data.set(r.path,{...data.get(r.path),...patch})
    })};
  const storage=()=>({file:name=>({save:async bytes=>files.set(name,bytes),download:async()=>[files.get(name)],delete:async()=>files.delete(name)})});
  return {db,data,files,run:body=>jobAction(db,body,"admin",storage)};
}
test("manual enquiries require no contact address and cannot masquerade as web submissions",async()=>{
  const {run,data}=setup();
  for(const patch of [{source:"Website"},{email:"x\nb@example.com"},{name:" "},{id:"/path"},{stage:"booked"},{message:" "},{deposit:80,total:25},{deadline:"2025-02-29"}]) {
    await assert.rejects(run({...base,...patch}),{status:400});
  }
  const result=await run({...base,createdBy:"fake",decision:"approved",deliveryStatus:"pending"});
  assert.equal(result.stage,"enquiry");
  assert.equal(result.email,"");
  assert.equal(result.decision,"pending");
  assert.equal(result.version,1);
  const row=data.get("websiteEnquiries/"+id);
  assert.equal(row.createdBy,"admin");
  assert.equal(row.deliveryStatus,"internal");
  assert.equal(data.size,1);
  await assert.rejects(run(base),{status:409});
});
test("website enquiries appear without copies and stale edits cannot override another admin",async()=>{
  const {run,data}=setup();
  const web={name:"Web",message:"Test",createdAt:{toMillis:()=>123},payloadHash:"private"};
  data.set("websiteEnquiries/"+id,web);
  assert.equal(publicJob(id,web).source,"Website");
  assert.equal(publicJob(id,{...web,decision:"approved"}).stage,"booked");
  const move={id,action:"move",version:0,stage:"quoted"};
  const updated=await run(move);
  assert.equal(updated.stage,"quoted");
  assert.ok(!("payloadHash" in updated));
  assert.equal(data.size,1);
  await assert.rejects(run(move),{status:409});
  const edit={...base,action:"save",version:1,priority:true,total:25000,deposit:5000,tasks:[{label:"Fit",done:true}]};
  assert.deepEqual((await run(edit)).tasks,edit.tasks);
});
test("booking is explicit, prevents conflicts and stays consistent with the inbox",async()=>{
  const {run,data,db}=setup();
  const day=dates()[8];
  data.set("websiteStudio/schedule",{overrides:{[day]:"available"}});
  const second=randomUUID();
  await run(base);
  await run({...base,id:second});
  await run({action:"move",id,version:1,stage:"booked"});
  assert.ok(!data.get("websiteStudio/schedule").reserved);
  const reserve={action:"reserve",date:day,id,version:2};
  assert.equal((await run(reserve)).decision,"approved");
  await assert.rejects(run({...reserve,id:second,version:1}),{status:409});
  await assert.rejects(run({...base,action:"save",version:3}),{status:409});
  assert.equal((await run({action:"move",id,version:3,stage:"completed"})).decision,"completed");
  assert.equal((await run({action:"move",id,version:4,stage:"ready"})).decision,"approved");
  await studioAction(db,{action:"decide",id,previous:"approved",decision:"cancelled",version:5},"other");
  await assert.rejects(run({action:"move",id,version:5,stage:"quoted"}),{status:409});
  assert.equal((await run({...reserve,id:second,version:1})).decision,"approved");
});
test("quotes exclude internal notes, invoice handoff reuses its ID and photos are scoped to a job",async()=>{
  const {run,data,files}=setup();
  const file=(await require("sharp")({create:{width:5,height:5,channels:3,background:"white"}}).png().toBuffer()).toString("base64");
  const row=await run({...base,file,total:2000,title:"Jacket repair",notes:"private note",tasks:[]});
  assert.equal(files.size,1);
  const request={id,version:1};
  const image=await run({...request,action:"photo",photo:row.photos[0]});
  assert.ok(image.data.startsWith("/9j/"));
  await assert.rejects(run({...request,action:"photo",photo:"../../private"}),{status:404});
  const {PDFParse}=require("pdf-parse");
  const pdf=new PDFParse({data:Buffer.from((await run({...request,action:"quote"})).data,"base64")});
  const {text}=await pdf.getText();
  await pdf.destroy();
  assert.match(text,/Jacket repair/);
  assert.doesNotMatch(text,/private note/);
  const {invoiceId}=await run({...request,action:"invoice"});
  assert.equal(data.size,1);
  data.set("websiteInvoices/"+invoiceId,{number:"WG-0007"});
  assert.equal((await run({...request,action:"invoice"})).invoice.number,"WG-0007");
});
