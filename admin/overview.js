import { confirmAction } from "./confirmation.js?v=1";

const $ = id => document.getElementById(id);
const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const money = amount => gbp.format(amount / 100);
const london = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" });
export const today = () => london.format(new Date());
const date = (key, options = { day: "numeric", month: "short", year: "numeric" }) =>
  new Date(key).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
const paymentFields = $("pay-form").elements;
const dialog = $("payments");
const set = (id, value) => { $(id).textContent = value; };
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export function setupOverview({ request, run, onPayment, composing }) {
  const api = (action, data) => request(action, data, "studioInvoices");
  let selected, loaded = 0, revision = 0;
  function invalidate() { loaded = 0; revision++; }
  function closePayments() {
    selected = null;
    dialog.close();
    $("pay-form").reset();
    for (const field of ["client","balance","paid","total","history"]) set("pay-" + field, "");
  }
  function reset() {
    invalidate();
    closePayments();
    for (const id of ["overview-date","cash-total","cash-period","cash-bars","open-total","late-total",
      "open-caption","late-caption","bookings-total","new-total","unpaid-list","booking-list","activity-list"]) set(id, "");
  }
  function list(id, entries, empty, make) {
    const root = $(id);
    root.replaceChildren(...entries.map(make));
    if (!entries.length) root.append(element("p", empty));
  }
  function line(label, detail, right, action) {
    const row = element(action ? "button" : "div", "");
    row.className = "overview-line";
    const left = element("span", "");
    left.append(element("strong", label), element("small", detail));
    row.append(left, element("span", right));
    if (action) row.onclick = action;
    return row;
  }
  function render(data) {
    const { today: day, months } = data;
    set("overview-date", date(day, {weekday:"long", month:"long", day:"numeric"}));
    const peak = Math.max(...months.map(m => m.amount), 1);
    const bars = $("cash-bars");
    function selectMonth(index) {
      const { month, amount } = months[index];
      set("cash-period", date(month + "-01", {month:"long",year:"numeric"}));
      set("cash-total", money(amount));
      [...bars.children].forEach((btn,i) => btn.setAttribute("aria-pressed", String(i === index)));
    }
    bars.replaceChildren(...months.map(({month, amount}, i) => {
      const button = element("button", "");
      const bar = element("span", "");
      bar.style.height = Math.max(3, amount / peak * 65) + "px";
      button.title = date(month + "-01",{month:"long",year:"numeric"}) + " · " + money(amount);
      button.setAttribute("aria-label", button.title);
      button.append(bar, element("small", date(month + "-01",{month:"short"})));
      button.onclick = () => selectMonth(i);
      return button;
    }));
    selectMonth(months.length - 1);
    const count = n => n + (n === 1 ? " invoice" : " invoices");
    set("open-total", money(data.outstanding));
    set("open-caption", count(data.openCount));
    set("late-total", money(data.overdue));
    set("late-caption", count(data.overdueCount));
    $("late-total").classList.toggle("late", data.overdue > 0);
    set("bookings-total", data.bookingCount);
    set("new-total", data.newEnquiries);
    list("unpaid-list", data.open, "No outstanding invoices.", item => {
      const late = item.due < day;
      const row = line(item.client, item.number + " · " + (late ? "Overdue" : "Due") + " " + date(item.due),
        money(item.balance) + " ›", () => run(async () => {
          if (composing(item.id)) throw new Error("Close the email for " + item.number + " in Invoices before updating its balance.");
          openPayments(await api("paymentHistory", {id:item.id}));
        }));
      row.classList.toggle("late", late);
      row.setAttribute("aria-haspopup","dialog");
      return row;
    });
    list("booking-list", data.upcoming, "No upcoming bookings.", item =>
      line(item.name, item.date === day ? "Today" : date(item.date, {weekday:"long"}), date(item.date)));
    list("activity-list", data.activity, "New enquiries, sent invoices and payments will appear here.", item =>
      line(item.name, item.type === "payment" ? money(item.amount) + " received · " + item.number :
        item.type === "sent" ? item.number + " marked as sent" : "New enquiry", date(london.format(item.at))));
  }
  async function load() {
    const ticket = revision;
    const result = await api("dashboard");
    if (ticket !== revision) {
      // A payment or booking changed during this read. Never display its stale totals.
      if (!$("overview").hidden) return load();
      return;
    }
    render(result);
    loaded = Date.now();
  }
  $("overview-refresh").onclick = () => run(load, "Dashboard refreshed.");
  for (const button of document.querySelectorAll(".jump-balances")) {
    button.onclick = () => $("balances").scrollIntoView({block:"start"});
  }
  $("pay-close").onclick = closePayments;
  dialog.oncancel = event => { event.preventDefault(); closePayments(); };
  dialog.onclick = event => { if (event.target === dialog) closePayments(); };
  function openPayments(row) {
    selected = row;
    const paid = row.paid || 0, due = row.total - paid;
    set("pay-client", row.number + " · " + row.client);
    set("pay-total", money(row.total));
    set("pay-paid", money(paid));
    set("pay-balance", money(due));
    $("pay-form").hidden = !due;
    paymentFields.amount.max = paymentFields.amount.value = (due / 100).toFixed(2);
    paymentFields.date.max = paymentFields.date.value = today();
    paymentFields.method.value = "";
    const history = $("pay-history");
    history.replaceChildren();
    for (const p of [...(row.payments || [])].reverse()) {
      const entry = line(money(p.amount) + " · " + p.method, date(p.date), p.voidedAt ? "Voided" : "");
      if (!p.voidedAt) {
        const undo = element("button", "Void");
        undo.className = "plain";
        undo.onclick = () => savePayment({paymentId:p.id}, p.amount);
        entry.lastChild.append(undo);
      }
      history.append(entry);
    }
    dialog.showModal();
  }
  $("pay-form").onsubmit = event => {
    event.preventDefault();
    const { amount, date, method } = paymentFields;
    savePayment({amount: Math.round(amount.valueAsNumber * 100), date:date.value, method:method.value});
  };
  async function savePayment(data, voidAmount) {
    const row = selected;
    const balance = row.total - (row.paid || 0) - (data.amount || 0);
    const ok = await confirmAction({
      title: voidAmount ? "Void payment?" : "Record payment?",
      summary: {label:row.number,detail:row.client,value:money(voidAmount || data.amount)},
      message: voidAmount ? "This corrects the invoice balance and keeps a history of the entry. No money will be refunded." :
        data.method + " on " + date(data.date) + ". " + (balance ? money(balance) + " will remain due." : "This will mark the invoice as paid."),
      danger: !!voidAmount, action: voidAmount ? "Void payment" : "Record payment"
    });
    if (!ok || selected !== row) return;
    closePayments();
    await run(async () => {
      const updated = await api(voidAmount ? "voidPayment" : "recordPayment", {id:row.id,version:row.version,...data});
      invalidate();
      onPayment(updated);
      if (!$("overview").hidden) {
        const paymentRevision = revision;
        try { await load(); }
        catch (error) {
          if (revision === paymentRevision) {
            throw new Error("Payment " + (voidAmount ? "voided" : "recorded") + ". Refresh Home to update the totals.");
          }
          throw error;
        }
      }
    }, voidAmount ? "Payment voided." : "Payment recorded for " + row.number + ".");
  }
  return { load, reset, invalidate, openPayments, closePayments, ready: () => Date.now() - loaded < 45000 };
}
