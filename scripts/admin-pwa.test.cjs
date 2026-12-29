const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = name => readFileSync(path.join(__dirname, "../admin", name));
const scope = "https://wearglasgow.co.uk/admin/";

test("Studio installs at /admin/ with correctly sized PNGs and in-scope shortcuts", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  for (const key of ["id", "start_url", "scope"]) {
    assert.equal(new URL(manifest[key], scope).href, scope);
  }
  assert.equal(manifest.display, "standalone");
  for (const link of manifest.shortcuts) {
    assert.ok(new URL(link.url, scope).href.startsWith(scope + "#"));
  }
  for (const size of [192, 512]) {
    assert.ok(manifest.icons.some(icon => icon.sizes === size + "x" + size && !icon.purpose));
  }
  for (const icon of manifest.icons) {
    const png = read(icon.src);
    assert.equal(png.toString("ascii", 1, 4), "PNG");
    assert.equal(png.readUInt32BE(16) + "x" + png.readUInt32BE(20), icon.sizes);
  }
});

test("Offline fallback handles only studio navigation and never replaces a server response", async () => {
  let handle;
  let online = false;
  const denied = new Response("Sign in", { status: 403 });
  vm.runInNewContext(read("sw.js").toString(), {
    URL, Response,
    self: {
      registration: { scope },
      addEventListener(name, handler) { if (name === "fetch") handle = handler; }
    },
    async fetch() {
      if (!online) throw new TypeError("offline");
      return denied;
    }
  });
  function visit(url, method = "GET", mode = "navigate") {
    let result;
    handle({ request: { url, method, mode }, respondWith(response) { result = response; } });
    return result;
  }
  assert.equal(visit(new URL("/", scope).href), undefined);
  assert.equal(visit("https://example.com/admin/"), undefined);
  assert.equal(visit(scope + "invoice.pdf"), undefined);
  assert.equal(visit(scope, "POST"), undefined);
  assert.equal(visit(scope, "GET", "cors"), undefined);
  for (const url of [scope, scope + "index.html"]) {
    const offline = await visit(url);
    assert.equal(offline.status, 503);
    assert.equal(offline.headers.get("Cache-Control"), "no-store");
    assert.match(await offline.text(), /Try again/);
  }
  online = true;
  assert.equal(await visit(scope), denied);
});
