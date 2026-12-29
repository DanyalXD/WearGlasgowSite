const test = require("node:test");
const assert = require("node:assert/strict");
const mail = import("../admin/invoice-mail.js");
const invoice = {
  email: "lea+studio@example.com", subject: "WG-0001 & fittings",
  text: "Hi Léa,\n£123.00 due #1 & 2", attachment: { name: "WG-0001.pdf" }
};

test("addressed email keeps the @ and encodes plus tags, subject and body", async () => {
  const { invoiceMailto } = await mail;
  const uri = invoiceMailto(invoice.email, invoice.subject, invoice.text);
  assert.ok(uri.startsWith("mailto:lea%2Bstudio@example.com?"));
  const params = new URL(uri).searchParams;
  assert.equal(params.get("subject"), invoice.subject);
  assert.equal(params.get("body"), invoice.text.replace("\n", "\r\n"));
  assert.equal(params.size, 2);
});

test("the recipient is copied before handing the PDF and message to the mail app", async () => {
  const { shareInvoice } = await mail;
  const calls = [];
  const device = {
    clipboard: { async writeText(address) { await Promise.resolve(); calls.push(address); } },
    async share(payload) { calls.push(payload); }
  };
  assert.equal(await shareInvoice(device, invoice, true, () => true), "shared");
  assert.deepEqual(calls, [invoice.email, {
    title: invoice.subject, text: invoice.text, files: [invoice.attachment]
  }]);
});

test("clipboard denial needs an explicit second tap to share without copying", async () => {
  const { shareInvoice } = await mail;
  let count = 0;
  const device = { clipboard: { async writeText() { throw Error("Denied"); } }, share() { count++; } };
  assert.equal(await shareInvoice(device, invoice, true, () => true), "copy-failed");
  assert.equal(count, 0);
  assert.equal(await shareInvoice(device, invoice, false, () => true), "shared");
  assert.equal(count, 1);
});

test("never share a stale invoice or attempt a share after the tap expires", async () => {
  const { shareInvoice } = await mail;
  const device = { clipboard: { async writeText() {} }, share() { assert.fail(); } };
  assert.equal(await shareInvoice(device, invoice, true, () => false), "cancelled");
  device.userActivation = { isActive: false };
  assert.equal(await shareInvoice(device, invoice, true, () => true), "tap-again");
});
