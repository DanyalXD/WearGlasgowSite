"use strict";
const PDFDocument = require("pdfkit");
const path = require("node:path");
const { money, date } = require("./invoice-data");

// Each call creates a fresh document in memory. Nothing is uploaded or written to disk.
async function invoicePdf(row) {
  const doc = new PDFDocument({ size: "A4", margin: 0, autoFirstPage: false,
    info: { Title: "Invoice " + row.number, Author: row.business } });
  doc.registerFont("Body", path.join(__dirname, "fonts", "OpenSans-Regular.ttf"));
  const chunks = [];
  const output = new Promise((resolve, reject) => {
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const ink = "#21211c", grey = "#5b5c53", rule = "#d6d7ce";
  let y, page = 0;
  function print(text, x, top, width, size = 10, font = "Body", align = "left", color = ink) {
    doc.fillColor(color).font(font).fontSize(size).text(text, x, top, { width, align, lineGap: 2 });
    return doc.y;
  }
  const label = (text, x, top, w, align) => print(text, x, top, w, 8, "Helvetica-Bold", align, grey);
  const height = (text, width) => doc.font("Body").fontSize(10).heightOfString(text, {width, lineGap: 2});
  const line = (top, color = rule) => doc.moveTo(44, top).lineTo(551, top).lineWidth(.7).stroke(color);
  function newPage() {
    page++;
    doc.addPage();
    doc.image(path.join(__dirname, "wear-logo.jpg"), 44, 26, { width: 64 });
    print("Invoice", 126, 39, 211, 44, "Times-Italic");
    print(row.number, 340, 48, 211, 12, "Body", "right");
    line(104, ink);
    line(784);
    label("WEAR GLASGOW     /     " + row.number, 44, 799, 290);
    label("PAGE  " + page, 440, 799, 111, "right");
    y = 125;
  }
  function tableHead() {
    label("DESCRIPTION", 44, y, 240);
    label("QTY", 294, y, 50, "right");
    label("UNIT PRICE", 352, y, 88, "right");
    label("AMOUNT", 450, y, 101, "right");
    line(y + 17, ink);
    y += 27;
  }
  newPage();
  for (const [i, [key, value]] of [["ISSUED", row.issued], ["SUPPLIED", row.supplied], ["DUE", row.due]].entries()) {
    const x = [44, 308, 449][i];
    label(key, x, y, 100);
    print(date(value), x, y + 14, 100);
  }
  y += 56;
  function party(title, name, lines, x) {
    label(title, x, y, 238);
    const end = print(name, x, y + 16, 238, 13);
    return print(lines, x, end + 4, 238, 10, "Body", "left", grey);
  }
  y = Math.max(party("FROM", row.business, row.contact + (row.vatNumber ? "\nVAT " + row.vatNumber : ""), 44),
    party("BILL TO", row.client, row.address + "\n" + row.email, 308)) + 32;
  if (y > 670) newPage();
  tableHead();
  for (const item of row.items) {
    const h = height(item.description, 240);
    if (y + h + 16 > 764) { newPage(); tableHead(); }
    print(item.description, 44, y, 240);
    print(String(item.quantity / 100), 294, y, 50, 10, "Body", "right");
    print(money(item.price), 352, y, 88, 10, "Body", "right");
    print(money(item.amount), 450, y, 101, 10, "Body", "right");
    y += h + 10;
    line(y);
    y += 10;
  }
  if (y + 80 + (row.includeVat ? 42 : 0) + (row.paid ? 42 : 0) > 764) newPage();
  const totals = row.includeVat ? [["Subtotal", row.subtotal]] : [];
  if (row.includeVat) totals.push(["VAT (" + row.vatRate / 100 + "%)", row.vat]);
  if (row.paid) totals.push(["Invoice total", row.total], ["Payments received", row.paid]);
  for (const [key, amount] of totals) {
    print(key, 291, y, 115);
    print(money(amount), 410, y, 141, 10, "Body", "right");
    y += 21;
  }
  doc.rect(44, y + 3, 507, 48).fill("#f0f2e9");
  print(row.paid ? "Balance due" : "Total due", 57, y + 17, 192, 22, "Times-Italic");
  print(money(row.total - (row.paid || 0)), 251, y + 13, 286, 18, "Body", "right");
  y += 80;
  for (const [key, text] of [["PAYMENT DETAILS", row.payment], ["NOTES", row.notes]]) {
    if (!text) continue;
    if (y + height(text, 507) + 22 > 764) newPage();
    label(key, 44, y, 507);
    y = print(text, 44, y + 16, 507) + 20;
  }
  doc.end();
  return output;
}
module.exports = { invoicePdf };
