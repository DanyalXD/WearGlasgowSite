"use strict";
const { londonDay, validDate } = require("./availability");
const { requireValue } = require("./studio");

const methods = ["Bank transfer", "Cash", "Card", "Other"];

// Immutable invoice amounts. Correct a recording mistake by voiding the entry,
// retaining the original receipt and who made each change.
function applyPayment(row, body, uid, now = Date.now()) {
  requireValue(row.status === "sent", "Mark this invoice as sent before recording a payment.", 409);
  let payments = row.payments || [];
  const active = payments.filter(p => !p.voidedAt);
  const balance = row.total - active.reduce((n, p) => n + p.amount, 0);
  if (body.action === "voidPayment") {
    requireValue(active.some(p => p.id === body.paymentId), "This payment is no longer active.", 409);
    payments = payments.map(p => p.id === body.paymentId ? { ...p, voidedAt: now, voidedBy: uid } : p);
  } else {
    const { amount, date, method } = body;
    requireValue(Number.isSafeInteger(amount) && amount > 0 && amount <= balance,
      "Enter a positive amount no greater than the balance.");
    requireValue(validDate(date) && date >= "1900-01-01" && date <= londonDay.format(now),
      "Enter a valid payment date up to today.");
    requireValue(methods.includes(method), "Choose a payment method.");
    payments = [...payments, { id: row.version + 1, amount, date, method, recordedAt: now, recordedBy: uid }];
  }
  const paid = payments.filter(p => !p.voidedAt).reduce((n,p) => n + p.amount, 0);
  return { ...row, payments, paid, updatedAt: now, updatedBy: uid, version: row.version + 1 };
}

function summarise(invoices, bookings, enquiries, today) {
  const month = today.slice(0, 7);
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(month + "-01");
    d.setUTCMonth(d.getUTCMonth() + i - 5);
    return { month: d.toISOString().slice(0, 7), amount: 0 };
  });
  const activity = [];
  const open = [];
  let outstanding = 0, overdue = 0, overdueCount = 0;
  for (const row of invoices) {
    const balance = row.total - (row.paid || 0);
    if (balance > 0) {
      outstanding += balance;
      if (row.due < today) { overdue += balance; overdueCount++; }
      open.push({ id: row.id, number: row.number, client: row.client, due: row.due, balance });
    }
    for (const p of row.payments || []) {
      if (p.voidedAt) continue;
      const period = months.find(m => m.month === p.date.slice(0, 7));
      if (period) period.amount += p.amount;
      activity.push({ type: "payment", name: row.client, number: row.number, amount: p.amount, at: p.recordedAt });
    }
    if (row.sentAt) activity.push({ type: "sent", name: row.client, number: row.number, at: row.sentAt });
  }
  let newEnquiries = 0;
  for (const item of enquiries) {
    const at = item.createdAt.toMillis();
    if (londonDay.format(at).slice(0, 7) === month) newEnquiries++;
    activity.push({ type: "enquiry", name: item.name, at });
  }
  const upcoming = bookings.filter(b => b.decision === "approved" && b.preferredDate >= today)
    .map(b => ({ name: b.name, date: b.preferredDate })).sort((a,b) => a.date.localeCompare(b.date));
  return {
    today, months, received: months.at(-1).amount, outstanding, overdue, overdueCount,
    openCount: open.length, open: open.sort((a,b) => a.due.localeCompare(b.due)).slice(0, 5),
    newEnquiries, bookingCount: upcoming.length, upcoming: upcoming.slice(0, 5),
    activity: activity.sort((a,b) => b.at - a.at).slice(0, 5)
  };
}

async function overview(db, now = Date.now()) {
  const today = londonDay.format(now);
  // Include the first hour of the month in BST, then check local dates above.
  const since = new Date(Date.parse(today.slice(0, 7) + "-01") - 3600000);
  const inbox = db.collection("websiteEnquiries");
  const [sales, dates, recent] = await Promise.all([
    db.collection("websiteInvoices").where("status", "==", "sent")
      .select("number", "client", "due", "total", "paid", "payments", "sentAt").get(),
    inbox.where("preferredDate", ">=", today).select("name", "preferredDate", "decision").get(),
    inbox.where("createdAt", ">=", since).select("name", "createdAt").get()
  ]);
  return summarise(sales.docs.map(d => ({ ...d.data(), id: d.id })),
    dates.docs.map(d => d.data()), recent.docs.map(d => d.data()), today);
}
module.exports = { overview, summarise, applyPayment };
