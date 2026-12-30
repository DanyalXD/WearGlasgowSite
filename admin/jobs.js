import { setupMaterials } from "./job-materials.js?v=1";
import { confirmAction } from "./confirmation.js?v=1";

const $ = id => document.getElementById(id);
const stages = {
  enquiry: "Enquiry", quoted: "Quoted", booked: "Booked",
  progress: "In progress", ready: "Ready", invoice: "To invoice", completed: "Completed"
};
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" });
const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const date = value => short.format(new Date(value));
const currency = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const money = pence => currency.format(pence / 100);
const active = job => !["cancelled", "declined"].includes(job.decision);
const key = ({ id, version }) => ({ id, version });

export function setupJobs({ request, run, say, node, changed, invoice }) {
  const lanes = $("job-lanes"), search = $("job-search"), filter = $("job-filter");
  const editor = $("job-editor"), form = $("job-form"), actions = $("job-actions");
  const field = name => form.elements.namedItem(name);
  const api = (action, data) => request(action, data, "studioJobs");
  let rows = [], ticket = 0, selected, editing, dragged, dirty = false, list = false;
  const materials = setupMaterials({request, node, api, apply, money});
  function button(label, click, style = "plain") {
    const b = node("button", label, style);
    b.type = "button";
    b.onclick = click;
    return b;
  }
  for (const [value, label] of Object.entries(stages)) filter.add(new Option(label, value));
  function card(job) {
    const el = node("article", "", "job-card");
    const open = button("", () => edit(job), "job-open");
    const meta = node("span", "", "job-meta");
    meta.append(node("span", job.source));
    if (job.priority) meta.append(node("b", "Priority", "job-alert"));
    open.append(meta, node("strong", job.name), node("span", job.title || job.message, "job-description"));
    if (job.preferredDate && job.stage !== "completed") open.append(node("span",
      (job.decision === "approved" ? "Reserved " : "Requested ") + date(job.preferredDate)));
    if (job.fitting) open.append(node("span", "Fitting " + date(job.fitting)));
    if (job.deadline) {
      const late = job.stage !== "completed" && job.deadline < day.format(Date.now());
      open.append(node("span", (late ? "Overdue · " : "Due ") + date(job.deadline), late ? "job-alert" : ""));
    }
    const total = job.total + (job.extra || 0);
    if (total) open.append(node("span", money(total) +
      (job.deposit ? " · " + money(total - job.deposit) + " left" : ""), "job-price"));
    if (job.stage === "booked" && job.decision !== "approved") open.append(node("span", "No diary reservation", "job-alert"));
    if (job.invoiceNumber) open.append(node("span", "Invoice " + job.invoiceNumber));
    const details = [];
    if (job.materials?.length) details.push(job.materials.length + (job.materials.length===1?" material":" materials"));
    if (job.tasks.length) details.push(job.tasks.filter(t => t.done).length + "/" + job.tasks.length + " tasks");
    if (job.photos.length) details.push(job.photos.length + (job.photos.length === 1 ? " photo" : " photos"));
    if (details.length) open.append(node("span", details.join(" · ")));
    const controls = node("div", "", "job-controls");
    const select = node("select", "");
    select.setAttribute("aria-label", "Stage for " + job.name);
    for (const [value, label] of Object.entries(stages)) select.add(new Option(label, value));
    select.value = job.stage;
    select.onchange = () => {
      const stage = select.value;
      select.value = job.stage;
      move(job, stage);
    };
    controls.append(select, button("Actions", () => options(job)));
    const stock = button("Materials" + (job.extra ? " · +" + money(job.extra) : ""), () => materials.open(job), "job-stock");
    el.append(open, stock, controls);
    el.draggable = !list;
    el.ondragstart = event => {
      dragged = job;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", job.id);
    };
    el.ondragend = () => { dragged = null; };
    return el;
  }
  function scrollControls() {
    $("job-prev").disabled = lanes.scrollLeft < 2;
    $("job-next").disabled = lanes.scrollLeft + lanes.clientWidth >= lanes.scrollWidth - 2;
  }
  function scroll(direction) {
    const [first, second] = lanes.children;
    if (second) lanes.scrollBy({ left: direction * (second.offsetLeft - first.offsetLeft) });
  }
  $("job-prev").onclick = () => scroll(-1);
  $("job-next").onclick = () => scroll(1);
  lanes.onscroll = scrollControls;
  new ResizeObserver(scrollControls).observe(lanes);
  function render() {
    const query = search.value.trim().toLowerCase();
    const visible = rows.filter(j => active(j) && (!filter.value || j.stage === filter.value) &&
      [j.name, j.title, j.message, j.email, j.phone, j.handle, j.source].some(v => v?.toLowerCase().includes(query)));
    visible.sort((a, b) => b.priority - a.priority ||
      (a.deadline || "z").localeCompare(b.deadline || "z") || b.received - a.received);
    lanes.replaceChildren();
    lanes.classList.toggle("is-list", list || !!filter.value);
    $("job-board").setAttribute("aria-pressed", !list);
    $("job-list").setAttribute("aria-pressed", list);
    $("job-scroll").hidden = list || !!filter.value || (!!query && !visible.length);
    $("job-stats").textContent = visible.length + (visible.length === 1 ? " job" : " jobs") +
      (list || filter.value ? " · Select a client to edit" : " · Change stage on a card");
    requestAnimationFrame(scrollControls);
    if (!visible.length && (query || filter.value)) {
      lanes.append(node("p", "No matching jobs.", "note"));
      return;
    }
    for (const [stage, label] of Object.entries(stages)) {
      const jobs = visible.filter(j => j.stage === stage);
      if ((filter.value && filter.value !== stage) || (list && !jobs.length)) continue;
      const lane = node("section", "", "job-lane");
      lane.dataset.stage = stage;
      const heading = node("h3", stage === "enquiry" ? "Enquiries" : label);
      heading.append(node("span", jobs.length));
      lane.append(heading);
      if (stage === "invoice") lane.append(node("p","Creates a draft for review. Nothing is sent.","job-auto"));
      lane.append(...jobs.map(card));
      if (!jobs.length) lane.append(stage === "enquiry"
        ? button("+ New enquiry", () => edit(), "job-empty") : node("p", "No jobs", "job-empty"));
      lane.ondragover = e => {
        if (!dragged) return;
        e.preventDefault();
        lane.classList.add("job-drop");
      };
      lane.ondragleave = e => { if (!lane.contains(e.relatedTarget)) lane.classList.remove("job-drop"); };
      lane.ondrop = e => {
        e.preventDefault();
        lane.classList.remove("job-drop");
        if (dragged) move(dragged, stage);
        dragged = null;
      };
      lanes.append(lane);
    }
    if (!visible.length && list) lanes.append(node("p", "Add your first enquiry to get started."));
    if (query && !list) lanes.querySelector(".job-lane:has(.job-card)")?.scrollIntoView({block:"nearest", inline:"start"});
  }
  search.oninput = filter.onchange = render;
  $("job-board").onclick = () => { list = false; filter.value = ""; render(); };
  $("job-list").onclick = () => { list = true; render(); };
  async function load() {
    const turn = ++ticket, jobs = new Map();
    let cursor = null;
    do {
      const page = await request("inbox", { cursor });
      if (turn !== ticket) return;
      for (const job of page.enquiries) jobs.set(job.id, job);
      cursor = page.next;
    } while (cursor);
    rows = [...jobs.values()];
    render();
    if (selected) {
      const job = jobs.get(selected);
      selected = null;
      if (job && active(job)) edit(job);
      else say("This enquiry has been closed.", true);
    }
  }
  $("jobs-refresh").onclick = () => run(load, "Jobs refreshed.");
  function apply(job, created = false) {
    ticket++;
    rows = [job, ...rows.filter(j => j.id !== job.id)];
    changed(job);
    if ($("jobs").hidden) return;
    if (created) search.value = "";
    if (filter.value && filter.value !== job.stage) filter.value = "";
    render();
    lanes.querySelector('[data-stage="' + job.stage + '"]')?.scrollIntoView({block:"nearest", inline:"nearest"});
  }
  function move(job, stage) {
    if (stage === job.stage) return;
    run(async () => {
      const saved = await api("move", { ...key(job), stage });
      apply(saved);
      if (["quoted","booked","ready","invoice","completed"].includes(stage)) options(saved);
    }, "Moved to " + stages[stage] + ".");
  }

  function close(dialog) {
    dialog.close();
    dialog.querySelector(".job-error").textContent = "";
    if (dialog === actions) return $("job-options").replaceChildren();
    form.reset();
    editing = null;
    dirty = false;
    $("job-photos").replaceChildren();
    $("job-tasks").replaceChildren();
  }
  async function work(dialog, task) {
    if (dialog.inert || !dialog.open) return;
    dialog.inert = true;
    const status = dialog.querySelector(".job-error");
    status.textContent = "Working…";
    try {
      await task();
      status.textContent = "";
    } catch (error) {
      if (dialog.open) status.textContent = error.message;
    } finally { dialog.inert = false; }
  }
  function addTask(task = {label:"", done:false}) {
    const row = node("div", "", "job-task");
    const done = node("input", ""), label = node("input", "");
    done.type = "checkbox";
    done.checked = task.done;
    done.setAttribute("aria-label", "Task complete");
    label.value = task.label;
    label.placeholder = "Task";
    label.maxLength = 140;
    label.required = true;
    label.setAttribute("aria-label", "Task description");
    row.append(done, label, button("Remove", () => {
      row.remove();
      dirty = true;
      $("job-add-task").disabled = false;
    }));
    $("job-tasks").append(row);
    $("job-add-task").disabled = $("job-tasks").childElementCount >= 30;
    return label;
  }
  $("job-add-task").onclick = () => { dirty = true; addTask().focus(); };
  form.oninput = () => { dirty = true; };
  editor.oncancel = e => { e.preventDefault(); $("job-cancel").click(); };
  $("job-cancel").onclick = async () => {
    if (!dirty || await confirmAction({ title: "Discard changes?", message: "Your edits haven’t been saved.",
      action: "Discard", cancel: "Keep editing", danger: true })) close(editor);
  };
  for (const b of document.querySelectorAll("[data-new-enquiry]")) b.onclick = () => edit();
  let creating;
  function edit(job) {
    creating = !job;
    editing = job || { id:crypto.randomUUID(), version:0, stage:"enquiry", source:"Phone" };
    $("job-heading").textContent = job ? "Edit job" : "New enquiry";
    $("job-submit").textContent = job ? "Save changes" : "Add enquiry";
    $("job-hint").textContent = job ? stages[job.stage] + " · " + job.source :
      "Only a name and description are required. No email will be sent.";
    for (const name of ["name","source","email","phone","handle","message","title","preferredDate","deadline","fitting","notes"])
      field(name).value = editing[name] || "";
    field("source").disabled = !!job;
    field("priority").checked = !!job?.priority;
    field("preferredDate").disabled = ["approved","completed"].includes(job?.decision);
    $("job-date-note").textContent = job?.decision === "approved" ? "Reserved in the diary." :
      "Saving a date here doesn’t reserve it. Use Actions on the job card to reserve a date.";
    for (const name of ["total","deposit"]) field(name).value = job?.[name] ? (job[name]/100).toFixed(2) : "";
    $("job-extra").open = !!job;
    $("job-add-task").disabled = false;
    job?.tasks.forEach(addTask);
    field("photo").disabled = job?.photos.length >= 10;
    job?.photos.forEach((photo, i) => {
      const show = button("View photo " + (i+1), () => work(editor, async () => {
        const {data} = await api("photo", { ...key(job), photo });
        const image = node("img", "");
        image.alt = "Job photo " + (i+1);
        image.src = "data:image/jpeg;base64," + data;
        show.replaceWith(image);
      }));
      $("job-photos").append(show);
    });
    editor.showModal();
    editor.scrollTop = 0;
  }
  form.onsubmit = e => {
    e.preventDefault();
    work(editor, async () => {
      const data = { ...key(editing), stage: editing.stage, priority: field("priority").checked };
      for (const name of ["name","source","email","phone","handle","message","title","preferredDate","deadline","fitting","notes"])
        data[name] = field(name).value.trim();
      for (const name of ["total","deposit"]) data[name] = Math.round(Number(field(name).value)*100);
      if (data.deposit > data.total) throw new Error("Deposit must be within the quoted amount.");
      data.tasks = Array.from($("job-tasks").children, row => ({
        label: row.children[1].value.trim(), done: row.children[0].checked
      }));
      const file = field("photo").files[0];
      if (file) {
        if (file.size > 6 * 1024 * 1024) throw new Error("Choose a photo up to 6 MB.");
        data.file = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = () => reject(new Error("Choose another photo."));
          reader.readAsDataURL(file);
        });
      }
      if (!editor.open) return;
      const create = creating;
      const saved = await api(create ? "create" : "save", data);
      close(editor);
      apply(saved, create);
      say(create ? "Enquiry added to Jobs and Enquiries." : "Job saved.");
    });
  };

  $("job-close").onclick = () => close(actions);
  actions.oncancel = e => { e.preventDefault(); if (!actions.inert) close(actions); };
  function options(job) {
    const box = $("job-options");
    box.replaceChildren(node("strong", job.name), node("p", stages[job.stage] + " · " + job.source, "note"));
    const editJob = () => { close(actions); edit(job); };
    const option = (label, task) => box.append(button(label, () => work(actions, task), "button"));
    if (job.stage === "quoted" && !(job.title && (job.total || job.extra)))
      box.append(node("p", "Add a title and price to download a quote.", "note"));
    if (job.stage === "ready") {
      const phone = job.phone.replace(/[^0-9+]/g, "");
      const body = encodeURIComponent("Hi " + job.name + ", your order is ready for collection. Please get in touch to arrange a time. Thanks, Wear Glasgow");
      if (job.email || phone) {
        const link = node("a", job.email ? "Draft collection email ↗" : "Draft collection text ↗", "button primary");
        link.href = job.email ? "mailto:" + encodeURIComponent(job.email).replace("%40","@") +
          "?subject=Ready%20for%20collection&body=" + body : "sms:" + phone + "?body=" + body;
        box.append(link);
      } else box.append(node("p", job.handle || "Add an email or mobile number to draft a collection message.", "note"));
    }
    if (job.invoiceNumber || ["invoice","completed"].includes(job.stage)) {
      box.append(node("p", job.invoiceNumber ? "Linked invoice " + job.invoiceNumber + ". Review it before sending." :
        "Review the invoice before saving or sending. A saved invoice will reopen.", "note"));
      option("Open invoice", async () => {
        const link = await api("invoice", key(job));
        await invoice(job, link);
      });
    }
    if (job.decision === "approved") box.append(node("p", "Reserved for " + date(job.preferredDate)));
    if (job.decision === "pending") {
      const label = node("label", "Diary date"), input = node("input", "");
      input.type = "date";
      input.value = job.preferredDate;
      input.required = true;
      label.append(input);
      box.append(label, node("p", "No date reserved. Reserving closes that day in the diary. Contact the client separately.", "note"));
      option("Reserve date", async () => {
        if (!input.reportValidity()) return;
        const saved = await api("reserve", { ...key(job), date: input.value });
        close(actions);
        apply(saved);
        say("Reserved " + date(saved.preferredDate) + " in the studio diary.");
      });
    }
    if (job.title && (job.total || job.extra)) option("Download quote", async () => {
      const {data} = await api("quote", key(job));
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes], {type:"application/pdf"}));
      a.download = "Wear-Glasgow-quote.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    });
    box.append(button("Materials", () => { close(actions); materials.open(job); }, "button"));
    box.append(button("Edit job", editJob, "button"));
    actions.showModal();
  }
  function leave() {
    ticket++;
    dragged = null;
    materials.close();
    close(editor);
    close(actions);
  }
  function reset() {
    leave();
    selected = null;
    rows = [];
    search.value = filter.value = $("job-stats").textContent = "";
    lanes.replaceChildren();
  }
  window.addEventListener("beforeunload", e => {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });
  return { load, leave, reset, materials:materials.open, open(id) {
    selected = id;
    search.value = filter.value = "";
    location.hash = "jobs";
  }};
}
