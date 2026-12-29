"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { invoiceAction } = require("./invoices");
const { normalise, defaultTemplate, values, fillTemplate } = require("./invoice-data");
const { adminHandler } = require("./studio");

const sample = {
  client: "Léa Example", email: "lea@example.com", address: "Test Road\nGlasgow",
  business: "Wear Glasgow", contact: "Example Street\nGlasgow", payment: "Use invoice number", notes: "",
  issued: "2026-10-01", due: "2026-10-15", supplied: "2026-09-30",
  items: [{ description: "Pattern cutting", quantity: "1.5", price: "22.55" }],
  vatNumber: "GB000000000", vatRate: "20"
};
function database() {
  const rows = new Map();
  function doc(path, id) {
    return { id, get: async () => ({ exists: rows.has(path), data: () => rows.get(path) }),
      set: value => rows.set(path, value) };
  }
  return {
    rows,
    collection(name) {
      return {
        doc: id => doc(name + "/" + id, id),
        orderBy() {
          let before = Infinity;
          return {
            startAfter(n) { before = n; return this; },
            limit(n) { return {get: async () => ({docs: Array.from(rows.entries())
              .filter(([k,v]) => k.startsWith(name + "/") && v.sequence < before)
              .sort((a,b) => b[1].sequence - a[1].sequence)
              .slice(0,n).map(([,v]) => ({data: () => v}))})}; }
          };
        }
      };
    },
    runTransaction: fn => fn({ get: ref => ref.get(), set: (ref, value) => ref.set(value) })
  };
}
const save = (db, invoice = sample) => invoiceAction(db,
  { action: "save", invoice, id: randomUUID(), version: 0 }, "alice");

test("invoice totals round once per line, VAT is opt-in and zero-rated is distinct", () => {
  const row = normalise({ ...sample, total: 1, pdf: "ignore" });
  assert.equal(row.total, 3383);
  assert.equal(row.vatNumber, "");
  assert.equal(values(row).vat, "");
  assert.ok(!("pdf" in row));
  const taxed = normalise({ ...sample, includeVat: true });
  assert.equal(taxed.vat, 677);
  assert.equal(taxed.total, 4060);
  assert.equal(values(normalise({...sample, includeVat:true, vatRate:"0"})).vat, "£0.00");
  assert.throws(() => normalise({...sample, includeVat:true, vatNumber:""}));
});
test("invoice validation rejects bad recipients, quantities, prices and dates", () => {
  for (const email of ["a@example.com,b@example.com", "b\ncc:c@example.com", "example"]) {
    assert.throws(() => normalise({...sample, email}));
  }
  for (const item of [{quantity:"-1"}, {quantity:"0"}, {price:"0.005"}, {price:"1e4"}]) {
    assert.throws(() => normalise({...sample, items:[{...sample.items[0], ...item}]}));
  }
  assert.throws(() => normalise({...sample, due:"2026-02-29"}));
  assert.throws(() => normalise({...sample, due:"2026-09-30"}));
});
test("studio templates are personal, validated and substitute invoice values only once", async () => {
  const db = database();
  const template = { subject: "Invoice {{number}}", text: "Dear {{client}}, {{total}} by {{due}}" };
  const saveTemplate = template => invoiceAction(db,{ action:"saveTemplate", template }, "alice");
  await saveTemplate(template);
  assert.deepEqual(await invoiceAction(db, {action:"template"}, "bob"), defaultTemplate);
  assert.deepEqual(await invoiceAction(db, {action:"template"}, "alice"), template);
  assert.equal(fillTemplate(template, values({...normalise(sample),client:"{{total}}",number:"WG-0001"})).text,
    "Dear {{total}}, £33.83 by 15 Oct 2026");
  for (const subject of ["{{secret}}","{{client}", "Hello\nBcc: other@example.com", "{{payment}}"])
    await assert.rejects(saveTemplate({...template,subject}));
});
test("draft updates preserve numbering, stale writes and edits of sent invoices are refused", async () => {
  const db = database();
  const first = await save(db);
  const second = await save(db);
  const listed = await invoiceAction(db, {action:"list"}, "bob");
  assert.deepEqual(listed.rows.map(r => r.number), ["WG-0002","WG-0001"]);
  assert.equal((await invoiceAction(db,{action:"list", before:second.sequence},"bob")).rows.length, 1);
  const update = {id:first.id, version:1, action:"save", invoice:{...sample,client:"Other"}};
  const edited = await invoiceAction(db, update, "bob");
  assert.equal(edited.number, first.number);
  await assert.rejects(invoiceAction(db, update, "alice"), {status:409});
  await invoiceAction(db, {id:first.id, version:2, action:"markSent"}, "bob");
  await assert.rejects(invoiceAction(db, {...update, version:3}, "alice"), {status:409});
});
test("on-demand PDF and unsent MIME draft never persist attachments or send mail", async () => {
  const db = database();
  const { id, version } = await save(db);
  const before = JSON.stringify([...db.rows]);
  const action = (action, extra) => invoiceAction(db,{id,version,action,...extra},"alice");
  const {subject,text,pdf} = await action("compose");
  assert.match(subject, /WG-0001/);
  assert.match(text, /Léa Example/);
  assert.match(text, /£33.83/);
  for (const b64 of [pdf,(await action("pdf")).pdf])
    assert.equal(Buffer.from(b64,"base64").subarray(0,5).toString(), "%PDF-");
  const {draft} = await action("draft", {message:{subject:"Review please",text:"Just for you."}, to:"other@example.com"});
  const mime = Buffer.from(draft,"base64").toString();
  assert.match(mime, /^X-Unsent: 1\r?$/mi);
  assert.match(mime, /^To: lea@example.com\r?$/m);
  assert.match(mime, /Subject: Review please/);
  assert.match(mime, /Just for you\./);
  assert.match(mime, /Content-Type: application\/pdf/);
  assert.match(mime, /filename=WG-0001.pdf/);
  assert.match(mime, /JVBERi0/);
  assert.doesNotMatch(mime, /other@example.com/);
  await assert.rejects(action("send"));
  assert.equal(JSON.stringify([...db.rows]),before);
});
test("invoice endpoint refuses unsigned requests before touching the database", async () => {
  const handler = adminHandler(null, null, ["https://wearglasgow.co.uk"], invoiceAction);
  const result = {set(){}, status(code){this.code=code;return this;}, json(){}};
  await handler({method:"POST", get:k=>k==="origin"?"https://wearglasgow.co.uk":"",is:()=>true,body:{action:"list"}}, result);
  assert.equal(result.code,401);
});

test("payment entries are versioned, cannot overpay and can be corrected without editing a sent invoice", async () => {
  const db = database();
  const draft = await save(db);
  const action = (version, data) => invoiceAction(db, { id: draft.id, version, ...data }, "alice");
  const deposit = { action:"recordPayment", date:"2020-01-01", amount:1000, method:"Cash" };
  await assert.rejects(action(1, deposit), {status:409});
  await action(1, {action:"markSent"});
  for (const change of [{amount:0},{amount:-1},{amount:1.2},{amount:"1000"},{amount:3384},
    {date:"2025-02-29"},{date:"2999-01-01"},{method:"invalid"}]) {
    await assert.rejects(action(2, {...deposit,...change}), {status:400});
  }
  const partial = await action(2, deposit);
  assert.equal(partial.paid,1000);
  assert.equal(values(partial).balance,"£23.83");
  assert.equal(partial.payments[0].recordedBy,"alice");
  await assert.rejects(action(2, deposit), {status:409});
  await assert.rejects(action(3, {...deposit,amount:2384}), {status:400});
  const full = await action(3, {...deposit,amount:2383,method:"Card"});
  assert.equal(full.paid,3383);
  assert.equal(values(full).balance,"£0.00");
  assert.equal(full.status,"sent");
  await assert.rejects(action(4, deposit), {status:400});
  const voidFirst = {action:"voidPayment",paymentId:partial.payments[0].id};
  const fixed = await action(4,voidFirst);
  assert.equal(fixed.paid,2383);
  assert.equal(fixed.payments[0].voidedBy,"alice");
  assert.equal(fixed.payments.length,2);
  assert.equal(fixed.total,draft.total);
  await assert.rejects(action(5,voidFirst), {status:409});
  assert.deepEqual(await action(5,{action:"paymentHistory"}),fixed);
  assert.match((await action(5,{action:"compose"})).text,/£10.00/);
  await assert.rejects(action(5,{action:"save",invoice:sample}), {status:409});
});

test("dashboard uses Glasgow months, excludes voids, counts all open invoices and approved dates only", () => {
  const { summarise } = require("./studio-overview");
  const invoices = Array.from({length:55}, (_,i) => ({
    total:1000, due:i===0?"2026-05-31":"2026-06-01",client:"Sample",number:String(i)
  }));
  invoices[0].paid=250;
  invoices[0].payments=[{date:"2026-05-29",amount:250,recordedAt:1}];
  invoices[1].paid=1000;
  invoices[1].payments=[{date:"2026-06-01",amount:1000,recordedAt:2},{date:"2026-06-01",amount:100,voidedAt:3}];
  const summary=summarise(invoices, [
    {decision:"approved",preferredDate:"2026-06-01",name:"Today"},
    {decision:"approved",preferredDate:"2026-05-31"},
    {decision:"cancelled",preferredDate:"2026-06-02"}
  ], ["2026-05-31T23:05Z","2026-05-31T22:55Z"].map(t=>({createdAt:{toMillis:()=>Date.parse(t)}})), "2026-06-01");
  assert.equal(summary.received,1000);
  assert.equal(summary.months.at(-2).amount,250);
  assert.equal(summary.openCount,54);
  assert.equal(summary.outstanding,53750);
  assert.equal(summary.overdue,750);
  assert.equal(summary.open.length,5);
  assert.equal(summary.open[0].balance,750);
  assert.equal(summary.newEnquiries,1);
  assert.equal(summary.bookingCount,1);
  assert.equal(summary.upcoming[0].name,"Today");
});
