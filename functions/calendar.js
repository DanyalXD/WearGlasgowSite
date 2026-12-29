"use strict";
const { randomUUID } = require("node:crypto");
const { studioRef, adminHandler, requireValue } = require("./studio");
const { defaults, dates, summariseBusy } = require("./availability");
const scope = "https://www.googleapis.com/auth/calendar.freebusy";
const tokenRef = db => db.collection("websiteStudioPrivate").doc("calendar");

async function google(url, options) {
  const response = await fetch(url, { method: "POST", ...options, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("Calendar request failed");
  return response.json();
}
function token(client, params) {
  return google("https://oauth2.googleapis.com/token", {
    body: new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, ...params })
  });
}
async function queryBusy(access, settings, now) {
  const range = dates(now);
  const result = await google("https://www.googleapis.com/calendar/v3/freeBusy", {
    headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
    body: JSON.stringify({ timeMin: new Date(Date.parse(range[0])-86400000).toISOString(),
      timeMax: new Date(Date.parse(range.at(-1))+86400000).toISOString(), items: [{ id: "primary" }] })
  });
  const calendar = result.calendars?.primary;
  if (!Array.isArray(calendar?.busy) || calendar.errors?.length) throw new Error("Calendar unavailable");
  return summariseBusy(calendar.busy, settings, now);
}
// Never hold a Firestore transaction open across a provider request. A disconnect
// or a change to working hours invalidates any result still in flight.
async function sync(db, client, connect) {
  const ref = studioRef(db);
  const secret = tokenRef(db);
  const [before, existing] = await Promise.all([ref.get(), secret.get()]);
  const previous = existing.data();
  if (!connect && !previous) return false;
  const settings = before.data()?.settings || defaults;
  const now = Date.now();
  let data;
  try {
    const access = connect?.access || (await token(client, {
      grant_type: "refresh_token", refresh_token: previous.refreshToken
    })).access_token;
    if (!access) throw new Error("Calendar unavailable");
    data = await queryBusy(access, settings, now);
  } catch {
    if (!connect) await db.runTransaction(async tx => {
      const current = (await tx.get(secret)).data();
      if (current?.id === previous.id && ((await tx.get(ref)).data()?.syncedAt || 0) <= now)
        tx.update(ref, { syncError: true });
    });
    throw new Error("Calendar sync failed");
  }
  return db.runTransaction(async tx => {
    const current = (await tx.get(secret)).data();
    const state = (await tx.get(ref)).data() || {};
    const effective = state.settings || defaults;
    if (current?.id !== previous?.id || effective.start !== settings.start ||
        effective.end !== settings.end || state.syncedAt > now) return false;
    if (connect) tx.set(secret, { id: randomUUID(), refreshToken: connect.refreshToken, uid: connect.uid });
    tx.set(ref, { ...state, connected: true, busy: data, syncedAt: now, syncError: false });
    return true;
  });
}
async function calendarAction(db, body, uid, origin, client) {
  if (body.action === "disconnect") {
    await db.runTransaction(async tx => {
      const ref = studioRef(db);
      const state = (await tx.get(ref)).data() || {};
      tx.delete(tokenRef(db));
      tx.set(ref, { ...state, connected: false, busy: {}, syncedAt: null, syncError: false });
    });
    return { connected: false };
  }
  if (body.action === "sync") {
    requireValue(await sync(db, client), "Connection changed. Refresh the dashboard.", 409);
    return { connected: true };
  }
  requireValue(body.action === "connect" && typeof body.code === "string" && body.code.length > 0 && body.code.length < 4096);
  // Google Identity Services popup grants use the calling page's origin.
  const grant = await token(client, { grant_type: "authorization_code", code: body.code, redirect_uri: origin });
  requireValue(grant.refresh_token && grant.access_token && grant.scope?.split(" ").includes(scope),
    "Google did not grant offline free/busy access. Check the calendar permission and try again.");
  requireValue(await sync(db, client, { uid, access: grant.access_token, refreshToken: grant.refresh_token }),
    "Settings changed. Reconnect to Google.", 409);
  return { connected: true };
}
function registerCalendar(target, db, auth, origins, options) {
  const { defineSecret } = require("firebase-functions/params");
  const { onRequest } = require("firebase-functions/v2/https");
  const { onSchedule } = require("firebase-functions/v2/scheduler");
  const secret = defineSecret("STUDIO_CALENDAR_OAUTH");
  const client = () => JSON.parse(secret.value());
  target.studioCalendar = onRequest({ ...options, secrets: [secret], timeoutSeconds: 60 },
    adminHandler(db, auth, origins, (...args) => calendarAction(...args, client())));
  target.refreshStudioCalendar = onSchedule({ schedule: "every 15 minutes", region: options.region,
    secrets: [secret], maxInstances: 1, timeoutSeconds: 60 }, async () => { await sync(db, client()); });
}
module.exports = { registerCalendar, sync, calendarAction, queryBusy };
