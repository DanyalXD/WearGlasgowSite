const {test} = require("node:test");
const assert = require("node:assert/strict");
test("only stock codes and exact Wear Glasgow label URLs can open an item", async () => {
  const {readCode} = await import("../admin/stock-qr.js");
  const url = "https://wearglasgow.co.uk/admin/#stock/WG-0123ABCD";
  for(const good of ["0123abcd", " wg-0123abcd ",url]) assert.equal(readCode(good),"WG-0123ABCD");
  for(const bad of [url+"?other",url.replace(".uk/",".uk.example/"),"javascript:alert(1)","WG-123","junk/0123ABCD"])
    assert.equal(readCode(bad),null);
});
test("generated stock labels round trip through the bundled scanner", async () => {
  const {default:decode} = await import("../admin/vendor/jsqr-1.4.0.mjs");
  const {labels,readCode} = await import("../admin/stock-qr.js");
  let pixels, width;
  const ctx = {fillRect(x,y,w,h) {
    if (!pixels) { width=w; pixels=new Uint8ClampedArray(w*h*4).fill(255); }
    else for(let i=y;i<y+h;i++) for(let j=x;j<x+w;j++) pixels.fill(0,4*(i*width+j),4*(i*width+j)+3);
  }};
  global.document = {createElement:()=>({append(){},setAttribute(){},getContext:()=>ctx})};
  try {
    await labels([{id:"WG-1234ABCD",name:"Navy linen"}]);
    const result=decode(pixels,width,width);
    assert.equal(readCode(result.data),"WG-1234ABCD");
    assert(!result.data.includes("linen"));
  } finally { delete global.document; }
});
