"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { invoiceAction } = require("./invoices");

function setup() {
  const records = new Map();
  const collection = path => ({
    doc: id => {
      const key = path + "/" + id;
      return { collection: name => collection(key + "/" + name), get: () =>
        ({ exists: records.has(key), data: () => records.get(key) }), set: row => records.set(key, row) };
    },
    get: () => ({ docs: [...records.entries()].filter(([key]) => key.startsWith(path + "/"))
      .map(([key, row]) => ({ id: key.split("/").at(-1), data: () => row })) }),
    where: () => ({ select: () => collection(path) })
  });
  const db = { collection, runTransaction: fn => fn({get: ref => ref.get(), set: (ref, row) => ref.set(row)}) };
  const invoiceId = randomUUID();
  const ref = collection("websiteInvoices").doc(invoiceId);
  ref.set({ id: invoiceId, number: "WG-0010", version: 2, status: "sent", total: 6500,
    client: "Taylor", issued: "2025-03-30", email: "private@example.com" });
  return { db, call: data => invoiceAction(db, data, "alice"), invoiceId, ref, records };
}
const purchase = { action: "addBook", date: "2025-04-05", kind: "expense",
  category: "Fabric & materials", amount: 500, description: "Wool" };

test("cash entries balance, retain audit details, reject duplicate and void once", async () => {
  const { call, records } = setup();
  const id = randomUUID();
  const { entry } = await call({ ...purchase, id, statement: "unrelated data" });
  assert.equal(entry.credit, "Cash & bank");
  assert.equal(entry.debit, purchase.category);
  assert.ok(!JSON.stringify([...records.values()]).includes("unrelated data"));
  await assert.rejects(call({ ...purchase, id }), { status: 409 });
  const voidEntry = { action: "voidBook", id };
  await call(voidEntry);
  await assert.rejects(call(voidEntry), { status: 409 });
  const result = await call({action:"books"});
  assert.ok(result.entries[0].voidedAt);
  assert.equal([...records.values()].at(-1).voidedBy,"alice");
  assert.ok(!JSON.stringify(result).includes("private@example.com"));
});

test("validation rejects invalid amounts, labels, dates, document paths and payment types", async () => {
  const {call} = setup();
  for (const changes of [{ amount: 0 }, { amount: -1 }, { amount: 1.1 }, { date: "2025-02-29" },
    { date: "2999-01-01" }, { category: "Sales" }, { kind: "__proto__" }, { id: "bad/path" },
    { description: " " }, { kind: "invoice" }, { bankKey: "a".repeat(64) }]) {
    await assert.rejects(call({ ...purchase, id: randomUUID(), ...changes }), { status: 400 });
  }
});

test("bank match counts once across reports, respects stale edits and survives a payment void", async () => {
  const { call, invoiceId, ref } = setup();
  const key = "a".repeat(64);
  const match = { ...purchase, id:key, bankKey:key, invoiceId, version:2, kind:"invoice" };
  await assert.rejects(call({...match,version:1}), { status:409 });
  await assert.rejects(call({...match,amount:6501}), { status:400 });
  assert.equal(ref.get().data().paid, undefined);
  const {invoice} = await call(match);
  assert.equal(invoice.paid, 500);
  const report = await call({action:"books"});
  assert.deepEqual(report.imported,[key]);
  assert.equal(report.entries.length,1);
  assert.equal(report.open[0].balance,6000);
  assert.equal(report.entries[0].credit,"Sales");
  await assert.rejects(call({...match, version:3}), {status:409});
  await assert.rejects(call({action:"voidBook", id:key}), {status:409});
  await call({action:"voidPayment",id:invoiceId,version:3,paymentId:3});
  const corrected = await call({action:"books"});
  assert.ok(corrected.entries[0].voidedAt);
  assert.equal(corrected.open[0].balance,6500);
  await assert.rejects(call({...match,version:4}), {status:409});
});

const {billAction}=require("./bills");
const baseBill={action:"create",supplier:"Calico Studio",reference:"CS-100",issued:"2025-03-01",
  due:"2025-04-01",category:"Fabric & materials",total:12000};
test("supplier payments record gross expenses once, apply credits and reopen on void", async()=>{
  const {db,call}=setup();
  const submit=data=>billAction(db,data,"alice",{});
  const bill=await submit(baseBill);
  assert.equal((await call({action:"books"})).entries.length,0);
  await assert.rejects(submit({...baseBill,reference:"cs-100",supplier:"  CALICO    studio "}),{status:409});
  const bankKey="f".repeat(64);
  const match={action:"addBook",billId:bill.id,id:bankKey,bankKey,kind:"expense",version:1,
    date:"2025-03-29",amount:3500,description:"private narrative",category:"Other costs"};
  for (const patch of [{date:"2025-01-01"},{kind:"income"},{amount:13000}]) {
    await assert.rejects(call({...match,...patch}),{status:400});
  }
  const part=await call(match);
  assert.equal(part.entry.category,baseBill.category);
  assert.equal(part.entry.description,"Calico Studio · CS-100");
  assert.equal(part.bill.paid,3500);
  await assert.rejects(call({...match,version:2}),{status:409});
  const credit={action:"credit",id:bill.id,date:"2025-03-31",reference:"CN-1",version:2,amount:1500};
  const adjusted=await submit(credit);
  assert.equal(adjusted.credited,1500);
  await assert.rejects(submit({...credit,version:3}),{status:409});
  const finish={...match,version:3,bankKey:undefined,id:randomUUID(),amount:7000};
  await assert.rejects(call({...finish,version:1}),{status:409});
  await assert.rejects(call({...finish,amount:7001}),{status:400});
  const paid=await call(finish);
  assert.equal(paid.bill.paid+paid.bill.credited,bill.total);
  const books=await call({action:"books"});
  assert.equal(books.entries.reduce((n,e)=>n+e.amount,0),10500);
  assert.deepEqual(books.imported,[bankKey]);
  await assert.rejects(submit({action:"cancel",id:bill.id,version:4}),{status:409});
  const restored=await call({action:"voidBook",id:finish.id});
  assert.equal(restored.bill.paid,3500);
  const noCredit=await submit({action:"voidCredit",id:bill.id,creditId:adjusted.credits[0].id,version:5});
  assert.equal(noCredit.credited,0);
  await call({action:"voidBook",id:bankKey});
  assert.ok((await submit({action:"cancel",id:bill.id,version:7})).cancelledAt);
  assert.equal((await submit(baseBill)).version,9);
});

test("bill originals use private object names and a reviewed upload round-trips unchanged",async()=>{
  const {db}=setup();
  const objects=new Map();
  const bucket={file:name=>({save:async(bytes,opts)=>{
    assert.equal(opts.metadata.cacheControl,"private, no-store");
    objects.set(name,bytes);
  },download:async()=>[objects.get(name)]})};
  const submit=data=>billAction(db,data,"alice",bucket);
  await assert.rejects(submit({...baseBill,file:Buffer.from("html").toString("base64")}),{status:400});
  await assert.rejects(submit({action:"original",id:"../test"}),{status:400});
  const PDF=require("pdfkit");
  const pdf=new PDF(),chunks=[];
  pdf.on("data",c=>chunks.push(c));
  const finished=new Promise(resolve=>pdf.on("end",resolve));
  pdf.text("Calico Studio\nInvoice No: CS-100\nInvoice date: 1 March 2025\nDue date: 01/04/2025\nTotal: £120.00");
  pdf.end();
  await finished;
  const file=Buffer.concat(chunks).toString("base64");
  const fields=await submit({action:"scan",file});
  for (const field of ["supplier","reference","issued","due","total"]) assert.equal(fields[field],baseBill[field]);
  assert.equal(objects.size,0);
  const bill=await submit({...baseBill,file});
  assert.ok(!bill.file.name.includes("Calico"));
  assert.equal((await submit({action:"original",id:bill.id})).data,file);
  const approval=await submit({action:"credit",id:bill.id,reference:"CN-5",version:1,amount:100,date:"2025-03-30",file});
  assert.equal((await submit({action:"original",id:bill.id,creditId:approval.credits[0].id})).data,file);
});
