"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
function setup(enabled = true) {
  const button = { textContent: "Send enquiry" };
  const fields = { disabled: true };
  const status = { textContent: "Unavailable", dataset: {} };
  const values = { name: "Test Visitor", email: "visitor@example.com", phone: "", message: "A project enquiry for the studio", website: "" };
  let handler, nextResult = { ok: true, status: 202 }, count = 0, reset = false;
  const requests = [];
  const errors = {};
  const elements = Object.fromEntries(Object.keys(values).map(key => [key, {
    setCustomValidity(message) { errors[key] = message; }
  }]));
  const form = { elements, querySelector: (selector) => selector === "fieldset" ? fields : button,
    addEventListener: (type, callback) => { if (type === "submit") handler = callback; },
    reportValidity: () => !Object.values(errors).some(Boolean),
    setAttribute() {}, removeAttribute() {}, reset: () => { reset = true; } };
  const crypto = { randomUUID: () => `request-${++count}` };
  const context = { window: { WEAR_CONTACT: { enabled, endpoint: "https://example.com/submit" }, crypto }, crypto,
    document: { querySelector: () => null, getElementById: (id) => id === "contact-form" ? form : status },
    FormData: class { get(key) { return values[key]; } }, AbortController, setTimeout, clearTimeout,
    fetch: async (_, request) => { requests.push(JSON.parse(request.body)); return nextResult; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8"), context);
  return { fields, status, requests, values, errors, wasReset: () => reset, fail: () => { nextResult = { ok: false, status: 503 }; },
    submit: () => handler({ preventDefault() {} }) };
}
for (const [field, invalid] of [["name", "   "], ["email", "visitor@example"], ["message", "  Too short  "]]) {
  test(`invalid ${field} is flagged before sending and can be corrected`, async () => {
    const h = setup();
    const valid = h.values[field];
    h.values[field] = invalid;
    await h.submit();
    assert.ok(h.errors[field]);
    assert.equal(h.requests.length, 0);
    assert.equal(h.wasReset(), false);
    h.values[field] = valid;
    await h.submit();
    assert.equal(h.requests.length, 1);
  });
}
test("unconfigured form stays disabled", () => {
  const h = setup(false); assert.equal(h.fields.disabled, true); assert.match(h.status.textContent, /temporarily unavailable/);
});
test("successful submission confirms receipt and resets the form", async () => {
  const h = setup(); await h.submit(); assert.equal(h.status.dataset.state, "success"); assert.equal(h.wasReset(), true);
  assert.equal(h.fields.disabled, false);
});
test("failure preserves the form and unchanged retries keep the same ID", async () => {
  const h = setup(); h.fail(); await h.submit(); await h.submit();
  assert.equal(h.wasReset(), false); assert.equal(h.requests[0].requestId, h.requests[1].requestId);
  assert.equal(h.status.dataset.state, "error"); assert.equal(h.fields.disabled, false);
});
test("edited enquiries get a new ID after a failed submission", async () => {
  const h = setup(); h.fail(); await h.submit(); h.values.message = "A different project enquiry"; await h.submit();
  assert.notEqual(h.requests[0].requestId, h.requests[1].requestId);
});
test("an optional preferred date is included and changing dates starts a new request", async () => {
  const h = setup();
  h.values.preferredDate = "2027-01-11";
  h.fail();
  await h.submit();
  h.values.preferredDate = "2027-01-12";
  await h.submit();
  assert.equal(h.requests[0].preferredDate, "2027-01-11");
  assert.equal(h.requests[1].preferredDate, "2027-01-12");
  assert.notEqual(h.requests[0].requestId, h.requests[1].requestId);
});
