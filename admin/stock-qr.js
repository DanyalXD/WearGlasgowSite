// Labels contain only an authenticated deep link. Never navigate to scanned text.
const prefix = "https://wearglasgow.co.uk/admin/#stock/";
export function readCode(text) {
  const raw = text.trim();
  const value = (raw.startsWith(prefix) ? raw.slice(prefix.length) : raw).toUpperCase();
  return /^(WG-)?[A-F0-9]{8}$/.test(value) ? "WG-" + value.slice(-8) : null;
}

export async function labels(rows) {
  const {default: encode} = await import("./vendor/qrcode-2.0.4.mjs");
  return rows.map(item => {
    const qr = encode(0, "M");
    qr.addData(prefix + item.id);
    qr.make();
    const tile = document.createElement("div");
    tile.className = "stock-label";
    const canvas = document.createElement("canvas"), size = qr.getModuleCount(), scale = 8;
    canvas.width = canvas.height = scale * (size + 8);
    canvas.setAttribute("aria-label", "QR code for " + item.id);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "black";
    for (let y=0; y<size; y++) for (let x=0; x<size; x++)
      if (qr.isDark(y,x)) ctx.fillRect((x+4)*scale, (y+4)*scale, scale, scale);
    const caption = document.createElement("div");
    for (const text of ["WEAR GLASGOW", item.name, item.id]) {
      const line = document.createElement("span");
      line.textContent = text;
      caption.append(line);
    }
    tile.append(canvas,caption);
    return tile;
  });
}

let sharedScanner;
export function scanner() {
  if (sharedScanner) return sharedScanner;
  const $ = id => document.getElementById("scan-" + id);
  const dialog = document.getElementById("stock-camera");
  const video = $("video"), status = $("status"), file = $("file"), code = $("code");
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", {willReadFrequently:true});
  let generation = 0, timer, select;
  function stop() {
    generation++;
    clearTimeout(timer);
    video.srcObject?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    video.hidden = true;
    canvas.width = 0;
    $("retry").hidden = false;
  }
  function close() {
    stop();
    dialog.close();
    code.value = file.value = status.textContent = "";
    select = null;
  }
  function match(raw) {
    const id = readCode(raw);
    const error = id ? select(id,close) : "Use a Wear Glasgow stock label.";
    if (error) status.textContent = error;
  }
  function decode(reader, source, width, height, limit) {
    const ratio = Math.min(1, limit/Math.max(width,height));
    canvas.width = Math.round(width*ratio);
    canvas.height = Math.round(height*ratio);
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    const image = ctx.getImageData(0,0,canvas.width,canvas.height);
    return reader(image.data,image.width,image.height,{inversionAttempts:"dontInvert"})?.data;
  }
  async function start() {
    stop();
    const turn = generation;
    $("retry").hidden = true;
    status.textContent = "Allow camera access or enter a stock code below.";
    try {
      const {default:reader} = await import("./vendor/jsqr-1.4.0.mjs");
      if (turn !== generation) return;
      const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
      if (turn !== generation) return stream.getTracks().forEach(t => t.stop());
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (turn !== generation) return;
      status.textContent = "Centre one label in the camera view.";
      function frame() {
        if (turn !== generation) return;
        if (video.readyState >= 2 && video.videoWidth) {
          try {
            const raw = decode(reader,video,video.videoWidth,video.videoHeight,800);
            if (raw) match(raw);
          } catch { status.textContent = "Try a clearer view or choose a photo."; }
        }
        if (turn === generation) timer = setTimeout(frame,250);
      }
      frame();
    } catch {
      if (turn !== generation) return;
      stop();
      status.textContent = "Camera unavailable. Choose a photo or enter the label code.";
    }
  }
  file.onchange = async () => {
    const image = file.files[0];
    if (!image) return;
    stop();
    const turn = generation;
    file.value = "";
    status.textContent = "Reading photo…";
    let bitmap;
    try {
      const {default:reader} = await import("./vendor/jsqr-1.4.0.mjs");
      bitmap = await createImageBitmap(image);
      if (turn !== generation) return;
      const raw = decode(reader,bitmap,bitmap.width,bitmap.height,1600);
      if (raw) match(raw);
      else status.textContent = "No QR code found. Try a closer photo.";
    } catch {
      if (turn === generation) status.textContent = "Couldn’t read that image. Try another photo.";
    } finally { bitmap?.close(); }
  };
  $("manual").onsubmit = e => { e.preventDefault(); match(code.value); };
  $("retry").onclick = start;
  $("close").onclick = close;
  dialog.oncancel = e => { e.preventDefault(); close(); };
  window.addEventListener("pagehide",close);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && dialog.open) {
      stop();
      status.textContent = "Camera paused.";
    }
  });
  return sharedScanner = {close, show(callback) {
    select = callback;
    dialog.showModal();
    start();
  }};
}
