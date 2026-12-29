"use strict";
const { validDate } = require("./availability");
const { requireValue } = require("./studio");

const defaultTemplate = {
  subject: "Invoice {{number}} from {{business}}",
  text: "Hi {{client}},\n\nPlease find invoice {{number}} attached. The balance is {{balance}}, due on {{due}}.\n\nThank you,\n{{business}}"
};
const money = pence => (pence / 100).toLocaleString("en-GB", { style: "currency", currency: "GBP" });
const date = key => new Date(key).toLocaleDateString("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
});
function field(value, label, limit, multiline = false, optional = false) {
  requireValue(typeof value === "string", "Check " + label + ".");
  const text = value.replace(/\r\n/g, "\n").trim();
  requireValue((optional || text) && text.length <= limit &&
    !(multiline ? /[\x00-\x09\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f\u2028\u2029]/).test(text),
    "Check " + label + " (up to " + limit + " characters).");
  return text;
}
function block(value, label, optional = false) {
  const text = field(value, label, 400, true, optional);
  requireValue(text.split("\n").length <= 8, "Use up to eight lines for " + label + ".");
  return text;
}
// Parse decimal strings as hundredths. Round each line, then VAT on the subtotal.
function hundredths(value, max, label) {
  requireValue(typeof value === "string" && /^\d{1,7}(\.\d{1,2})?$/.test(value),
    "Use up to two decimal places for " + label + ".");
  const [whole, fraction = ""] = value.split(".");
  const units = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  requireValue(units <= max, "Check " + label + ".");
  return units;
}
function normalise(input) {
  requireValue(input && typeof input === "object");
  const { issued, due, supplied } = input;
  requireValue(validDate(issued) && validDate(due) && validDate(supplied) && due >= issued,
    "Check your dates. Payment cannot be due before the invoice date.");
  const email = field(input.email, "client email", 254);
  requireValue(/^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(email),
    "Enter one valid client email address.");
  requireValue(Array.isArray(input.items) && input.items.length >= 1 && input.items.length <= 40,
    "Include between 1 and 40 invoice items.");
  const items = input.items.map(item => {
    const description = field(item?.description, "item description", 220);
    const quantity = hundredths(item.quantity, 999999, "quantity");
    const price = hundredths(item.price, 99999999, "unit price");
    requireValue(quantity > 0, "Quantity must be positive.");
    return { description, quantity, price, amount: Math.floor((quantity * price + 50) / 100) };
  });
  const subtotal = items.reduce((sum, item) => sum + item.amount, 0);
  requireValue(subtotal > 0 && subtotal < 10000000000, "Enter a positive total below £100 million.");
  requireValue(input.includeVat === undefined || typeof input.includeVat === "boolean", "Check the VAT setting.");
  const includeVat = input.includeVat === true;
  const vatRate = includeVat ? hundredths(input.vatRate, 10000, "VAT rate") : 0;
  const vatNumber = includeVat ? field(input.vatNumber, "VAT number", 40) : "";
  const vat = Math.floor((subtotal * vatRate + 5000) / 10000);
  return {
    client: field(input.client, "client name", 120), email, address: block(input.address, "client address"),
    business: field(input.business, "business name", 120), contact: block(input.contact, "studio address and contact details"),
    payment: block(input.payment, "payment instructions", true), notes: block(input.notes, "notes", true),
    issued, due, supplied, items, includeVat, vatRate, vatNumber, subtotal, vat, total: subtotal + vat
  };
}
function values(row) {
  return {
    number: row.number, client: row.client, email: row.email, business: row.business,
    issued: date(row.issued), due: date(row.due), supplied: date(row.supplied),
    paid: money(row.paid || 0), balance: money(row.total - (row.paid || 0)),
    total: money(row.total), subtotal: money(row.subtotal), vat: row.includeVat ? money(row.vat) : "", payment: row.payment
  };
}
function emailFields(data) {
  return {
    subject: field(data?.subject, "email subject", 200),
    text: field(data?.text, "email message", 6000, true)
  };
}
function fillTemplate(template, fields) {
  function render(text) {
    const pattern = /\{\{([a-z]+)\}\}/g;
    requireValue(!/[{}]/.test(text.replace(pattern, "")), "Check your template placeholders.");
    return text.replace(pattern, (_, key) => {
      requireValue(Object.hasOwn(fields, key), "Unknown placeholder {{" + key + "}}.");
      return fields[key];
    });
  }
  return emailFields({ subject: render(template.subject), text: render(template.text) });
}
module.exports = { normalise, defaultTemplate, emailFields, fillTemplate, values, money, date };
