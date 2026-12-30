"use strict";
const { requireValue } = require("./studio");

const conflict = "Stock has changed. Refresh Stock and check your count before saving.";
const units = ["m", "each", "reel", "pack", "pair", "roll"];
const categories = ["Fabric", "Thread", "Fastenings", "Trim", "Packaging", "Other"];
function validId(id) {
  requireValue(typeof id === "string" && /^WG-[A-F0-9]{8}$/.test(id), "Check the stock code.");
  return id;
}
function text(value = "", max = 100) {
  requireValue(typeof value === "string" && value.trim().length <= max && !/[\x00-\x1f\x7f]/.test(value),
    "Check the stock details.");
  return value.trim();
}
// Quantities are hundredths of a unit. Only metres allow fractions.
function quantity(n, unit) {
  requireValue(Number.isSafeInteger(n) && n >= 0 && n <= 99999999 && (unit === "m" || n % 100 === 0),
    "Use whole units or metres to two decimal places. Stock cannot be negative.");
  return n;
}
function details(input, unit) {
  const name = text(input.name);
  requireValue(name && categories.includes(input.category), "Enter a material and category.");
  const cost = input.cost ?? null;
  requireValue(cost === null || (Number.isSafeInteger(cost) && cost >= 0 && cost <= 9999999), "Check the unit cost.");
  return { name, category:input.category, location:text(input.location,60), supplier:text(input.supplier),
    cost, minimum:quantity(input.minimum ?? 0, unit) };
}
async function stockAction(db, body, uid) {
  const items = db.collection("websiteStock");
  const { action } = body;
  if (action === "list") {
    const query = items.orderBy("id");
    const page = await (body.after ? query.startAfter(validId(body.after)) : query).limit(251).get();
    return { items:page.docs.slice(0,250).map(doc => doc.data()), next:page.docs.length > 250 ? page.docs[249].id : null };
  }
  if (action === "history") {
    const history = items.doc(validId(body.id)).collection("history").orderBy("version","desc");
    const page = await history.limit(30).get();
    return { events:page.docs.map(doc => doc.data()) };
  }
  requireValue(["create","edit","receive","use","count","archive","restore"].includes(action));
  const entries = action === "count" ? body.entries : [body];
  requireValue(Array.isArray(entries) && entries.length && entries.length <= 200, "Count 1 to 200 items at a time.");
  const refs = entries.map(entry => items.doc(validId(entry?.id)));
  requireValue(new Set(refs.map(ref => ref.id)).size === refs.length, "Each item can be counted once.");
  const note = text(body.note,160);
  return db.runTransaction(async tx => {
    const snapshots = await tx.getAll(...refs);
    const at = Date.now();
    const updated = entries.map((entry, i) => {
      const ref = refs[i], old = snapshots[i].data();
      const version = (old?.version || 0) + 1;
      let row;
      if (action === "create") {
        requireValue(!old, "Code already saved. Refresh Stock before adding another item.", 409);
        requireValue(units.includes(entry.unit), "Select a unit.");
        row = { id:ref.id, unit:entry.unit, ...details(entry,entry.unit), quantity:quantity(entry.quantity,entry.unit),
          archived:false, countedAt:at };
      } else {
        requireValue(old && old.version === entry.version && old.archived === (action === "restore"), conflict, 409);
        row = { ...old };
        if (action === "edit") Object.assign(row, details(entry,old.unit));
        if (action === "archive" || action === "restore") {
          requireValue(old.quantity === 0, "Only empty items can be archived.");
          row.archived = action === "archive";
        }
        if (action === "count") {
          row.quantity = quantity(entry.quantity,old.unit);
          row.countedAt = at;
        }
        if (action === "receive" || action === "use") {
          const amount = quantity(entry.quantity,old.unit);
          requireValue(amount > 0, "Enter a positive quantity.");
          row.quantity = quantity(old.quantity + (action === "receive" ? amount : -amount),old.unit);
        }
      }
      Object.assign(row, { version, updatedAt:at });
      tx.set(ref,row);
      tx.create(ref.collection("history").doc(String(version)), {
        version, at, uid, action, note, before:old?.quantity ?? 0, after:row.quantity, cost:row.cost
      });
      return row;
    });
    return { items:updated };
  });
}
module.exports = { stockAction, validId, quantity };
