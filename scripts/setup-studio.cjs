"use strict";
// Operator tool only. Never ship this in the Pages site or as a public function.
const { createRequire } = require("node:module");
const functionsRequire = createRequire(require.resolve("../functions/package.json"));
const { defaults } = require("../functions/availability");

async function resolveUsers(auth, emails) {
  const users = [];
  for (const email of new Set(emails.map(s => s.toLowerCase().trim()))) {
    const user = await auth.getUserByEmail(email);
    if (user.disabled || !user.emailVerified || user.email.toLowerCase() !== email ||
        !user.uid || user.uid.includes("/")) {
      throw new Error("Each requested account must be active and have a verified matching address.");
    }
    users.push({ uid: user.uid, email });
  }
  return users;
}

async function initialise(db, users, apply) {
  const schedule = db.collection("websiteStudio").doc("schedule");
  const admins = users.map(({uid}) => db.collection("websiteStudioAdmins").doc(uid));
  return db.runTransaction(async tx => {
    const [diary, ...accounts] = await tx.getAll(schedule, ...admins);
    if (accounts.some(a => a.exists && a.data().active !== true)) {
      throw new Error("Existing inactive studio access requires separate review.");
    }
    if (accounts.some((a, i) => a.exists && a.data().email !== users[i].email)) {
      throw new Error("Studio email mismatch. Review the existing UID before changing access.");
    }
    const missing = accounts.filter(a => !a.exists);
    if (apply) {
      if (!diary.exists) tx.create(schedule, {
        published: false, settings: defaults, overrides: {}, reserved: {}, connected: false
      });
      accounts.forEach((account, i) => {
        if (!account.exists) tx.create(account.ref, { active: true, email: users[i].email });
      });
    }
    return { newSchedule: !diary.exists, newAdmins: missing.length, applied: apply };
  });
}

async function main(args) {
  const apply = args[0] === "--apply";
  const emails = apply ? args.slice(1) : args;
  if (!emails.length || emails.some(s => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s))) {
    throw new Error("Usage: node scripts/setup-studio.cjs [--apply] EMAIL [EMAIL ...]");
  }
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error("The live setup requires both services to use the Wear Glasgow project.");
  }
  const { initializeApp, deleteApp } = functionsRequire("firebase-admin/app");
  const { getAuth } = functionsRequire("firebase-admin/auth");
  const { getFirestore } = functionsRequire("firebase-admin/firestore");
  const app = initializeApp({ projectId: "wearglasgow" });
  try {
    const users = await resolveUsers(getAuth(app), emails);
    const db = getFirestore(app);
    const result = await initialise(db, users, apply);
    if (apply) {
      const check = await initialise(db, users, false);
      if (check.newAdmins || check.newSchedule) throw new Error("Verification failed.");
    }
    console.log("wearglasgow", apply ? "Verified" : "Dry run", result);
  } finally { await deleteApp(app); }
}

module.exports = { resolveUsers, initialise };
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error("Studio setup stopped.", error.code || error.message);
  process.exitCode = 1;
});
