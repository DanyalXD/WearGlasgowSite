const test=require("node:test");
const assert=require("node:assert/strict");
const bank=import("../admin/bank-review.js");
const day="2025-09-03";
const incoming={key:"a",description:"WG-0008",signed:15000,date:day};
const outgoing={key:"b",description:"Studio suppliers CS-400",signed:-3000,date:day};
const invoice={id:"i",number:"WG-0008",client:"Linen House",version:1,issued:"2025-08-01",balance:15000};
const bill={id:"b",reference:"CS-400",supplier:"Studio suppliers",version:3,issued:"2025-09-01",total:5000,paid:2000,credited:0,category:"Fabric & materials"};
const book={entries:[],bills:[bill],open:[invoice]};
const expense={id:"manual",date:day,credit:"Cash & bank",debit:"Postage",kind:"expense",category:"Postage",amount:3000,description:"Parcel delivery"};

test("approval is restricted to unique full matches, with no bank statement description sent",async()=>{
  const {reviewRows}=await bank;
  const matches=reviewRows([incoming,outgoing],book);
  assert.ok(matches.every(r=>r.ready));
  assert.equal(matches[0].entry.invoiceId,invoice.id);
  assert.equal(matches[1].entry.billId,bill.id);
  assert.equal(matches[1].entry.version,3);
  assert.ok(matches.every(r=>!Object.hasOwn(r.entry,"description")));
  for(const row of [{...incoming,description:"Transfer"}, {...incoming,signed:5000},
    {...incoming,repeated:true},{...outgoing,description:"Card"},{...outgoing,date:"2025-07-01"}]) {
    assert.equal(reviewRows([row],book)[0].ready,false);
  }
  assert.ok(reviewRows([incoming,{...incoming,key:"c"}],book).every(r=>!r.ready));
  assert.ok(reviewRows([incoming,{...incoming,key:"c",signed:1000}],book).every(r=>!r.ready));
  const existing=reviewRows([outgoing],{...book,entries:[expense]})[0];
  assert.equal(existing.ready,false);
  assert.deepEqual(existing.manual,[expense]);
});

test("category suggestions use consistent approved history and ignore voids",async()=>{
  const {learnCategories}=await bank;
  const conflict={...expense,category:"Travel"};
  const learn=learnCategories({...book,entries:[expense,{...conflict,voidedAt:1}]});
  assert.equal(learn("Contactless payment Parcel Delivery"),"Postage");
  assert.equal(learn("Studio suppliers"),bill.category);
  assert.equal(learn("Parcel delivery alternative"),"");
  assert.equal(learnCategories({...book,entries:[expense,conflict]})("parcel delivery"),"");
});

test("unmatched, voided, filtered and offsetting entries cannot silently reconcile",async()=>{
  const {reconcile}=await bank;
  const rows=[incoming,outgoing];
  const entries=[{...expense,bankKey:"b"},{id:"in",bankKey:"a",date:day,amount:15000,debit:"Cash & bank"}];
  const bounds={opening:-5000,closing:7000};
  assert.ok(reconcile(rows,entries,bounds).reconciled);
  assert.equal(reconcile(rows,entries.slice(1),bounds).difference,-3000);
  assert.ok(!reconcile(rows,entries,{...bounds,incomingOnly:true}).reconciled);
  assert.ok(!reconcile(rows,entries,{opening:null,closing:null}).reconciled);
  assert.ok(!reconcile(rows,entries.map(e=>({...e,voidedAt:1})),bounds).reconciled);
  const extra=[...entries,{...expense,id:"cash"},{id:"other",amount:3000,debit:"Cash & bank",date:day}];
  assert.ok(!reconcile(rows,extra,bounds).reconciled);
  assert.ok(reconcile(rows,extra,bounds,new Set(["cash","other"])).reconciled);
  assert.ok(!reconcile(rows,entries,{...bounds,closing:12345}).balanced);
});

test("CSV includes both directions by default and accepts consistent running balances in either order",async()=>{
  const {parseStatement}=await import("../admin/book-data.js");
  const lines=["01/05/2025,Purchase,-4,10","02/05/2025,Income,2.50,12.50"];
  const parse=(list,meta)=>parseStatement("Date,Description,Amount,Balance\n"+list.join("\n"),false,meta);
  assert.equal(parseStatement("Date,Description,Amount\n01/05/2025,Materials,-4").length,1);
  for(const order of [lines,[...lines].reverse()]){
    const meta={};
    parse(order,meta);
    assert.deepEqual(meta,{opening:1400,closing:1250});
  }
  const inconsistent={};
  parse([...lines,"03/05/2025,Extras,1,20"],inconsistent);
  assert.ok(inconsistent.inconsistent);
});

test("non-deductible costs reduce cash profit only and receipt flags respect supplier originals",async()=>{
  const {buildReports}=await import("../admin/book-reports.js");
  const {needsReceipt}=await bank;
  const documents=[];
  const cost={...expense,kind:"disallowed",category:"Non-deductible costs",debit:"Non-deductible costs",receipt:"png"};
  const reports=buildReports({entries:[cost],today:"2026-04-08"},[],2025,documents);
  assert.equal(reports["Self Assessment"].at(-1)[1],0);
  assert.equal(reports["Profit and loss"].at(-1)[1],-3000);
  assert.equal(reports["MTD cumulative"].at(-1).at(-1),0);
  assert.equal(documents[0].entryId,cost.id);
  assert.ok(!needsReceipt(cost,[]));
  assert.ok(needsReceipt(expense,[]));
  assert.ok(!needsReceipt({...expense,billId:"b"},[{...bill,file:{ext:"pdf"}}]));
});
