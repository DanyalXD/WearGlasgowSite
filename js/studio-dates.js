"use strict";
(() => {
  const labels = { available: "Available", limited: "Limited", closed: "Unavailable" };
  const dateLabel = (key, opts = { weekday: "short", day: "numeric", month: "long", year: "numeric" }) =>
    new Date(key).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
  function calendar(root, pick, editing = false) {
    root.innerHTML = `
      <div class="date-bar">
        <button type="button" aria-label="Previous month">←</button>
        <strong aria-live="polite"></strong>
        <button type="button" aria-label="Next month">→</button>
      </div>
      <div class="week" aria-hidden="true"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span></div>
      <div class="month"></div>
      <div class="date-key"><span>Available</span><span>Limited</span><span>Unavailable</span></div>`;
    const [back, next] = root.querySelectorAll(".date-bar button");
    const grid = root.querySelector(".month");
    let days, selected, page;
    function draw() {
      const keys = Object.keys(days).sort();
      const months = [...new Set(keys.map(k => k.slice(0, 7)))];
      if (!months.includes(page)) page = months[0];
      const index = months.indexOf(page);
      back.disabled = index === 0;
      next.disabled = index === months.length - 1;
      const first = page + "-01";
      root.querySelector("strong").textContent = dateLabel(first, { month: "long", year: "numeric" });
      const count = new Date(Date.UTC(+page.slice(0, 4), +page.slice(5), 0)).getUTCDate();
      grid.replaceChildren();
      for (let n = 1; n <= count; n++) {
        const key = page + "-" + String(n).padStart(2, "0");
        const day = document.createElement("button");
        day.type = "button";
        if (n === 1) day.style.gridColumnStart = (new Date(first).getUTCDay()+6)%7+1;
        day.textContent = n;
        day.dataset.day = key;
        day.dataset.state = days[key] || "closed";
        day.disabled = !days[key] || (!editing && days[key] === "closed");
        day.setAttribute("aria-pressed", String(selected === key));
        day.setAttribute("aria-label", dateLabel(key) + ", " + labels[day.dataset.state]);
        day.onclick = () => {
          grid.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
          selected = key;
          day.setAttribute("aria-pressed", "true");
          pick(key);
        };
        grid.append(day);
      }
      back.onclick = () => { page = months[index-1]; draw(); };
      next.onclick = () => { page = months[index+1]; draw(); };
    }
    return (values, selection = "") => {
      days = values;
      selected = selection;
      if (selection) page = selection.slice(0, 7);
      draw();
    };
  }
  window.studioDates = { calendar, dateLabel };
  const picker = document.getElementById("preferred-date");
  if (!picker || !window.WEAR_CONTACT?.enabled) return;
  const value = picker.querySelector("input");
  const summary = picker.querySelector("summary");
  const clear = picker.querySelector(".date-clear");
  const details = picker.querySelector("details");
  let days;
  function select(key) {
    value.value = key;
    summary.textContent = key ? dateLabel(key) + (days[key] === "limited" ? " · Limited" : "") : "Check studio availability";
    clear.hidden = !key;
    details.open = false;
  }
  const update = calendar(picker.querySelector(".calendar"), key => {
    select(key);
    summary.focus();
    value.dispatchEvent(new Event("input", { bubbles: true }));
  });
  function reset() { select(""); if (days) update(days); }
  clear.onclick = () => { reset(); summary.focus(); };
  picker.closest("form").addEventListener("reset", reset);
  let version = 0;
  async function load() {
    const request = ++version;
    try {
      const response = await fetch(new URL("studioAvailability", window.WEAR_CONTACT.endpoint), { credentials: "omit", cache: "no-store" });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (request !== version) return;
      if (!Object.keys(result.days).length) throw new Error();
      days = result.days;
      if (value.value && (!days[value.value] || days[value.value] === "closed")) select("");
      update(days, value.value);
      picker.hidden = false;
    } catch {
      if (request !== version) return;
      days = null;
      select("");
      picker.querySelector(".month").replaceChildren();
      picker.hidden = true;
    }
  }
  picker.addEventListener("stale", () => { reset(); load(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !picker.closest("fieldset").disabled) load();
  });
  load();
})();
