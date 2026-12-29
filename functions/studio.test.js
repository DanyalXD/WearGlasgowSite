"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { dates, defaults, validDate, schedule, summariseBusy } = require("./availability");
const { studioAction, publicSchedule, authorise } = require("./studio");
const { calendarAction, sync } = require("./calendar");
const now = Date.parse("2027-06-01T10:30:00Z");
const id = "6bcdf0a1-7d59-4de3-9bc9-329a9dd99128";
function fakeDB() {
  const rows = new Map();
  const db = { collection: name => ({ doc: key => {
    const path = name + "/" + key;
    return { path, get: async () => ({ data: () => structuredClone(rows.get(path)) }),
      set: async (data, opts) => rows.set(path, opts?.merge ? { ...rows.get(path), ...data } : data) };
  } }), runTransaction: async fn => fn({
    get: r => r.get(), set: (r, data) => rows.set(r.path, data),
    update: (r, data) => rows.set(r.path, { ...rows.get(r.path), ...data }),
    delete: r => rows.delete(r.path)
  }) };
  return { db, rows };
}
test("UK midnight, notice, overrides, weekends and publication", () => {
  assert.equal(dates(Date.parse("2027-06-01T23:05Z"))[0], "2027-06-02");
  assert.equal(validDate("2027-02-29"),false);
  assert.equal(validDate("2028-02-29"),true);
  assert.deepEqual(publicSchedule({}, now),{days:{}});
  const result = publicSchedule({published:true, overrides:{"2027-06-05":"limited"}, reserved:{"2027-06-04":id}, private:"secret"}, now);
  assert.equal(result.days["2027-06-01"],"closed");
  assert.equal(result.days["2027-06-02"],"available");
  assert.equal(result.days["2027-06-04"],"closed");
  assert.equal(result.days["2027-06-05"],"limited");
  assert.equal(result.days["2027-06-06"],"closed");
  assert.equal(Object.keys(result.days).length,180);
  assert.doesNotMatch(JSON.stringify(result),/secret|6bcdf0a1|reserved|private/);
});
test("busy time is restricted to local studio hours including BST, adjacent meetings merge", () => {
  const busy = summariseBusy([
    { start:"2027-06-02T07:30Z",end:"2027-06-02T12:00Z" },
    { start:"2027-06-02T12:00Z",end:"2027-06-02T16:00Z" },
    { start:"2027-06-03T16:00Z",end:"2027-06-03T18:00Z" },
    { start:"2027-06-04T15:00Z",end:"2027-06-04T16:00Z" },
    { start:"2027-11-02T09:00Z",end:"2027-11-02T17:00Z" }
  ], defaults, now);
  assert.deepEqual(busy,{"2027-06-02":"closed","2027-06-04":"limited","2027-11-02":"closed"});
  const stale = schedule({connected:true, busy, syncedAt: now-3700000}, now);
  assert.equal(stale.days["2027-06-03"],"limited");
  assert.equal(stale.days["2027-06-02"],"closed");
});
test("Firebase sign-in alone or a booking admin record cannot grant studio access",async()=>{
  const {db,rows} = fakeDB();
  const auth = { verifyIdToken: async (token, revoked) => {
    if (!revoked || token !== "user") throw Error();
    return {uid:"test",admin:true,email:"Studio@example.com",email_verified:true,firebase:{sign_in_provider:"google.com"}};
  }};
  rows.set("admins/test",{active:true});
  await assert.rejects(authorise(db,auth,""),{status:401});
  await assert.rejects(authorise(db,auth,"Bearer invalid"),{status:401});
  await assert.rejects(authorise(db,auth,"Bearer user"),{status:403});
  rows.set("websiteStudioAdmins/test",{active:true,email:"studio@example.com"});
  assert.equal(await authorise(db,auth,"Bearer user"),"test");
});
test("studio authorisation requires a verified Google identity and an active UID and email pair", async () => {
  const {db,rows} = fakeDB();
  const user = { uid: "studio", email: "team@example.com", email_verified: true,
    firebase: { sign_in_provider: "google.com" } };
  const check = overrides => authorise(db, {verifyIdToken: async () => ({...user, ...overrides})}, "Bearer mock");
  rows.set("websiteStudioAdmins/studio",{active:true,email:user.email});
  assert.equal(await check({}),"studio");
  for (const change of [{uid:"unknown"}, {email:"other@example.com"}, {email_verified:false},
    {email:undefined}, {firebase:{sign_in_provider:"password"}}, {firebase:undefined}]) {
    await assert.rejects(check(change),{status:403});
  }
  rows.set("websiteStudioAdmins/studio",{active:false,email:user.email});
  await assert.rejects(check({}),{status:403});
});
test("the customer switch hides dates independently of studio settings and preserves bookings",async()=>{
  const {db,rows}=fakeDB();
  const path="websiteStudio/schedule";
  const day=dates()[4];
  const initial={published:false, settings:defaults, reserved:{[day]:id}, connected:true, syncedAt:Date.now()};
  rows.set(path,initial);
  const act=body=>studioAction(db,body,"admin");
  assert.deepEqual(publicSchedule(rows.get(path)).days,{});
  assert.equal((await act({action:"load"})).days[day],"closed");
  await assert.rejects(act({action:"visibility",published:"false"}),{status:400});
  await act({action:"visibility",published:true});
  assert.equal(publicSchedule(rows.get(path)).days[day],"closed");
  await act({action:"visibility",published:false});
  assert.deepEqual(rows.get(path),initial);
  await act({action:"settings",settings:{...defaults,start:10},published:true});
  assert.deepEqual(publicSchedule(rows.get(path)).days,{});
  assert.equal(rows.get(path).settings.start,10);
});
test("admin validates hours and ranges, closes approved dates and prevents another approval",async()=>{
  const {db,rows}=fakeDB();
  const act = body => studioAction(db,body,"admin");
  const date=dates()[2], end=dates()[4];
  await assert.rejects(act({action:"settings",published:true,settings:{...defaults,start:18}}),{status:400});
  await act({action:"settings",published:true,settings:defaults});
  await assert.rejects(act({action:"setDays",from:end,to:date,status:"available"}),{status:400});
  const result = await act({action:"setDays",from:date,to:end,status:"limited"});
  assert.equal(result.days[end],"limited");
  const second = id.slice(0,-1)+"9";
  for(const key of [id,second]) rows.set("websiteEnquiries/"+key,{preferredDate:date});
  const choice = {action:"decide", id, decision:"approved",previous:"pending"};
  assert.equal((await act(choice)).days[date],"closed");
  await assert.rejects(act(choice),{status:409});
  await assert.rejects(act({...choice,id:second}),{status:409});
  assert.equal((await act({...choice,previous:"approved",decision:"cancelled"})).days[date],"limited");
});
test("optional Google connection stores only summaries in schedule and a disconnect cancels an in-flight sync",async t=>{
  const {db,rows}=fakeDB();
  const client={clientId:"client",clientSecret:"secret"};
  const origin="https://wearglasgow.co.uk";
  let pause, resume;
  const pending = new Promise(r=>{pause=r;});
  const wait = new Promise(r=>{resume=r;});
  let syncing=false;
  t.mock.method(global,"fetch",async (url,opts)=>{
    if (url.endsWith("/token")) return {ok:true,json:async()=>({scope:"https://www.googleapis.com/auth/calendar.freebusy",refresh_token:"private-refresh",access_token:"private-access"})};
    assert.match(url,/freeBusy$/);
    assert.equal(JSON.parse(opts.body).items[0].id,"primary");
    if (syncing) {pause();await wait;}
    return {ok:true,json:async()=>({calendars:{primary:{busy:[]}}})};
  });
  await calendarAction(db,{action:"connect",code:"code"},"admin",origin,client);
  assert.equal(rows.get("websiteStudioPrivate/calendar").refreshToken,"private-refresh");
  assert.doesNotMatch(JSON.stringify(rows.get("websiteStudio/schedule")),/private/);
  syncing=true;
  const check=sync(db,client);
  await pending;
  await calendarAction(db,{action:"disconnect"},"admin",origin,client);
  resume();
  assert.equal(await check,false);
  assert.equal(rows.has("websiteStudioPrivate/calendar"),false);
  assert.equal(rows.get("websiteStudio/schedule").connected,false);
});
test("a provider error retains closures, downgrades free dates and leaves Firebase settings in place", async t => {
  const {db,rows} = fakeDB();
  const day = dates()[3], free = dates()[4];
  rows.set("websiteStudioPrivate/calendar", {id:"link",refreshToken:"test"});
  rows.set("websiteStudio/schedule", {connected:true,syncedAt:Date.now(),busy:{[day]:"closed"},
    overrides:{[day]:"available",[free]:"available"}});
  t.mock.method(global,"fetch",async()=>({ok:false}));
  await assert.rejects(sync(db,{clientId:"test",clientSecret:"private"}),/Calendar sync failed/);
  const state = rows.get("websiteStudio/schedule");
  assert.equal(state.syncError,true);
  assert.equal(schedule(state).days[day],"closed");
  assert.equal(schedule(state).days[free],"limited");
  assert.equal(state.overrides[free],"available");
});
