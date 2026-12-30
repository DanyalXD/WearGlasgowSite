"use strict";
const { requireValue } = require("./studio");
const { normalise, defaultTemplate, emailFields, fillTemplate, values } = require("./invoice-data");
const { applyPayment, overview } = require("./studio-overview");
const invoicePdf = row => require("./invoice-pdf").invoicePdf(row);
const { ContactError } = require("./contact");

const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const conflict = "This invoice changed. Reload the invoice list and open it again.";
function current(snapshot, version) {
  const row = snapshot.data();
  requireValue(row && row.version === version, conflict, 409);
  return row;
}
async function createDraft(db, tx, ref, data, uid) {
  const counter = db.collection("websiteStudioPrivate").doc("invoiceCounter");
  const sequence = ((await tx.get(counter)).data()?.last || 0) + 1;
  const row = { ...data, id:ref.id, sequence, number:"WG-" + String(sequence).padStart(4,"0"),
    status:"draft", version:1, updatedAt:Date.now(), updatedBy:uid };
  tx.set(counter,{last:sequence});
  tx.set(ref,row);
  return row;
}
function reviewed(row) {
  requireValue(!row.needsReview, "Open the invoice, review the job details and save the draft first.", 409);
}
function save(db, ref, body, uid) {
  const data = normalise(body.invoice);
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) {
      requireValue(body.version === 0, conflict, 409);
      return createDraft(db,tx,ref,data,uid);
    }
    const previous = current(snapshot,body.version);
    requireValue(previous.status === "draft", "Only drafts can be edited.", 409);
    const row = { ...data, id:ref.id, sequence:previous.sequence, number:previous.number,
      status:"draft", version:body.version+1, updatedAt:Date.now(), updatedBy:uid };
    if (previous.jobId) row.jobId = previous.jobId;
    tx.set(ref,row);
    return row;
  });
}
async function emailDraft(row, message) {
  const { subject, text } = emailFields(message);
  // Stream transport only serialises MIME. The admin chooses an account in their mail app.
  const composer = require("nodemailer").createTransport({
    streamTransport: true, buffer: true, newline: "windows"
  });
  const draft = await composer.sendMail({
    to: { address: row.email }, headers: { "X-Unsent": "1" }, subject, text,
    disableFileAccess: true, disableUrlAccess: true,
    attachments: [{ filename: row.number + ".pdf", contentType: "application/pdf", content: await invoicePdf(row) }]
  });
  return { draft: draft.message.toString("base64") };
}
async function invoiceAction(db, body, uid) {
  if (body.action === "approveBank") return require("./books").approveBank(db,body,uid);
  if (body.action === "linkBank") return require("./books").linkBank(db,body,uid);
  if (body.action === "books") return require("./books").readBooks(db);
  if (body.action === "addBook" || body.action === "voidBook") return require("./books").writeBook(db, body, uid);
  if (body.action === "dashboard") return overview(db);
  const invoices = db.collection("websiteInvoices");
  const templateRef = db.collection("websiteInvoiceTemplates").doc(uid);
  if (body.action === "list") {
    let query = invoices.orderBy("sequence", "desc");
    if (body.before != null) {
      requireValue(Number.isSafeInteger(body.before) && body.before > 0);
      query = query.startAfter(body.before);
    }
    const { docs } = await query.limit(51).get();
    return { rows: docs.slice(0, 50).map(d => d.data()), more: docs.length > 50 };
  }
  if (body.action === "template") return (await templateRef.get()).data() || defaultTemplate;
  if (body.action === "saveTemplate") {
    const template = emailFields(body.template);
    const placeholders = ["number", "client", "email", "business", "issued", "due", "supplied", "total", "subtotal", "vat", "payment", "paid", "balance"];
    fillTemplate(template, Object.fromEntries(placeholders.map(k => [k, k])));
    requireValue(!template.subject.includes("{{payment}}"), "Put payment instructions in the message only.");
    await templateRef.set(template);
    return template;
  }
  requireValue(typeof body.id === "string" && idPattern.test(body.id));
  const ref = invoices.doc(body.id);
  if (body.action === "save") return save(db, ref, body, uid);
  if (body.action === "paymentHistory") {
    const row = (await ref.get()).data();
    requireValue(row?.status === "sent", "Refresh the dashboard to see the latest invoices.", 409);
    return row;
  }
  if (body.action === "recordPayment" || body.action === "voidPayment") {
    return db.runTransaction(async tx => {
      const updated = applyPayment(current(await tx.get(ref), body.version), body, uid);
      tx.set(ref, updated);
      return updated;
    });
  }
  if (body.action === "markSent") {
    return db.runTransaction(async tx => {
      const row = current(await tx.get(ref), body.version);
      reviewed(row);
      requireValue(row.status === "draft", conflict, 409);
      const updated = { ...row, version: row.version + 1, status: "sent", sentAt: Date.now(), updatedAt: Date.now(), updatedBy: uid };
      tx.set(ref, updated);
      return updated;
    });
  }
  const row = current(await ref.get(), body.version);
  reviewed(row);
  if (body.action === "pdf") return { pdf: (await invoicePdf(row)).toString("base64") };
  if (body.action === "compose") {
    const message = fillTemplate((await templateRef.get()).data() || defaultTemplate, values(row));
    return { ...message, pdf: (await invoicePdf(row)).toString("base64") };
  }
  if (body.action === "draft") return emailDraft(row, body.message);
  throw new ContactError(400, "Unknown invoice action.");
}
module.exports = { invoiceAction, createDraft };
