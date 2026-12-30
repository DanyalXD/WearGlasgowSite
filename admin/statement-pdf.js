// Extract text positions only. No rendering, form actions, document links or uploads.
import { ukDate, pence } from "./book-data.js?v=3";

const clean = s => s.replace(/\s+/g," ").trim();
const text = pieces => clean(pieces.map(p=>p.str).join(" "));
const unsupported = "Couldn’t identify the transaction columns. Use an original Nationwide PDF with selectable text, or a CSV.";
const check = page => Error("Couldn’t verify the transactions on page "+page+". Check the statement layout or use a CSV.");
const monthMissing = "Choose the statement end month to confirm the year, then select your PDF again.";
const datePattern = /^(\d{1,2})[ ./-]*([a-z]{3,9}|\d{2})(?:[ ./-]+(\d{4}|\d{2}))?$/i;

function lines(items) {
  const parts=[];
  for (const item of items) {
    if (!item.str?.trim() || Math.abs(item.transform[1])>0.01) continue;
    const x=item.transform[4], y=item.transform[5];
    for (const m of item.str.matchAll(/\S+/g)) {
      const scale=item.width/item.str.length;
      parts.push({x:x+m.index*scale,end:x+(m.index+m[0].length)*scale,y,str:m[0]});
    }
  }
  parts.sort((a,b)=>b.y-a.y);
  const result=[];
  for (const part of parts) {
    if (!result.length || result.at(-1)[0].y-part.y>2.5) result.push([]);
    result.at(-1).push(part);
  }
  // Nationwide sometimes draws headings, dates and amounts one glyph at a
  // time. Rejoin adjacent glyphs before identifying words or currency.
  return result.map(row=>{
    const words=[];
    for (const part of row.sort((a,b)=>a.x-b.x)) {
      const prev=words.at(-1);
      if (prev && part.x-prev.end<1.45 && part.x>=prev.x) {
        prev.str+=part.str;
        prev.end=Math.max(prev.end,part.end);
      } else words.push(part);
    }
    return words;
  });
}

function columns(line) {
  const words=line.map(p=>p.str.toLowerCase().replace(/[^a-z]/g,""));
  const at=re=>line[words.findIndex(w=>re.test(w))];
  const date=at(/^date$/), desc=at(/^(description|details|transaction|transactions|narrative)$/);
  const debit=at(/^(out|outgoing|debits?|withdrawals?)$/);
  const credit=at(/^(in|incoming|credits?|deposits?)$/);
  const bal=at(/^balance$/);
  if (!date || !desc || !debit || !credit || !bal) return;
  const amounts=[{key:"out",...debit},{key:"in",...credit},{key:"balance",...bal}].sort((a,b)=>a.x-b.x);
  const gap=Math.min(amounts[1].end-amounts[0].end,amounts[2].end-amounts[1].end);
  if (date.x>=desc.x || desc.x>=amounts[0].x || gap<25 || amounts[2].key!=="balance") return;
  return {desc:desc.x-4, amounts, gap};
}

// Compare the right edge of each amount to the headings. A wide number can
// start in the preceding column. Never infer payment direction from its value.
function split(line,header,page) {
  const {desc,amounts,gap}=header;
  const row={date:text(line.filter(p=>p.x<desc)),in:null,out:null,balance:null};
  const details=line.filter(p=>p.x>=desc);
  while (details.length) {
    let part=details.at(-1);
    if (part.end<amounts[0].end-gap*0.48) break;
    let suffix="";
    if (/^(cr|dr)$/i.test(part.str) && details.length>1) {
      suffix=details.pop().str;
      part=details.at(-1);
    }
    if (!/^[£+−-]?[£]?(?:\d+|\d{1,3}(?:,\d{3})+)\.\d\d(?:cr|dr)?$/i.test(part.str)) break;
    details.pop();
    const column=amounts.find(c=>Math.abs(c.end-part.end)<gap*0.48);
    if (!column || row[column.key]!==null) throw check(page);
    let value=part.str.replace("−","-");
    while (details.length && /^[£+−-]$/.test(details.at(-1).str) && part.x-details.at(-1).end<12) {
      part=details.pop();
      value=part.str.replace("−","-")+value;
    }
    const number=pence(value.replace(/cr|dr/i,""));
    if (!Number.isSafeInteger(number)) throw check(page);
    row[column.key]=/dr$/i.test(value+suffix)?-Math.abs(number):number;
  }
  row.description=text(details);
  return row;
}

function dateFor(label,year,endMonth,page) {
  const parts=datePattern.exec(label);
  if (!parts) throw check(page);
  const [,d,m,yyyy]=parts;
  if (!yyyy && !year && !endMonth) throw Error(monthMissing);
  const numeric=/^\d+$/.test(m);
  const make=y=>ukDate(numeric?d+"/"+m+"/"+y:d+" "+m+" "+y);
  let date=make(yyyy?.padStart(4,"20") || year || endMonth.slice(0,4));
  if (!yyyy && !year && date && date.slice(0,7)>endMonth) date=make(Number(endMonth.slice(0,4))-1);
  if (!date || date<"1900-01-01") throw check(page);
  return date;
}

export function parsePages(pages,endMonth="",summary={}) {
  const result=[];
  let date="",year="",balance=null,headerFound=false;
  const tables=pages.map(lines);
  for (const [index,table] of tables.entries()) {
    const page=index+1;
    let header, pendingDate="", lastRow;
    for (const fullLine of table) {
      // Ignore the separate account information panel to the right of Balance.
      const line=header ? fullLine.filter(p=>p.x<header.amounts[2].end+header.gap*0.38) : fullLine;
      if (!line.length) continue;
      const title=text(line);
      const found=columns(line);
      if (found) {
        header=found;
        headerFound=true;
        lastRow=null;
        continue;
      }
      if (!header) {
        const stamp=/\bstatement date\s*:?\s*(\d{1,2}[ ./-]+(?:[a-z]{3,9}|\d{2})[ ./-]+\d{4})\b/i.exec(title);
        if (!endMonth && stamp) endMonth=dateFor(stamp[1],"","",page).slice(0,7);
        if (/^\d{1,2}[ ./-](?:[a-z]{3,9}|\d{2})\b.*\d+\.\d{2}$/i.test(title)) throw check(page);
        continue;
      }
      if (/^(?:notice of charges|your interest|important information|summary of charges|end of statement|continued on|page \d+ of)/i.test(title)) {
        header=null;
        continue;
      }
      const row=split(line,header,page);
      if (/^(19|20)\d{2}$/.test(row.date)) {
        year=row.date;
        row.date="";
      }
      const brought=/^(?:(?:opening|closing|start|end|previous|final|new) balance|balance (?:from|at|as|brought|carried|forward|b\/f|c\/f|on))/i.test(row.description);
      const subtotal=/^(?:totals?|total money (?:in|out)|payments (?:in|out))$/i.test(row.description);
      if (subtotal) { lastRow=null; continue; }
      if (brought && (row.in || row.out)) throw check(page);
      if (brought || (!row.in && !row.out && row.balance!==null && !row.description)) {
        if (row.balance!==null && balance!==null && balance!==row.balance) throw check(page);
        if (row.balance!==null) {
          if (!result.length) summary.opening=row.balance;
          else summary.closing=row.balance;
          balance=row.balance;
        }
        lastRow=null;
        continue;
      }
      if (row.in===null && row.out===null) {
        if (row.balance!==null || /\d[.,]\d{2}$/.test(title) && line.at(-1).end>=header.amounts[0].end-header.gap*0.48) throw check(page);
        if (datePattern.test(row.date)) {
          if (row.description || pendingDate) throw check(page);
          pendingDate=row.date;
        }
        // Keep a short reference printed directly underneath a transaction.
        else if (!row.date && lastRow && row.description && lastRow.y-line[0].y<=17 &&
          line.at(-1).end<header.amounts[0].x && !/^(?:effective date|balance|total|statement|continued|page |nationwide|\d+[.,]\d+\s*[a-z]{3}\s+at\b)/i.test(row.description)) {
          lastRow.item.description+=" "+row.description;
          lastRow=null;
        } else lastRow=null;
        continue;
      }
      if (row.in && row.out || row.in<0 || !row.description || /\d\.\d{2}$/.test(row.description)) throw check(page);
      const signed=(row.in || 0)-Math.abs(row.out || 0);
      if (!signed || Math.abs(signed)>=10000000000) throw check(page);
      if (pendingDate && row.date) throw check(page);
      const label=row.date || pendingDate;
      if (label) {
        date=dateFor(label,year,endMonth,page);
        if (datePattern.exec(label)[3]) year=date.slice(0,4);
      }
      pendingDate="";
      if (!date || result.length && result.at(-1).date>date) throw check(page);
      if (balance!==null) balance+=signed;
      if (row.balance!==null) {
        if (balance!==null && balance!==row.balance) throw check(page);
        balance=row.balance;
      }
      summary.closing=row.balance;
      const item={date,description:row.description,signed,page};
      result.push(item);
      lastRow={item,y:line[0].y};
    }
    if (pendingDate) throw check(page);
  }
  if (!headerFound || !result.length) throw Error(unsupported);
  if (result.length>5000) throw Error("Choose a shorter statement with up to 5,000 transactions.");
  return result;
}

export async function readPDF(data,endMonth,progress,summary={}) {
  const pdf=await import("./vendor/pdf-5.4.296.mjs");
  pdf.GlobalWorkerOptions.workerSrc=new URL("./vendor/pdf.worker-5.4.296.mjs",import.meta.url).href;
  const job=pdf.getDocument({data,isEvalSupported:false,disableFontFace:true,useSystemFonts:false,
    useWasm:false,stopAtErrors:true,verbosity:0});
  const pages=[];
  try {
    const doc=await job.promise;
    if (doc.numPages>60) throw Error("Please choose a monthly statement with up to 60 pages.");
    for(let i=1;i<=doc.numPages;i++) {
      if (!progress(i,doc.numPages)) return [];
      const page=await doc.getPage(i);
      const {items}=await page.getTextContent();
      if (!items.some(t=>t.str?.trim())) throw Error("Page "+i+" has no readable text. Use a downloaded PDF, not a scan.");
      pages.push(items);
      page.cleanup();
    }
  } catch (err) {
    if (err.name==="PasswordException") throw Error("Choose a PDF without password protection.");
    if (/^(Page |Please choose)/.test(err.message)) throw err;
    throw Error("Couldn’t read this PDF. Try the original download or a CSV.");
  } finally {
    await job.destroy();
  }
  return parsePages(pages,endMonth,summary);
}
