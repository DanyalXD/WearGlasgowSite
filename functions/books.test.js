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
  return { call: data => invoiceAction(db, data, "alice"), invoiceId, ref, records };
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
