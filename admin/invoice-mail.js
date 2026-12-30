// Keep the address separator literal for mail clients that parse it before decoding.
export function invoiceMailto(email, subject, text) {
  const recipient = encodeURIComponent(email).replace("%40", "@");
  return "mailto:" + recipient + "?subject=" + encodeURIComponent(subject) +
    "&body=" + encodeURIComponent(text.replace(/\r?\n/g, "\r\n"));
}

// Web Share has no recipient field. Complete the copy before the app loses focus
// and never suggest pasting if the clipboard still contains unrelated text.
export async function shareInvoice(device, { email, subject, text, attachment }, copy, isCurrent) {
  if (copy) {
    try { await device.clipboard.writeText(email); }
    catch { return "copy-failed"; }
    if (!isCurrent()) return "cancelled";
    if (device.userActivation?.isActive === false) return "tap-again";
  }
  try {
    await device.share({ title: subject, text, files: [attachment] });
    return "shared";
  } catch (error) {
    if (error.name === "AbortError") return "cancelled";
    if (copy && error.name === "NotAllowedError") return "tap-again";
    throw error;
  }
}
