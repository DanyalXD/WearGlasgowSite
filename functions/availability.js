"use strict";

const zone = "Europe/London";
const londonDay = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" });
const hour = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" });
const dayMs = 86400000;
const statuses = ["available", "limited", "closed"];
const defaults = { weekdays: [1, 2, 3, 4, 5], start: 9, end: 17, notice: 1 };
function validDate(key) {
  return typeof key === "string" && /^\d{4}-\d\d-\d\d$/.test(key) &&
    Number.isFinite(Date.parse(key)) && new Date(key).toISOString().slice(0, 10) === key;
}
function validSettings(s) {
  const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  return s && Array.isArray(s.weekdays) && s.weekdays.length <= 7 &&
    s.weekdays.every(n => inRange(n, 0, 6)) && inRange(s.start, 0, 23) &&
    inRange(s.end, s.start + 1, 24) && inRange(s.notice, 0, 90);
}
function dates(now = Date.now()) {
  const first = Date.parse(londonDay.format(now));
  return Array.from({ length: 180 }, (_, i) => new Date(first + i * dayMs).toISOString().slice(0, 10));
}
// Resolve local working hours on both sides of UK clock changes.
function workingHours(key, s) {
  const midnight = Date.parse(key);
  const instant = h => {
    const utc = midnight + h * 3600000;
    const offset = (Number(hour.format(utc)) - h + 24) % 24;
    return utc - offset * 3600000;
  };
  return [instant(s.start), instant(s.end)];
}
function summariseBusy(intervals, settings, now) {
  const busy = intervals.map(({ start, end }) => [Date.parse(start), Date.parse(end)]).sort((a,b) => a[0]-b[0]);
  if (busy.some(([a,b]) => !(a < b))) throw new Error("Invalid calendar interval");
  const days = {};
  for (const key of dates(now)) {
    const [start, end] = workingHours(key, settings);
    let covered = start;
    for (const [a, b] of busy) {
      if (b <= start) continue;
      if (a >= end) break;
      days[key] = "limited";
      if (a <= covered) covered = Math.max(covered, b);
      if (covered >= end) { days[key] = "closed"; break; }
    }
  }
  return days;
}
function schedule(state = {}, now = Date.now()) {
  const settings = state.settings || defaults;
  const days = {};
  const stale = !!state.connected && (!!state.syncError || !state.syncedAt || now - state.syncedAt > 3600000);
  dates(now).forEach((key, i) => {
    const weekday = new Date(key).getUTCDay();
    let value = state.overrides?.[key] || (settings.weekdays.includes(weekday) ? "available" : "closed");
    if (state.connected) {
      const calendar = state.busy?.[key];
      if (calendar === "closed") value = "closed";
      else if (value === "available" && (stale || calendar === "limited")) value = "limited";
    }
    if (i < settings.notice || state.reserved?.[key] || (i === 0 && now >= workingHours(key, settings)[1])) value = "closed";
    days[key] = value;
  });
  return { days, stale };
}
module.exports = { londonDay, validDate, validSettings, defaults, dates, schedule, statuses, summariseBusy };
