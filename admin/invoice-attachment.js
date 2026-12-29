// Check the PDFKit file before handing it to a browser or mail app.
// The trailer points at a byte offset, so keep the binary string intact.
export function invoiceFile(base64, number) {
  const invalid = "The PDF is incomplete. Download the invoice again before sending.";
  let binary;
  try { binary = atob(base64); } catch { throw new Error(invalid); }
  const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(binary.slice(-100));
  if (!binary.startsWith("%PDF-") || !trailer || !binary.startsWith("xref", Number(trailer[1]))) {
    throw new Error(invalid);
  }
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return new File([bytes], number + ".pdf", { type: "application/pdf" });
}

// Some Android mail apps mishandle a share with both text and a file.
export function pdfShare(file) {
  return { files: [file] };
}

export function mailLink(email, subject, body) {
  return "mailto:" + encodeURIComponent(email) + "?subject=" + encodeURIComponent(subject) +
    "&body=" + encodeURIComponent(body.replace(/\r?\n/g, "\r\n"));
}
