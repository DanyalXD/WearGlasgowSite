"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolveUsers, initialise } = require("./setup-studio.cjs");
const user = { email: "studio@example.com", emailVerified: true, uid: "studio" };
test("setup checks identities, rejects disabled or unverified accounts and deduplicates", async () => {
  const auth = (entry) => ({ getUserByEmail: async () => entry });
  for (const change of [{emailVerified:false}, {disabled:true}, {email:"other@example.com"}, {uid:"bad/path"}]) {
    await assert.rejects(resolveUsers(auth({...user,...change}), [user.email]), /verified/);
  }
  assert.deepEqual(await resolveUsers(auth(user),[user.email,user.email.toUpperCase()]),[{uid:user.uid,email:user.email}]);
});
test("Firestore setup creates only missing records, preserves existing settings and respects revoked access", async () => {
  const rows = new Map();
  const db = {
    collection: c => ({ doc: uid => c+"/"+uid }),
    runTransaction: fn => fn({
      getAll: (...refs) => refs.map(ref => ({ref,exists:rows.has(ref),data:()=>rows.get(ref)})),
      create: (ref,data) => { assert(!rows.has(ref)); rows.set(ref,data); }
    })
  };
  const ids = [user,{uid:"developer",email:"developer@example.com"}];
  assert.equal((await initialise(db,ids,false)).newAdmins,2);
  assert.equal(rows.size,0);
  await initialise(db,ids,true);
  assert.equal(rows.size,3);
  assert.deepEqual(rows.get("websiteStudioAdmins/studio"),{active:true,email:user.email});
  await assert.rejects(initialise(db,[{...user,email:"other@example.com"}],true),/mismatch/);
  const diary = rows.get("websiteStudio/schedule");
  assert.equal(diary.published,false);
  diary.published=true;
  diary.reserved["2027-03-01"]="booking";
  assert.equal((await initialise(db,ids,true)).newAdmins,0);
  assert.equal(rows.get("websiteStudio/schedule").reserved["2027-03-01"],"booking");
  rows.set("websiteStudioAdmins/studio",{active:false});
  await assert.rejects(initialise(db,[user,{uid:"new",email:"new@example.com"}],true),/inactive/);
  assert.equal(rows.size,3);
});
