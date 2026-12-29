import { invoiceFile, pdfShare, mailLink } from "./invoice-attachment.js";
const $ = id => document.getElementById(id);
const currency = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const money = value => currency.format(value / 100);
const fields = ["business", "contact", "payment", "client", "address", "email", "issued", "supplied", "due", "notes", "vatRate", "vatNumber"];
const statuses = { draft: "Draft", sent: "Sent" };
const placeholders = ["client", "number", "total", "due", "issued", "supplied", "email", "business", "subtotal", "vat", "payment"];
function el(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}
function dueDate(issued) {
  const date = new Date(issued);
  date.setUTCDate(date.getUTCDate() + 14);
  return date.toISOString().slice(0, 10);
}
function downloadFile(blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = blob.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function setupInvoices({ request, run, say }) {
  const api = (action, data = {}) => request(action, data, "studioInvoices");
  const form = $("invoice-form"), mail = $("email-form"), items = $("invoice-items");
  const field = key => form.elements.namedItem(key);
  const { subject, text } = mail.elements;
  let rows = [], current, dirty = false, mailDirty = false, templateMode = false;
  let target = text, attachment = null;
  const services = new Map();
  const reference = () => ({ id: current.id, version: current.version });
  const canLeave = () => !(dirty || mailDirty) || confirm("Discard your unsaved changes?");
  window.addEventListener("beforeunload", event => {
    if (dirty || mailDirty) { event.preventDefault(); event.returnValue = true; }
  });
  function view(name) {
    const diary = name === "diary";
    $("diary").hidden = !diary;
    $("billing").hidden = diary;
    $("diary-tab").setAttribute("aria-pressed", diary);
    $("invoice-tab").setAttribute("aria-pressed", !diary);
    for (const id of ["invoice-list", "invoice-edit", "invoice-email"]) $(id).hidden = id !== name;
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function reset() {
    dirty = mailDirty = false;
    current = attachment = null;
    rows = [];
    services.clear();
    form.reset();
    mail.reset();
    clearFilters();
    for (const id of ["invoice-rows", "invoice-items", "services", "email-to", "mail-step", "email-note", "invoice-title",
      "invoice-status","inv-total","inv-tax","inv-net","email-title"]) $(id).replaceChildren();
    $("past-client").length = 1;
    view("diary");
  }
  function history() {
    const clients = new Set();
    services.clear();
    $("past-client").length = 1;
    $("services").replaceChildren();
    for (const row of rows) {
      const key = row.email.toLowerCase() + "\n" + row.client;
      if (!clients.has(key)) {
        clients.add(key);
        $("past-client").add(new Option(row.client + " · " + row.email, row.id));
      }
      for (const item of row.items) {
        if (services.has(item.description)) continue;
        services.set(item.description, item.price);
        $("services").append(new Option(money(item.price), item.description));
      }
    }
  }
  function renderList() {
    const root = $("invoice-rows");
    root.replaceChildren();
    const query = $("invoice-search").value.trim().toLowerCase();
    const statusFilter = $("invoice-filter").value;
    const from = $("invoice-from").value, to = $("invoice-to").value;
    let total = 0;
    for (const row of rows) {
      if ((statusFilter && row.status !== statusFilter) || (from && row.issued < from) || (to && row.issued > to)) continue;
      if (![row.number,row.client,row.email].some(v => v.toLowerCase().includes(query))) continue;
      total += row.total;
      const button = el("button", "", "inv-record");
      const who = el("span", "");
      who.append(el("strong", row.client), el("small", row.email));
      const status = el("span", statuses[row.status], "tag" + (row.status === "sent" ? " active" : ""));
      const due = new Date(row.due).toLocaleDateString("en-GB", {dateStyle:"medium", timeZone:"UTC"});
      const number = el("span", row.number);
      number.append(el("small", new Date(row.issued).toLocaleDateString("en-GB", {dateStyle:"medium", timeZone:"UTC"})));
      button.append(number, who, el("span", "Due " + due), status, el("strong", money(row.total)));
      button.onclick = () => { say(""); edit(row); };
      root.append(button);
    }
    const count = root.children.length;
    $("invoice-count").textContent = count + (count === 1 ? " invoice" : " invoices") +
      ($("invoice-more").hidden ? "" : " · More available below");
    $("history-total").textContent = "Total shown  " + money(total);
    if (!root.children.length) root.append(el("p", rows.length ? "No matches in the loaded invoices." :
      "Create your first invoice to start saving clients and services.", "note"));
  }
  async function load(append = false) {
    const result = await api("list", append ? { before: rows.at(-1).sequence } : {});
    rows = append ? rows.concat(result.rows) : result.rows;
    $("invoice-more").hidden = !result.more;
    history();
    renderList();
  }
  function showList() {
    if (!canLeave()) return;
    run(async () => {
      await load();
      dirty = mailDirty = false;
      attachment = null;
      view("invoice-list");
    });
  }
  function clearFilters() {
    for (const control of document.querySelectorAll(".history-filters input, .history-filters select")) control.value = "";
    $("invoice-count").textContent = $("history-total").textContent = "";
  }
  $("clear-filters").onclick = () => { clearFilters(); renderList(); };
  document.querySelector(".history-filters").oninput = renderList;
  $("invoice-reload").onclick = $("invoice-tab").onclick = $("invoice-back").onclick = showList;
  $("invoice-more").onclick = () => run(() => load(true));
  $("diary-tab").onclick = () => {
    if (canLeave()) { reset(); say(""); }
  };
  function newInvoice(source) {
    const prior = source || rows[0];
    const issued = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" }).format(new Date());
    edit({
      id: crypto.randomUUID(), version: 0, status: "draft",
      issued, supplied: issued, due: dueDate(issued),
      business: prior?.business || "Wear Glasgow", contact: prior?.contact || "",
      includeVat: source?.includeVat === true, vatNumber: prior?.vatNumber || "",
      vatRate: prior?.includeVat ? prior.vatRate : 2000,
      payment: prior?.payment || "", notes: source?.notes || "",
      client: source?.client || "", email: source?.email || "", address: source?.address || "",
      items: source?.items || []
    });
    say("");
  }
  $("invoice-new").onclick = () => newInvoice();
  $("duplicate").onclick = () => { if (canLeave()) newInvoice(current); };
  $("past-client").onchange = event => {
    const row = rows.find(r => r.id === event.target.value);
    if (!row) return;
    for (const key of ["client","email","address"]) field(key).value = row[key];
    dirty = true;
  };
  function totals() {
    const units = input => Math.round(Number(input.value) * 100);
    let sum = 0;
    for (const line of items.children) {
      const [qty, price] = line.querySelectorAll("input[type=number]");
      const amount = Math.round(units(qty) * units(price) / 100);
      line.querySelector("output").textContent = money(amount);
      line.querySelector("button").disabled = items.children.length === 1;
      sum += amount;
    }
    const includeVat = $("include-vat").checked;
    $("vat-fields").hidden = $("vat-line").hidden = !includeVat;
    field("vatNumber").required = includeVat;
    field("vatNumber").disabled = field("vatRate").disabled = !includeVat;
    const rate = includeVat ? units(field("vatRate")) : 0;
    const vat = Math.round(sum * rate / 10000);
    $("inv-net").value = money(sum);
    $("inv-tax").value = money(vat);
    $("inv-total").textContent = money(sum + vat);
    $("item-add").disabled = items.children.length >= 40;
  }
  function add(item) {
    const line = $("item-template").content.firstElementChild.cloneNode(true);
    const [desc, quantity, price] = line.querySelectorAll("input");
    if (item) {
      desc.value = item.description;
      quantity.value = item.quantity / 100;
      price.value = (item.price / 100).toFixed(2);
    }
    desc.onchange = () => {
      if (!price.value && services.has(desc.value)) {
        price.value = (services.get(desc.value) / 100).toFixed(2);
        totals();
      }
    };
    line.querySelector("button").onclick = () => { line.remove(); dirty = true; totals(); };
    items.append(line);
    return desc;
  }
  $("item-add").onclick = () => { add().focus(); dirty = true; totals(); };
  form.oninput = () => { dirty = true; totals(); };
  function edit(row) {
    current = row;
    dirty = mailDirty = false;
    const locked = row.status !== "draft";
    $("invoice-title").textContent = row.number || "New invoice";
    $("invoice-status").textContent = statuses[row.status];
    $("invoice-fields").disabled = locked;
    $("invoice-save").hidden = $("draft-tip").hidden = $("item-add").hidden = locked;
    $("client-picker").hidden = locked || !rows.length;
    $("past-client").value = "";
    $("duplicate").hidden = !row.number;
    $("mark-sent").hidden = locked || !row.number;
    $("include-vat").checked = row.includeVat;
    attachment = null;
    for (const key of fields) field(key).value = key === "vatRate" ? (row.includeVat ? row.vatRate / 100 : 20) : row[key];
    items.replaceChildren();
    if (row.items.length) row.items.forEach(add);
    else add();
    totals();
    view("invoice-edit");
  }
  async function save() {
    if (current.version && !dirty) return;
    const invoice = Object.fromEntries(fields.map(key => [key, field(key).value]));
    invoice.includeVat = $("include-vat").checked;
    invoice.items = Array.from(items.children, line =>
      Object.fromEntries(Array.from(line.querySelectorAll("input"), input => [input.name, input.value])));
    const row = await api("save", { ...reference(), invoice });
    rows = [row, ...rows.filter(r => r.id !== row.id)].sort((a,b) => b.sequence - a.sequence);
    history();
    edit(row);
  }
  form.onsubmit = event => {
    event.preventDefault();
    const action = event.submitter?.id;
    run(async () => {
      await save();
      if (action === "invoice-pdf") {
        const { pdf } = await api("pdf", reference());
        downloadFile(invoiceFile(pdf, current.number));
      }
      if (action === "invoice-compose") showEmail(await api("compose", reference()), false);
    }, !action || action === "invoice-save" ? "Invoice saved." : "");
  };
  $("mark-sent").onclick = () => {
    if (dirty) return say("Save your changes before marking this invoice as sent.", true);
    if (confirm("Already sent " + current.number + " in your email app? This locks the invoice without sending anything."))
      run(async () => edit(await api("markSent", reference())), "Invoice marked as sent.");
  };
  const message = () => ({ subject: subject.value, text: text.value });
  const canShare = () => Boolean(attachment && navigator.share && navigator.canShare?.(pdfShare(attachment)));
  function showEmail(data, isTemplate) {
    templateMode = isTemplate;
    mailDirty = false;
    target = text;
    $("email-title").textContent = isTemplate ? "Email template" : "Email " + current.number;
    $("email-details").hidden = $("mail-options").hidden = $("copy-mail").hidden = isTemplate;
    $("email-help").hidden = !isTemplate;
    subject.value = data.subject;
    text.value = data.text;
    $("email-submit").hidden = !isTemplate;
    $("mail-step").textContent = "";
    $("mailto").disabled = true;
    $("mail-options").querySelector("details").open = false;
    if (!isTemplate) {
      attachment = invoiceFile(data.pdf, current.number);
      $("email-to").textContent = "To " + current.email;
      $("email-note").textContent = attachment.name + "  ·  " + Math.ceil(attachment.size / 1024) + " KB  ·  " + money(current.total);
      $("share-pdf").hidden = $("share-message").hidden = !canShare();
    }
    view("invoice-email");
  }
  $("template-open").onclick = () => run(async () => showEmail(await api("template"), true));
  $("email-back").onclick = () => {
    if (templateMode) return showList();
    if (mailDirty && !confirm("Leave the email editor? One-off edits will be cleared.")) return;
    say("");
    edit(current);
  };
  mail.oninput = () => { mailDirty = true; };
  for (const input of [subject, text]) input.onfocus = () => { target = input; };
  for (const name of placeholders) {
    const button = el("button", "{{" + name + "}}");
    button.type = "button";
    button.onclick = () => {
      if (name === "payment" && target === subject) return say("Payment instructions go in the message.", true);
      target.setRangeText(button.textContent, target.selectionStart, target.selectionEnd, "end");
      target.focus();
      mailDirty = true;
    };
    $("tokens").append(button);
  }
  $("attachment").onclick = () => {
    downloadFile(attachment);
    $("mailto").disabled = false;
    $("mail-step").textContent = "Once " + attachment.name + " has downloaded, open your email app. Attach the PDF manually before sending.";
  };
  function draft() {
    if (!mail.reportValidity()) return;
    run(async () => {
      const result = await api("draft", { ...reference(), message: message() });
      const bytes = Uint8Array.from(atob(result.draft), c => c.charCodeAt(0));
      downloadFile(new File([bytes], current.number + ".eml", { type: "message/rfc822" }));
      mailDirty = false;
    }, "Open the downloaded draft in your email app.");
  }
  $("download-draft").onclick = draft;
  $("mailto").onclick = () => {
    if (!mail.reportValidity()) return;
    const link = mailLink(current.email, subject.value, text.value);
    if (link.length > 2000) {
      $("mail-step").textContent = "This message may be too long for your mail app. Copy the subject and message above, then attach the downloaded PDF.";
    }
    location.href = link;
  };
  for (const [id, value] of [["to", () => current.email], ["subject", () => subject.value], ["body", () => text.value]]) {
    $("copy-" + id).onclick = async () => {
      try { await navigator.clipboard.writeText(value()); say("Copied."); }
      catch { say("Select the text to copy it manually.", true); }
    };
  }
  mail.onsubmit = event => {
    event.preventDefault();
    if (!templateMode) return;
    run(async () => {
      await api("saveTemplate", { template: message() });
      mailDirty = false;
      view("invoice-list");
    }, "Your email template is saved.");
  };
  async function share(withMessage) {
    if (withMessage && !mail.reportValidity()) return;
    if (!canShare()) return say("Download the PDF and attach it from Downloads.", true);
    try {
      const payload = pdfShare(attachment);
      if (withMessage) Object.assign(payload, { title: subject.value, text: text.value });
      await navigator.share(payload);
    } catch (err) {
      if (err.name !== "AbortError") say("Sharing is unavailable. Attach the downloaded PDF instead.", true);
    }
  }
  $("share-pdf").onclick = () => share(false);
  $("share-message").onclick = () => share(true);
  return { reset };
}
