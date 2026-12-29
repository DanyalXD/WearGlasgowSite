import { setupInvoices } from "./invoices.js?v=2";
const $ = id => document.getElementById(id);
const { apiKey, googleClientId } = window.WEAR_STUDIO;
const { dateLabel, calendar } = window.studioDates;
const edit = $("edit"), settings = $("settings");
let auth, sdk, state, items = [], cursor, session = 0;
const field = (form, name) => form.elements.namedItem(name);
function say(message, error = false) {
  $("feedback").textContent = message;
  $("feedback").dataset.error = error;
}
function clearDashboard() {
  session++;
  invoices.reset();
  $("preview").close();
  $("preview-calendar").replaceChildren();
  $("preview-date").textContent = "";
  $("dashboard").hidden = $("logout").hidden = true;
  $("login").hidden = false;
  $("inbox").replaceChildren();
  items = [];
  cursor = state = null;
  say("");
}
async function request(action, data = {}, endpoint = "studioAdmin") {
  const active = session;
  const token = await auth.currentUser.getIdToken();
  const res = await fetch(new URL(endpoint, window.WEAR_CONTACT.endpoint), {
    method: "POST", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(60000),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ ...data, action })
  });
  if (session !== active) throw new Error("Session changed.");
  if (res.status === 401 || res.status === 403) {
    await sdk.signOut(auth);
    throw new Error(res.status === 401 ? "Please sign in again." : "This account does not have studio access.");
  }
  const result = await res.json();
  if (!res.ok) throw new Error(result.message || "Please try again.");
  return result;
}
async function run(task, message = "") {
  const active = session;
  $("dashboard").inert = true;
  say("Working…");
  try {
    await task();
    if (active === session) say(message);
  } catch (error) {
    if (active === session || !auth?.currentUser)
      say(error instanceof TypeError || error instanceof SyntaxError || error.name === "TimeoutError"
        ? "Could not reach the studio. Refresh to check for changes." : error.message, true);
  } finally { $("dashboard").inert = false; }
}
function selectDay(key) {
  field(edit,"from").value = field(edit,"to").value = key;
  field(edit,"to").min = key;
  field(edit,"status").value = state.overrides[key] || "default";
  $("effective").textContent = state.reserved.includes(key) ? "Reserved by an approved enquiry. Cancel it to reopen this date."
    : "Effective status · " + (state.days[key] === "closed" ? "Unavailable" : state.days[key]) + ". Notice and calendar limits still apply.";
}
const draw = calendar($("diary-calendar"), selectDay, true);
$("preview-button").onclick = () => {
  const preview = calendar($("preview-calendar"), key => {
    $("preview-date").textContent = dateLabel(key) + (state.days[key] === "limited" ? " · Limited" : "");
  });
  $("preview-date").textContent = "Select a preferred date";
  preview(state.days);
  $("preview").showModal();
};
$("preview-close").onclick = () => $("preview").close();
function showVisibility(published) {
  state.published = published;
  $("publication").setAttribute("aria-checked", String(published));
  $("publication").textContent = published ? "On" : "Off";
  $("visibility-note").textContent = published ? "Visible on the website" : "Hidden from the website";
}
$("publication").onclick = async () => {
  const published = !state.published;
  await run(async () => {
    const saved = await request("visibility", { published });
    showVisibility(saved.published);
  }, published ? "Customers can now request dates." : "Calendar hidden. General enquiries are still open.");
  if (state) $("publication").focus({preventScroll:true});
};
field(edit,"from").oninput = e => {
  if (state.days[e.target.value]) { selectDay(e.target.value); draw(state.days, e.target.value); }
};
for (const [i, day] of ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].entries()) {
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  check.value = (i + 1) % 7;
  label.append(day, check);
  $("weekdays").append(label);
}
for (let i = 0; i <= 24; i++) {
  const text = String(i).padStart(2, "0") + ":00";
  if (i < 24) field(settings,"start").add(new Option(text, i));
  if (i > 0) field(settings,"end").add(new Option(text, i));
}
function render(result, resetSettings = false) {
  state = result;
  const keys = Object.keys(state.days);
  const selected = field(edit,"from").value;
  for (const name of ["from","to"]) {
    field(edit,name).min = keys[0];
    field(edit,name).max = keys.at(-1);
  }
  selectDay(state.days[selected] ? selected : keys.find(k => state.days[k] !== "closed") || keys[0]);
  draw(state.days, field(edit,"from").value);
  if (resetSettings) {
    for (const key of ["start","end","notice"]) field(settings,key).value = state.settings[key];
    $("weekdays").querySelectorAll("input").forEach(c => { c.checked = state.settings.weekdays.includes(+c.value); });
  }
  showVisibility(state.published);
  $("connection").textContent = state.connected ? "Connected" : "Optional";
  $("connection").classList.toggle("active", state.connected);
  $("sync").hidden = $("disconnect").hidden = !state.connected;
  $("connect").hidden = state.connected;
  $("connect").disabled = !googleClientId;
  $("sync-info").textContent = state.connected ?
    state.syncError || state.stale ? "Calendar needs attention. Sync now or disconnect and reconnect."
      : "Last checked " + new Date(state.syncedAt).toLocaleString("en-GB", { timeZone: "Europe/London" }) + " · Glasgow"
    : googleClientId ? "Only your studio settings control availability." : "Google Calendar setup is required to enable this option.";
}
edit.onsubmit = e => {
  e.preventDefault();
  run(async () => render(await request("setDays", Object.fromEntries(new FormData(edit)))), "Availability saved.");
};
settings.onsubmit = e => {
  e.preventDefault();
  const data = Object.fromEntries(["start","end","notice"].map(k => [k, +field(settings,k).value]));
  if (data.start >= data.end) return say("Closing time must be after opening time.", true);
  data.weekdays = Array.from($("weekdays").querySelectorAll("input:checked"), c => +c.value);
  run(async () => render(await request("settings", { settings: data }), true), "Studio settings saved.");
};
function node(tag, text, style = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = style;
  return el;
}
function row(item) {
  const { name, email, phone, message, decision, preferredDate, received, id } = item;
  const entry = node("details", "");
  const summary = node("summary", "");
  const headline = node("span", "", "row");
  headline.append(node("strong",name), node("span",decision[0].toUpperCase()+decision.slice(1),"tag"));
  const receivedOn = new Date(received).toLocaleDateString("en-GB", { timeZone: "Europe/London" });
  summary.append(headline, node("small", preferredDate ? "Requested · " + dateLabel(preferredDate) : "General enquiry · " + receivedOn));
  entry.append(summary, node("p",message), node("p",[email,phone].filter(Boolean).join(" · ")));
  if (preferredDate) entry.append(node("small", "Received " + receivedOn));
  const actions = node("div", "", "row actions");
  const reply = node("a","Reply ↗","plain");
  reply.href = "mailto:" + encodeURIComponent(email).replace("%40","@") + "?subject=Wear%20Glasgow%20enquiry";
  const choices = decision === "approved" ? [["completed","Complete"],["cancelled","Cancel booking"]]
    : decision !== "pending" ? [] : preferredDate ? [["approved","Approve"],["declined","Decline"]] : [["completed","Complete"]];
  for (const [next, label] of choices) {
    const button = node("button",label,"button");
    button.onclick = () => {
      if (!confirm(label + " for " + name + "? This changes the diary only. Email the client separately.")) return;
      run(async () => {
        render(await request("decide", { id, previous: decision, decision: next }));
        item.decision = next;
        displayInbox();
      }, "Enquiry updated. Use Reply to contact the client.");
    };
    actions.append(button);
  }
  actions.append(reply);
  entry.append(actions);
  return entry;
}
function displayInbox() {
  const filter = $("filter").value.toLowerCase();
  const visible = items.filter(i => !filter || i.decision === filter);
  $("inbox").replaceChildren(...visible.map(row));
  if (!visible.length) $("inbox").append(node("p",cursor ? "Load older enquiries to see more." : "No matching enquiries.", "note"));
  $("more").hidden = !cursor;
}
$("filter").onchange = displayInbox;
async function inbox(append = false) {
  const result = await request("inbox", { cursor: append ? cursor : null });
  items = append ? items.concat(result.enquiries) : result.enquiries;
  cursor = result.next;
  displayInbox();
}
$("more").onclick = () => run(() => inbox(true));
async function load() {
  const result = await request("load");
  await inbox();
  render(result, true);
  $("dashboard").hidden = false;
}
$("refresh").onclick = () => run(load, "Diary refreshed.");
function calendarAction(action, data = {}) {
  run(async () => {
    await request(action, data, "studioCalendar");
    render(await request("load"));
  }, action === "disconnect" ? "Disconnected. The saved calendar token was removed." : "Calendar synchronised.");
}
$("disconnect").onclick = () => {
  if (confirm("Disconnect the calendar for the entire studio and remove its busy dates?")) calendarAction("disconnect");
};
$("sync").onclick = () => calendarAction("sync");
function enableGoogle() {
  const script = document.createElement("script");
  script.src = "https://accounts.google.com/gsi/client";
  script.onload = () => {
    $("connect").onclick = () => {
      const active = session;
      window.google.accounts.oauth2.initCodeClient({
        client_id: googleClientId, scope: "https://www.googleapis.com/auth/calendar.freebusy",
        ux_mode: "popup", select_account: true, include_granted_scopes: false,
        callback: result => {
          if (active !== session) return;
          if (result.code) calendarAction("connect", { code: result.code });
          else say("Calendar permission was not granted.", true);
        },
        error_callback: () => say("Connection cancelled. Allow pop-ups and try again.", true)
      }).requestCode();
    };
  };
  script.onerror = () => say("Could not load Google Calendar sign-in. Refresh to retry.", true);
  document.head.append(script);
}
async function start() {
  if (!apiKey) return say("Firebase sign-in needs the Wear Glasgow web app configuration.", true);
  const { initializeApp } = await import("https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js");
  sdk = await import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js");
  auth = sdk.getAuth(initializeApp({ apiKey, projectId: "wearglasgow", authDomain: "wearglasgow.firebaseapp.com" }));
  await sdk.setPersistence(auth, sdk.browserSessionPersistence);
  if (googleClientId) enableGoogle();
  const login = $("login"), button = login.querySelector("button");
  const provider = new sdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  button.disabled = false;
  login.onsubmit = async e => {
    e.preventDefault();
    button.disabled = true;
    try {
      await sdk.signInWithPopup(auth, provider);
    } catch (error) {
      const messages = {
        "auth/popup-blocked": "Allow pop-ups for this site, then try again.",
        "auth/popup-closed-by-user": "Sign-in cancelled.",
        "auth/unauthorized-domain": "Open the studio diary at wearglasgow.co.uk to sign in.",
        "auth/account-exists-with-different-credential": "Your account needs to be linked to Google. Contact the studio administrator."
      };
      say(messages[error.code] || "Unable to sign in with Google. Please try again.", true);
    } finally { button.disabled = false; }
  };
  $("logout").onclick = () => sdk.signOut(auth);
  sdk.onAuthStateChanged(auth, user => {
    clearDashboard();
    if (!user) return;
    login.hidden = true;
    $("logout").hidden = false;
    run(load);
  });
}
const invoices = setupInvoices({ request, run, say });
start().catch(() => say("Firebase sign-in could not load. Refresh to retry.", true));
