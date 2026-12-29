// Only handle the admin document. Never cache sessions, API responses or PDFs.
const start = new URL(self.registration.scope);
self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== start.origin ||
      (url.pathname !== start.pathname && url.pathname !== start.pathname + "index.html")) return;

  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
<html lang="en-GB">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#202520">
<title>Offline | Wear Glasgow Studio</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#f6f6f2; color:#202520; font:16px/1.5 system-ui; }
  main { max-width:24rem; padding:2rem; text-align:center; }
  strong { font-size:.8rem; letter-spacing:.12em; }
  h1 { font:2.5rem Georgia,serif; margin-bottom:.5rem; }
  a { display:inline-block; margin-top:.5rem; padding:.75rem 2rem; background:#284a3c; color:white; text-decoration:none; border-radius:2rem; }
</style>
<main>
  <strong>WEAR GLASGOW STUDIO</strong>
  <h1>Can’t connect</h1>
  <p>Check your internet connection to open the studio.</p>
  <a href="./">Try again</a>
</main>
</html>`, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
  })));
});
