import { invoiceMailto, shareInvoice } from "./invoice-mail.js?v=1";
import { today } from "./overview.js?v=1";
import { confirmAction } from "./confirmation.js?v=1";

const $ = id => document.getElementById(id);
const invoiceDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const currency = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const money = value => currency.format(value / 100);
const fields = ["business", "contact", "payment", "client", "address", "email", "issued", "supplied", "due", "notes", "vatRate", "vatNumber"];
const statuses = { draft: "Draft", sent: "Sent", unpaid: "Unpaid", paid: "Paid", partial: "Part paid", overdue: "Overdue" };
function paymentStatus(row, day = today()) {
  if (row.status === "draft") return "draft";
  if (row.paid === row.total) return "paid";
  if (row.due < day) return "overdue";
  return row.paid ? "partial" : "sent";
}
const placeholders = ["client", "number", "total", "due", "issued", "supplied", "email", "business", "subtotal", "vat", "payment", "paid", "balance"];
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
function file(base64, name, type) {
  return new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], name, {type});
}
function downloadFile(blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = blob.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function setupInvoices({ request, run, say, overview }) {
  const api = (action, data = {}) => request(action, data, "studioInvoices");
  const form = $("invoice-form"), mail = $("email-form"), items = $("invoice-items");
  const field = key => form.elements.namedItem(key);
  const { subject, text } = mail.elements;
  let rows = [], current, beforeSequence, dirty = false, mailDirty = false, templateMode = false;
  let target = text, attachment = null, loadedAt = 0, shareOnly = false;
  const services = new Map();
  const options = $("invoice-options");
  const reference = (row = current) => ({ id: row.id, version: row.version });
  async function canLeave() {
    if (!dirty && !mailDirty) return true;
    const documentName = dirty ? "invoice" : templateMode ? "email template" : "email";
    return confirmAction({
      title: "Discard changes?",
      message: "You’ll lose the unsaved changes to this " + documentName + ".",
      action: "Discard changes", cancel: "Keep editing", danger: true
    });
  }
  window.addEventListener("beforeunload", event => {
    if (dirty || mailDirty) { event.preventDefault(); event.returnValue = true; }
  });
  function view(name) {
    for (const id of ["invoice-list", "invoice-edit", "invoice-email"]) $(id).hidden = id !== name;
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function reset() {
    options.close();
    dirty = mailDirty = false;
    current = attachment = null;
    rows = [];
    beforeSequence = undefined;
    services.clear();
    form.reset();
    mail.reset();
    clearFilters();
    for (const id of ["invoice-rows", "invoice-items", "services", "email-to", "attachment", "invoice-title",
      "invoice-status","invoice-credited","invoice-balance","inv-total","inv-tax","inv-net","email-title"]) $(id).replaceChildren();
    $("past-client").length = 1;
    loadedAt = 0;
    view("invoice-list");
  }
  function history() {
    const clients = new Set();
    services.clear();
    $("past-client").length = 1;
    $("services").replaceChildren();
    for (const row of rows) {
      if (row.needsReview) continue;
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
    const criteria = [
      statuses[statusFilter],
      from && "From " + invoiceDate.format(new Date(from)),
      to && "To " + invoiceDate.format(new Date(to))
    ].filter(Boolean);
    $("filter-toggle").classList.toggle("has-filters", criteria.length > 0);
    $("history-active").hidden = !criteria.length && !query;
    $("history-criteria").textContent = criteria.join(" · ") || "Search results";
    let total = 0;
    const day = today();
    for (const row of rows) {
      const state = paymentStatus(row, day);
      if (statusFilter === "sent" && row.status !== "sent") continue;
      if (statusFilter === "unpaid" && (row.status !== "sent" || row.paid)) continue;
      if (statusFilter === "partial" && !(row.paid > 0 && row.paid < row.total)) continue;
      if (["paid","overdue","draft"].includes(statusFilter) && state !== statusFilter) continue;
      if ((from && row.issued < from) || (to && row.issued > to)) continue;
      if (![row.number,row.client,row.email].some(v => v.toLowerCase().includes(query))) continue;
      total += row.total;
      const button = el("button", "", "inv-record");
      const who = el("span", "");
      who.append(el("strong", row.client), el("small", row.email));
      const status = el("span", row.needsReview ? "Review" : statuses[state], "tag " + state + (row.status === "sent" ? " active" : ""));
      const due = invoiceDate.format(new Date(row.due));
      const number = el("span", row.number);
      number.append(el("small", invoiceDate.format(new Date(row.issued))));
      const amount = el("strong", money(row.total));
      if (row.paid && row.paid < row.total) amount.append(el("small", money(row.total - row.paid) + " left"));
      button.append(number, who, el("span", "Due " + due), status, amount);
      button.onclick = () => { say(""); edit(row); };
      const actions = el("button", "•••", "inv-options");
      actions.id = "options-" + row.id;
      actions.setAttribute("aria-label", "Options for " + row.number);
      actions.setAttribute("aria-haspopup", "dialog");
      actions.onclick = () => openOptions(row);
      const record = el("div", "", "inv-row");
      record.append(button, actions);
      root.append(record);
    }
    const count = root.children.length;
    $("invoice-count").textContent = count + (count === 1 ? " invoice" : " invoices") +
      ($("invoice-more").hidden ? "" : " · More available below");
    $("history-total").textContent = "Total " + money(total);
    if (!root.children.length) root.append(el("p", rows.length ? "No matches in the loaded invoices." :
      "Create your first invoice to start saving clients and services.", "note"));
  }
  $("options-close").onclick = () => options.close();
  options.onclick = event => { if (event.target === options) options.close(); };
  window.addEventListener("hashchange", () => options.close());
  options.onclose = () => {
    $("options-number").textContent = $("options-client").textContent = "";
    options.onsubmit = null;
  };
  function openOptions(row) {
    $("options-number").textContent = row.number;
    $("options-client").textContent = [row.client, money(row.total), statuses[paymentStatus(row)]].join(" · ");
    $("options-pay").hidden = row.status !== "sent";
    $("options-pay").querySelector("span").textContent = row.paid === row.total ? "View payments" : "Record payment";
    $("options-sent").hidden = row.status !== "draft" || !!row.needsReview;
    options.querySelector('[value="pdf"]').hidden = !!row.needsReview;
    options.onsubmit = event => {
      event.preventDefault();
      options.close();
      switch (event.submitter.value) {
        case "payments": overview.openPayments(row); break;
        case "sent": markSent(row, true); break;
        case "open": say(""); edit(row); break;
        case "pdf": run(() => downloadPdf(row)); break;
        case "duplicate": newInvoice(row); break;
      }
    };
    options.showModal();
  }
  async function load(append = false) {
    const result = await api("list", append ? { before: beforeSequence } : {});
    populate(result, append);
  }
  function populate(result, append = false) {
    if (!append) loadedAt = Date.now();
    // A job can open an older invoice outside the pages loaded so far.
    beforeSequence = result.rows.at(-1)?.sequence;
    if (append) {
      const pageIds = new Set(result.rows.map(row => row.id));
      rows = rows.filter(row => !pageIds.has(row.id)).concat(result.rows).sort((a,b) => b.sequence - a.sequence);
    } else rows = result.rows;
    $("invoice-more").hidden = !result.more;
    history();
    renderList();
  }
  async function showList() {
    if (!await canLeave()) return;
    dirty = mailDirty = false;
    attachment = null;
    say("");
    view("invoice-list");
    if (!loadedAt) return run(() => load());
    renderList();
  }
  function clearFilters() {
    for (const control of document.querySelectorAll(".history-filters input, .history-filters select")) control.value = "";
    $("invoice-count").textContent = $("history-total").textContent = $("history-criteria").textContent = "";
    $("history-active").hidden = true;
    $("filter-toggle").classList.remove("has-filters");
    showFilters(false);
  }
  function showFilters(open) {
    $("history-options").hidden = !open;
    $("filter-toggle").setAttribute("aria-expanded", String(open));
  }
  $("filter-toggle").onclick = () => showFilters($("history-options").hidden);
  $("clear-filters").onclick = () => {
    clearFilters();
    renderList();
    $("filter-toggle").focus({ preventScroll: true });
  };
  document.querySelector(".history-filters").oninput = renderList;
  $("invoice-reload").onclick = () => run(() => load(), "Invoices refreshed.");
  $("invoice-back").onclick = showList;
  $("invoice-tab").addEventListener("click", event => {
    if (!event.currentTarget.hasAttribute("aria-current") || $("dashboard").hidden) return;
    event.preventDefault();
    if ($("invoice-list").hidden) showList();
  });
  $("invoice-more").onclick = () => run(() => load(true));
  function newInvoice(source) {
    const prior = source || rows[0];
    const issued = today();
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
  $("duplicate").onclick = async () => { if (await canLeave()) newInvoice(current); };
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
  function showBalance(row) {
    const status = paymentStatus(row);
    $("invoice-status").textContent = statuses[status];
    $("invoice-status").className = "tag " + status;
    $("invoice-settlement").hidden = row.status !== "sent";
    if (row.status !== "sent") return;
    $("invoice-balance").textContent = money(row.total - (row.paid || 0)) + " outstanding";
    $("invoice-credited").textContent = money(row.paid || 0) + " received of " + money(row.total);
    $("edit-pay").textContent = row.paid === row.total ? "View payments" : "Record payment";
  }
  $("edit-pay").onclick = () => overview.openPayments(current);
  function paymentUpdated(updated) {
    rows = rows.map(r => r.id === updated.id ? updated : r);
    if (!$("invoice-list").hidden) renderList();
    if (current?.id === updated.id && !$("invoice-edit").hidden) {
      current = updated;
      showBalance(updated);
    }
  }
  function edit(row) {
    current = row;
    dirty = mailDirty = false;
    const locked = row.status !== "draft";
    $("invoice-title").textContent = row.number || "New invoice";
    showBalance(row);
    $("invoice-fields").disabled = locked;
    $("invoice-save").hidden = $("draft-tip").hidden = $("item-add").hidden = locked;
    $("client-picker").hidden = locked || !rows.length;
    $("past-client").value = "";
    $("duplicate").hidden = !row.number;
    $("job-review").hidden = !row.needsReview;
    $("mark-sent").hidden = locked || !row.number || !!row.needsReview;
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
    if (current.version && !dirty && !current.needsReview) return;
    const invoice = Object.fromEntries(fields.map(key => [key, field(key).value]));
    invoice.includeVat = $("include-vat").checked;
    invoice.items = Array.from(items.children, line =>
      Object.fromEntries(Array.from(line.querySelectorAll("input"), input => [input.name, input.value])));
    const row = await api("save", { ...reference(), invoice });
    rows = [row, ...rows.filter(r => r.id !== row.id)].sort((a,b) => b.sequence - a.sequence);
    history();
    edit(row);
  }
  async function downloadPdf(row) {
    const { pdf } = await api("pdf", reference(row));
    downloadFile(file(pdf, row.number + ".pdf", "application/pdf"));
  }
  form.onsubmit = event => {
    event.preventDefault();
    const action = event.submitter?.id;
    run(async () => {
      await save();
      if (action === "invoice-pdf") await downloadPdf(current);
      if (action === "invoice-compose") showEmail(await api("compose", reference()), false);
    }, !action || action === "invoice-save" ? "Invoice saved." : "");
  };
  async function markSent(row, fromHistory = false) {
    if (dirty) return say("Save your changes before marking this invoice as sent.", true);
    if (row.status !== "draft" || !await confirmAction({
      title: "Mark invoice as sent?",
      summary: { label: row.number, detail: row.client, value: money(row.total) },
      message: "Only confirm if you’ve already sent this invoice. This locks it against edits. No email will be sent.",
      action: "Mark as sent"
    })) return;
    await run(async () => {
      const updated = await api("markSent", reference(row));
      overview.invalidate();
      rows = rows.map(r => r.id === updated.id ? updated : r);
      if (fromHistory) renderList();
      else edit(updated);
    }, row.number + " marked as sent.");
    if (fromHistory) ($("options-" + row.id) || $("filter-toggle")).focus({ preventScroll: true });
  }
  $("mark-sent").onclick = () => markSent(current);
  const message = () => ({ subject: subject.value, text: text.value });
  const canShare = () => Boolean(attachment && navigator.share && navigator.canShare?.({files: [attachment]}));
  function setDeliveryAction(share) {
    shareOnly = false;
    $("email-note").dataset.error = "false";
    $("email-note").textContent = share ?
      "Choose Gmail or your mail app, then paste the copied address into To. Check the message and PDF before sending." :
      "Open the draft in a compatible mail app such as Outlook or Thunderbird. It includes the recipient, message and PDF.";
    $("download-draft").hidden = !share;
    $("email-submit").textContent = share ? "Copy address & share PDF" : "Download email draft (.eml)";
  }
  function showEmail(data, isTemplate) {
    templateMode = isTemplate;
    mailDirty = false;
    target = text;
    $("email-title").textContent = isTemplate ? "Email template" : "Email " + current.number;
    $("email-details").hidden = $("mail-options").hidden = $("copy-mail").hidden = isTemplate;
    $("email-help").hidden = !isTemplate;
    $("email-note").hidden = isTemplate;
    $("email-submit").disabled = false;
    subject.value = data.subject;
    text.value = data.text;
    $("email-submit").textContent = "Save template";
    if (!isTemplate) {
      attachment = file(data.pdf, current.number + ".pdf", "application/pdf");
      $("email-to").textContent = "To " + current.email;
      $("attachment").textContent = "↓ Download " + attachment.name + "  ·  " + money(current.total);
      setDeliveryAction(canShare());
    }
    view("invoice-email");
  }
  $("template-open").onclick = () => run(async () => showEmail(await api("template"), true));
  $("email-back").onclick = async () => {
    if (templateMode) return showList();
    if (!await canLeave()) return;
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
  $("attachment").onclick = () => downloadFile(attachment);
  function draft() {
    if (!mail.reportValidity()) return;
    run(async () => {
      const result = await api("draft", { ...reference(), message: message() });
      downloadFile(file(result.draft, current.number + ".eml", "message/rfc822"));
      mailDirty = false;
    }, "Open the downloaded draft in your email app.");
  }
  $("download-draft").onclick = draft;
  $("mailto").onclick = () => {
    if (!mail.reportValidity()) return;
    location.href = invoiceMailto(current.email, subject.value, text.value);
  };
  for (const [id, value] of [["to", () => current.email], ["subject", () => subject.value], ["body", () => text.value]]) {
    $("copy-" + id).onclick = async () => {
      try { await navigator.clipboard.writeText(value()); say("Copied."); }
      catch { say("Select the text to copy it manually.", true); }
    };
  }
  mail.onsubmit = async event => {
    event.preventDefault();
    if (templateMode) return run(async () => {
      await api("saveTemplate", { template: message() });
      mailDirty = false;
      view("invoice-list");
    }, "Your email template is saved.");
    if (!canShare()) return draft();
    const submit = $("email-submit"), note = $("email-note");
    if (submit.disabled) return;
    const pdf = attachment;
    const isCurrent = () => pdf === attachment && !$("billing").hidden && !$("invoice-email").hidden && !templateMode;
    submit.disabled = true;
    try {
      const outcome = await shareInvoice(navigator, { email: current.email, ...message(), attachment: pdf },
        !shareOnly, isCurrent);
      if (!isCurrent()) return;
      if (outcome === "shared") mailDirty = false;
      if (shareOnly) setDeliveryAction(true);
      if (outcome === "copy-failed" || outcome === "tap-again") {
        shareOnly = true;
        submit.textContent = "Share PDF";
        note.dataset.error = String(outcome === "copy-failed");
        note.textContent = outcome === "copy-failed"
          ? "Couldn’t copy the address. Enter it manually in your mail app or use Open pre-filled email above."
          : "Address copied. Tap Share PDF, then paste the address into To.";
      }
    } catch {
      if (!isCurrent()) return;
      note.dataset.error = "true";
      note.textContent = "Sharing is unavailable. Use Open pre-filled email above or download the email draft below.";
    } finally {
      if (pdf === attachment) submit.disabled = false;
    }
  };
  // Switching panels keeps a draft intact. Reload only when the list is visible.
  function ready() {
    return $("invoice-list").hidden || (loadedAt > 0 && Date.now() - loadedAt < 45000);
  }
  const composing = id => !$("invoice-email").hidden && !templateMode && current?.id === id;
  function fromJob(job, link) {
    if (link.invoice) {
      rows = [link.invoice, ...rows.filter(r=>r.id!==link.invoice.id)].sort((a,b)=>b.sequence-a.sequence);
      history();
      return edit(link.invoice);
    }
    newInvoice();
    edit({
      ...current, id: link.invoiceId, client: job.name, email: job.email,
      items: link.draft.items, notes: link.draft.notes
    });
    dirty = true;
    say("Review the balance and client details before saving.");
  }
  function invalidate(number) {
    loadedAt = 0;
    if (current?.needsReview && current.number === number && !dirty && !mailDirty && !$("invoice-edit").hidden) {
      $("invoice-edit").hidden = true;
      $("invoice-list").hidden = false;
    }
  }
  return { reset, invalidate, fromJob, canLeave, populate, ready, paymentUpdated, composing };
}
