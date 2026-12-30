"use strict";

const { requireValue } = require("./studio");
const { validDate, londonDay } = require("./availability");
const { applyPayment } = require("./studio-overview");

const { costs, bills, applyBillPayment } = require("./bills");
// Each entry posts one side to the studio's pooled cash account and the other
// to the named nominal account. Amounts are always positive integer pence.
const types = {
  income: { label: "Other income", sign: 1, categories: ["Sales", "Other income"] },
  expense: { label: "Expense", sign: -1, categories: costs },
  refund: { label: "Customer refund", sign: -1, categories: ["Sales returns"] },
  rebate: { label: "Supplier refund", sign: 1, categories: costs },
  drawings: { label: "Owner’s drawings", sign: -1, categories: ["Drawings"] },
  capital: { label: "Owner’s contribution", sign: 1, categories: ["Capital introduced"] },
  transferIn: { label: "Transfer in", sign: 1, categories: ["Transfer clearing"] },
  transferOut: { label: "Transfer out", sign: -1, categories: ["Transfer clearing"] }
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const fingerprint = /^[a-f0-9]{64}$/;
const matches = (pattern, value) => typeof value === "string" && pattern.test(value);
const collection = db => db.collection("websiteStudioPrivate").doc("cashbook").collection("entries");

function posting(row) {
  const { id, date, kind, category, amount, description, voidedAt, bankKey } = row;
  const incoming = kind === "invoice" || types[kind].sign === 1;
  return { id, billId:row.billId, date, kind, category, amount, description, voidedAt, bankKey,
    debit: incoming ? "Cash & bank" : category, credit: incoming ? category : "Cash & bank" };
}

async function readBooks(db) {
  const [ledger, sent, purchases] = await Promise.all([
    collection(db).get(),
    db.collection("websiteInvoices").where("status", "==", "sent")
      .select("number", "client", "version", "total", "paid", "payments", "issued").get(),
    bills(db).get()
  ]);
  const entries = [], open = [], imported = [];
  for (const doc of ledger.docs) {
    const row = doc.data();
    if (row.bankKey) imported.push(row.bankKey);
    // Matched receipts are represented by the invoice payment, never by a second sale.
    if (row.kind !== "invoice") entries.push(posting(row));
  }
  for (const doc of sent.docs) {
    const { number, client, version, total, paid = 0, payments = [], issued } = doc.data();
    if (total > paid) open.push({ id: doc.id, number, client, version, issued, balance: total - paid });
    for (const p of payments) {
      entries.push(posting({ id: doc.id + "/" + p.id, kind: "invoice", category: "Sales",
        description: number + " · " + client, date: p.date, amount: p.amount, bankKey: p.bankKey,
        voidedAt: p.voidedAt }));
    }
  }
  return { bills:purchases.docs.map(d=>d.data()), types, entries, open, imported, today: londonDay.format(new Date()) };
}

async function writeBook(db, body, uid) {
  const { id, date, amount, kind, bankKey, category } = body;
  const now = Date.now();
  requireValue(matches(uuid, id) || matches(fingerprint, id));
  const ref = collection(db).doc(id);
  if (body.action === "voidBook") {
    return db.runTransaction(async tx => {
      const row = (await tx.get(ref)).data();
      requireValue(row && !row.voidedAt && row.kind !== "invoice",
        "Refresh Finance. Only active, non-invoice entries can be voided here.", 409);
      const corrected = { ...row, voidedAt: now, voidedBy: uid };
      const bill = row.billId ? await applyBillPayment(db,tx,row,body,true) : null;
      tx.set(ref, corrected);
      return { entry: posting(corrected), bill };
    });
  }
  requireValue(body.action === "addBook");
  requireValue(bankKey === undefined ? matches(uuid, id) : matches(fingerprint, bankKey) && id === bankKey);
  requireValue(validDate(date) && date >= "1900-01-01" && date <= londonDay.format(now), "Check the payment date.");
  requireValue(Number.isSafeInteger(amount) && amount > 0 && amount < 10000000000, "Check the amount.");
  const record = { id, kind, amount, date, createdAt: now, createdBy: uid };
  if (bankKey) record.bankKey = bankKey;
  if (body.billId !== undefined) {
    requireValue(kind === "expense" && typeof body.billId === "string" && body.billId.length === 64);
  } else if (kind === "invoice") {
    requireValue(bankKey && matches(uuid, body.invoiceId));
  } else {
    requireValue(Object.hasOwn(types, kind) && types[kind].categories.includes(category), "Choose a category.");
    requireValue(typeof body.description === "string" && body.description.trim() &&
      body.description.length <= 160 && !/[\x00-\x1f\x7f]/.test(body.description), "Enter a short business description.");
    record.description = body.description.trim();
    record.category = category;
  }
  return db.runTransaction(async tx => {
    requireValue(!(await tx.get(ref)).exists, "Already recorded. Refresh Finance before continuing.", 409);
    if (kind === "invoice") {
      const invoiceRef = db.collection("websiteInvoices").doc(body.invoiceId);
      const invoice = (await tx.get(invoiceRef)).data();
      requireValue(invoice && invoice.version === body.version, "Invoice changed. Refresh Finance.", 409);
      const updated = applyPayment(invoice, { action: "recordPayment", amount, date, method: "Bank transfer" }, uid, now);
      const payment = updated.payments.at(-1);
      payment.bankKey = bankKey;
      tx.set(invoiceRef, updated);
      tx.set(ref, { ...record, invoiceId: invoice.id, paymentId: payment.id });
      return { invoice: updated };
    }
    const bill = body.billId ? await applyBillPayment(db,tx,record,body) : null;
    tx.set(ref, record);
    return { entry: posting(record), bill };
  });
}
module.exports = { readBooks, writeBook };
