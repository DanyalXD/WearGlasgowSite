"use strict";
const { randomUUID } = require("node:crypto");
const { requireValue } = require("./studio");
const { validId, quantity } = require("./stock");
const { money } = require("./invoice-data");
const { londonDay } = require("./availability");

function line(description, quantity, price) {
  return { description, quantity, price, amount: Math.floor((quantity * price + 50) / 100) };
}

// Only explicitly priced lines leave the studio. A null price is included in the quote.
function charges(job) {
  return (job.materials || []).filter(m => m.price != null)
    .map(m => line(m.name + " (" + m.unit + ")", m.quantity, m.price));
}
function extras(job) {
  return charges(job).reduce((sum,item) => sum + item.amount, 0);
}
function bill(job) {
  const items = charges(job);
  const base = (job.total || 0) - (job.deposit || 0);
  if (base || !items.length) items.unshift(line(job.title || "Studio work",100,base));
  const subtotal = items.reduce((sum,item) => sum + item.amount, 0);
  requireValue(subtotal < 10000000000, "The invoice must be below £100 million.");
  const notes = job.deposit ? "Base price " + money(job.total) + " less deposit received " + money(job.deposit) + "." : "";
  return {client:job.name, email:job.email || "", items, notes, subtotal, total:subtotal, vat:0, includeVat:false, vatRate:0, vatNumber:""};
}

function price(n) {
  if (n == null || n === 0) return null;
  requireValue(Number.isSafeInteger(n) && n > 0 && n <= 99999999, "Check the selling price.");
  return n;
}

// Read first. The caller commits the job, movement, stock and any unreviewed draft together.
async function materialChange(db, tx, job, body, uid, now) {
  const materials = (job.materials || []).map(m => ({...m}));
  const adding = body.action === "useMaterial";
  const index = materials.findIndex(m => m.lineId === body.lineId);
  const entry = materials[index];
  requireValue(adding || entry, "This material is no longer on the job.", 409);
  if (body.action === "priceMaterial") {
    entry.price = price(body.price);
    return { materials };
  }
  const stockRef = db.collection("websiteStock").doc(validId(adding ? body.stockId : entry.stockId));
  const stock = (await tx.get(stockRef)).data();
  requireValue(stock && !stock.archived, "Restore the stock item before changing its quantity.", 409);
  requireValue(stock.version === body.stockVersion, "Stock changed. Reopen Materials to check the balance.", 409);
  const n = quantity(body.quantity,stock.unit);
  requireValue(n > 0 && n <= 999999, "Enter a quantity up to 9,999.99.");
  if (adding) {
    requireValue(n <= stock.quantity, "There isn’t enough stock for that quantity.", 409);
    requireValue(materials.length < 39, "Use up to 39 material lines per job.");
    materials.push({lineId:randomUUID(),stockId:stock.id,name:stock.name,unit:stock.unit,
      cost:stock.cost,quantity:n,price:price(body.price)});
  } else {
    requireValue(n <= entry.quantity, "You cannot return more than this job used.");
    entry.quantity -= n;
    if (!entry.quantity) materials.splice(index,1);
  }
  const after = quantity(stock.quantity + (adding ? -n : n),stock.unit);
  const version = stock.version + 1;
  const movement = { version, at:now, uid, action:adding ? "use" : "return", jobId:body.id,
    note:"Job " + body.id.slice(0,8).toUpperCase() + " · " + (job.title || job.name).slice(0,100),
    before:stock.quantity, after, cost:adding ? stock.cost : entry.cost };
  return { materials, commit() {
    tx.update(stockRef, {version, quantity:after, updatedAt:now});
    tx.create(stockRef.collection("history").doc(String(version)), movement);
  }};
}

// Generate once per job. Studio edits to a reviewed invoice always take precedence.
async function syncDraft(db, tx, job, jobId, uid, now, create) {
  if (!create && !job.invoiceNumber) return {};
  const invoices = db.collection("websiteInvoices");
  const ref = invoices.doc(job.invoiceId || randomUUID());
  const existing = (await tx.get(ref)).data();
  if (existing) {
    if (existing.status === "draft" && existing.needsReview && existing.jobId === jobId) {
      const next = bill(job);
      if (JSON.stringify(next.items.map(i=>[i.description,i.quantity,i.price])) !==
          JSON.stringify(existing.items.map(i=>[i.description,i.quantity,i.price])) ||
          existing.notes !== next.notes || existing.client !== next.client || existing.email !== next.email) {
        tx.update(ref,{...next, version:existing.version+1, updatedAt:now, updatedBy:uid});
      }
    }
    return {invoiceId:ref.id,invoiceNumber:existing.number};
  }
  if (!create) return {};
  const recent = await tx.get(invoices.orderBy("sequence","desc").limit(1));
  const prior = recent.docs[0]?.data();
  const issued = londonDay.format(now);
  const due = new Date(Date.parse(issued)+14*86400000).toISOString().slice(0,10);
  const draft = await require("./invoices").createDraft(db,tx,ref,{
    ...bill(job), jobId, needsReview:true, address:"", issued, supplied:issued, due,
    business:prior?.business || "Wear Glasgow", contact:prior?.contact || "", payment:prior?.payment || ""
  },uid);
  return { invoiceId:ref.id, invoiceNumber:draft.number };
}
module.exports = {materialChange, syncDraft, bill, extras};
