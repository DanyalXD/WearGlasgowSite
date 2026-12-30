"use strict";
const { validDate } = require("./availability");

function billDate(value) {
  if (!value) return "";
  const date = value.trim();
  if (validDate(date)) return date;
  const m = /^(\d{1,2})(?:st|nd|rd|th)?[. /-]+(\d\d?|[a-z]+)[. /,-]+(\d{4}|\d\d)\b/i.exec(date);
  if (!m) return "";
  const month = Number(m[2]) || "jan feb mar apr may jun jul aug sep oct nov dec".split(" ")
    .indexOf(m[2].slice(0,3).toLowerCase())+1;
  const key = [m[3].padStart(4,"20"), String(month).padStart(2,"0"), m[1].padStart(2,"0")].join("-");
  return validDate(key) ? key : "";
}

// Suggestions only. Neither an upload nor a forwarded attachment is a ledger entry.
function suggest(text) {
  const lines = text.slice(0,30000).split(/\r?\n/).map(v=>v.replace(/\s+/g," ").trim()).filter(Boolean);
  const pick = re => lines.map(l=>re.exec(l)?.[1]).find(Boolean);
  const supplier = pick(/^(?:supplier|from|vendor)\s*:\s*(.+)$/i) ||
    lines.slice(0,4).find(l=>/[a-z]{3}/i.test(l) && !/invoice|receipt|statement|bill to|date|credit note|www\.|@|^page /i.test(l)) || "";
  const reference = pick(/\b(?:invoice|receipt|credit note|bill)\s*(?:number|no\.?|ref(?:erence)?|#|id|:)\s*[:#-]?\s*([a-z\d][a-z\d._/-]{0,59})/i) ||
    pick(/^invoice\s+([a-z-]*\d[\w/-]*)$/i) || "";
  const issued = billDate(pick(/^(?:(?:invoice|receipt|issue|bill)\s*date|issued(?: on)?|date)\s*[:.-]?\s*(.+)$/i));
  const due = billDate(pick(/(?:due date|payment due|due by|pay by|^due)\s*:?\s*(.+)$/i));
  const amount = pick(/^(?:grand total|invoice total|total (?:incl(?:uding)?\.? vat|inc\.? vat|with vat|gbp)|total)\s*[:=-]?\s*(?:gbp|£)?\s*([\d,]+(?:\.\d\d)?)\s*(?:gbp)?$/i) ||
    pick(/^(?:amount due|total due|balance due|total amount)\s*:?\s*(?:gbp|£)?\s*([\d,]+(?:\.\d\d)?)\s*$/i);
  return {supplier:supplier.slice(0,100), reference, issued, due,
    total:amount && !/[$€]|\b(?:EUR|USD)\b/i.test(text) ? Math.round(Number(amount.replaceAll(",",""))*100)||0 : 0,
    isCredit: /credit note/i.test(text)};
}

async function recognise(bytes) {
  const sharp = require("sharp");
  const png = await sharp(bytes,{limitInputPixels:50000000})
    .rotate().resize({width:2000,height:2600,fit:"inside",withoutEnlargement:true}).greyscale().png().toBuffer();
  const {createWorker} = require("tesseract.js");
  const worker = await createWorker("eng",1,{
    langPath:require("@tesseract.js-data/eng").langPath, cacheMethod:"none", errorHandler:()=>{}
  });
  try { return (await worker.recognize(png)).data.text; }
  finally { await worker.terminate(); }
}
async function extract({bytes,ext}) {
  if (ext !== "pdf") return suggest(await recognise(bytes));
  const { PDFParse } = require("pdf-parse");
  const parser = new PDFParse({data:Uint8Array.from(bytes),isEvalSupported:false,maxImageSize:25000000});
  try {
    const text = (await parser.getText({first:5,pageJoin:""})).text;
    if (text.trim().length > 20) return suggest(text);
    const page = (await parser.getScreenshot({first:1,desiredWidth:1600,imageBuffer:true,imageDataUrl:false})).pages[0];
    return suggest(await recognise(page.data));
  } finally { await parser.destroy(); }
}
module.exports = { extract, suggest };
