"use strict";
const { ContactError } = require("./contact");
const { schedule, dates, defaults, validSettings, statuses } = require("./availability");

function requireValue(condition, message = "Please check the submitted details.", status = 400) {
  if (!condition) throw new ContactError(status, message);
}
function studioRef(db) { return db.collection("websiteStudio").doc("schedule"); }
function publicSchedule(state, now) {
  return { days: state?.published ? schedule(state, now).days : {} };
}
async function authorise(db, auth, header) {
  const token = /^Bearer (\S+)$/.exec(header || "")?.[1];
  requireValue(token, "Sign in to continue.", 401);
  let user;
  try { user = await auth.verifyIdToken(token, true); }
  catch { throw new ContactError(401, "Please sign in again."); }
  const denied = "This account does not have studio access.";
  requireValue(user.firebase?.sign_in_provider === "google.com" && user.email_verified === true &&
    typeof user.email === "string" && user.email.length > 0, denied, 403);
  const admin = (await db.collection("websiteStudioAdmins").doc(user.uid).get()).data();
  requireValue(admin?.active === true && admin.email === user.email.toLowerCase(), denied, 403);
  return user.uid;
}
function adminHandler(db, auth, origins, action, maxBytes = 16000) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      requireValue(req.method === "POST" && origins.includes(req.get("origin")), "Access denied.", 403);
      requireValue(req.is("application/json") && req.body && (req.rawBody?.length ?? 0) < maxBytes);
      const uid = await authorise(db, auth, req.get("authorization"));
      return res.json(await action(db, req.body, uid, req.get("origin")));
    } catch (e) {
      if (e instanceof ContactError) return res.status(e.status).json({ message: e.message });
      return res.status(503).json({ message: "The studio service is unavailable. Please try again." });
    }
  };
}
function dashboard(state = {}) {
  return {
    ...schedule(state), overrides: state.overrides || {}, reserved: Object.keys(state.reserved || {}),
    settings: state.settings || defaults, published: !!state.published, connected: !!state.connected,
    syncedAt: state.syncedAt || null, syncError: !!state.syncError
  };
}
async function inbox(db, cursor) {
  const collection = db.collection("websiteEnquiries");
  let query = collection.orderBy("createdAt", "desc");
  if (cursor) {
    requireValue(typeof cursor === "string" && /^[a-f0-9-]{36}$/i.test(cursor));
    const row = await collection.doc(cursor).get();
    requireValue(row.exists);
    query = query.startAfter(row);
  }
  const { docs } = await query.limit(51).get();
  const { publicJob }=require("./jobs");
  return { enquiries: docs.slice(0, 50).map(doc=>publicJob(doc.id,doc.data())),
    next: docs.length > 50 ? docs[49].id : null };
}
async function studioAction(db, body, uid) {
  const ref = studioRef(db);
  if (body.action === "inbox") return inbox(db, body.cursor);
  if (body.action === "load") return dashboard((await ref.get()).data());
  if (body.action === "visibility") {
    requireValue(typeof body.published === "boolean");
    await ref.set({ published: body.published }, { merge: true });
    return { published: body.published };
  }
  return db.runTransaction(async tx => {
    const state = (await tx.get(ref)).data() || {};
    const range = dates();
    for (const field of ["overrides", "reserved"]) {
      state[field] = Object.fromEntries(Object.entries(state[field] || {}).filter(([key]) => key >= range[0]));
    }
    switch (body.action) {
      case "settings": {
        requireValue(validSettings(body.settings));
        const { weekdays, start, end, notice } = body.settings;
        if (state.connected && (start !== state.settings?.start || end !== state.settings?.end)) {
          state.syncedAt = null;
        }
        state.settings = { weekdays, start, end, notice };
        break;
      }
      case "setDays": {
        const { from, to, status } = body;
        requireValue(range.includes(from) && range.includes(to) && from <= to && [...statuses, "default"].includes(status));
        for (const date of range) {
          if (date < from || date > to) continue;
          if (status === "default") delete state.overrides[date];
          else state.overrides[date] = status;
        }
        break;
      }
      case "decide": {
        const { id, decision, previous } = body;
        requireValue(typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id));
        const enquiry = db.collection("websiteEnquiries").doc(id);
        const row = (await tx.get(enquiry)).data();
        requireValue(row, "Enquiry not found.", 404);
        const current = row.decision || "pending";
        if (body.version!==undefined) requireValue(body.version===(row.jobVersion||0),"Enquiry changed. Refresh and check the date.",409);
        requireValue(current === previous, "This enquiry has changed. Refresh the inbox.", 409);
        const transitions = { pending: ["approved", "declined", "completed"], approved: ["completed", "cancelled"] };
        requireValue(transitions[current]?.includes(decision));
        const key = row.preferredDate;
        if (decision === "approved") {
          requireValue(key && ["limited","available"].includes(schedule(state).days[key]),
            "This date is unavailable. Check availability before approving.", 409);
          state.reserved[key] = id;
        } else if (decision === "cancelled" && state.reserved[key] === id) {
          delete state.reserved[key];
        }
        const update={decision,decidedBy:uid,decidedAt:Date.now(),jobVersion:(row.jobVersion||0)+1};
        if (decision==="completed") update.jobStage="completed";
        if (decision==="approved" && !["progress","ready","invoice"].includes(row.jobStage)) update.jobStage="booked";
        tx.update(enquiry,update);
        break;
      }
      default: throw new ContactError(400, "Unknown action.");
    }
    tx.set(ref, state);
    return dashboard(state);
  });
}
module.exports = { studioRef, publicSchedule, adminHandler, studioAction, authorise, requireValue };
