"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { invoicePdf } = require("../functions/invoice-pdf");
const { normalise } = require("../functions/invoice-data");
const helpers = import("../admin/invoice-attachment.js");

test("the PDF-only share contains exactly the downloaded bytes without text fields", async () => {
  const { invoiceFile, pdfShare } = await helpers;
  const row = normalise({
    client: "Sample", email: "sample@example.com", address: "Example address",
    business: "Wear Glasgow", contact: "Example studio", payment: "", notes: "",
    issued: "2026-11-01", supplied: "2026-11-01", due: "2026-11-15",
    items: [{description: "Fitting", quantity: "1", price: "42.02"}]
  });
  const pdf = await invoicePdf({ ...row, number: "WG-0001" });
  const file = invoiceFile(pdf.toString("base64"), "WG-0001");
  const share = pdfShare(file);
  assert.deepEqual(Object.keys(share), ["files"]);
  assert.equal(share.files.length, 1);
  assert.equal(share.files[0].name, "WG-0001.pdf");
  assert.equal(share.files[0].type, "application/pdf");
  assert.deepEqual(Buffer.from(await share.files[0].arrayBuffer()), pdf);
  assert.throws(() => invoiceFile(pdf.subarray(0, -16).toString("base64"), "WG-0001"), /incomplete/);
  assert.throws(() => invoiceFile("invalid!"), /incomplete/);
});
test("mail link keeps the recipient and template fields separate, including punctuation and line breaks", async () => {
  const { mailLink } = await helpers;
  const link = new URL(mailLink("a+b@example.com", "WG-0001 £42.02 & VAT", "Hello Léa\n#1 &cc=sample@example.com"));
  assert.equal(decodeURIComponent(link.pathname), "a+b@example.com");
  assert.deepEqual([...link.searchParams], [["subject", "WG-0001 £42.02 & VAT"], ["body", "Hello Léa\r\n#1 &cc=sample@example.com"]]);
});
