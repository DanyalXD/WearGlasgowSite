const test = require("node:test");
const assert = require("node:assert/strict");

async function setup(t) {
  const component = await import("../admin/confirmation.js");
  let dialog;
  global.document = {
    body: { append(node) { dialog = node; } },
    createElement(tag) {
      assert.equal(tag, "dialog");
      const children = new Map();
      return {
        classList: { toggle() {} }, setAttribute() {}, showModal() {}, close() {},
        remove() { dialog = null; },
        querySelector(selector) {
          if (!children.has(selector)) children.set(selector, { setAttribute() {} });
          return children.get(selector);
        }
      };
    }
  };
  t.after(() => { component.dismissConfirmation(); delete global.document; });
  return { ...component, current: () => dialog };
}

test("only an explicit confirmation can approve a pending action", async t => {
  const { confirmAction, current, dismissConfirmation } = await setup(t);
  const ask = () => confirmAction({ title: "Continue?", message: "Check first.", action: "Approve" });
  for (const cancel of [
    dialog => dialog.querySelector("[data-cancel]").onclick(),
    dialog => dialog.onclick({ target: dialog }),
    dialog => dialog.onclose(),
    dismissConfirmation
  ]) {
    const result = ask();
    const first = current();
    assert.equal(await ask(), false);
    cancel(first);
    assert.equal(await result, false);
    assert.equal(current(), null);
    const next = ask();
    first.onclose(); // A delayed close event must not dismiss the next action.
    current().querySelector("[data-confirm]").onclick();
    assert.equal(await next, true);
    assert.equal(current(), null);
  }
});

test("confirmation details are displayed as text and removed after closing", async t => {
  const { confirmAction, current } = await setup(t);
  const detail = "<b>Example Studio</b>";
  const result = confirmAction({
    title: "Mark invoice as sent?", message: "Check first.", action: "Mark as sent",
    summary: { label: "WG-0001", detail, value: "£42.00" }
  });
  const dialog = current();
  assert.equal(dialog.innerHTML.includes(detail), false);
  assert.equal(dialog.querySelector("span").textContent, detail);
  assert.equal(dialog.querySelector("b").textContent, "£42.00");
  dialog.querySelector("[data-cancel]").onclick();
  assert.equal(await result, false);
  assert.equal(current(), null);
});
