import { suggestion } from "./book-data.js?v=3";
import { matchBill, balance } from "./bills.js?v=3";

export const movement = entry => entry.debit==="Cash & bank" ? entry.amount : -entry.amount;
const normal = s => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
const includes = (value,part) => normal(part).length>=4 && (" "+normal(value)+" ").includes(" "+normal(part)+" ");
const merchant = s => normal(s).replace(/^(?:contactless payment|direct debit|card payment|visa purchase|payment to) /,"");
export const needsReceipt = (entry,bills) => !entry.voidedAt && ["expense","disallowed"].includes(entry.kind)
  && !entry.receipt && !(entry.billId && bills.some(b=>b.id===entry.billId && b.file && !b.cancelledAt));

export function learnCategories(book) {
  const categories=new Map();
  function learn(name,category) {
    const key=merchant(name);
    if (key.length<4 || !/\p{L}/u.test(key) || /^(?:contactless payment|direct debit|card payment|visa purchase|payment to)$/.test(key)) return;
    if (categories.has(key) && categories.get(key)!==category) categories.set(key,null);
    else categories.set(key,category);
  }
  for (const r of book.entries) {
    if (r.voidedAt || r.billId) continue;
    if (r.kind==="expense") learn(r.description,r.category);
    else if (movement(r)<0) learn(r.description,null);
  }
  for (const bill of book.bills) if (!bill.cancelledAt && bill.paid) learn(bill.supplier,bill.category);
  return name=>categories.get(merchant(name)) || "";
}

export function reviewRows(rows,book) {
  const learned=learnCategories(book), counts=new Map(),targets=new Map(), previous=new Map();
  const signature=(date,value)=>date+"/"+value;
  for (const e of book.entries) {
    if (e.voidedAt) continue;
    const id=signature(e.date,movement(e));
    if (!previous.has(id)) previous.set(id,[]);
    previous.get(id).push(e);
  }
  const result=rows.map(bank=>{
    const {date,description,signed}=bank;
    const id=signature(date,signed);
    counts.set(id,(counts.get(id)||0)+1);
    const existing=previous.get(id)||[];
    const manual=existing.filter(e=>!e.bankKey);
    const invoice=suggestion(bank,book.open);
    const bill=signed<0 && matchBill(book.bills,bank);
    const doc=invoice || bill;
    const category=signed<0 && !doc ? learned(description) : "";
    const label=invoice ? invoice.number+" · "+invoice.client : bill ? bill.reference+" · "+bill.supplier : "";
    const duplicate=bank.repeated || existing.length>0;
    let strong=false;
    if (doc) {
      targets.set(doc.id,(targets.get(doc.id)||0)+1);
      const references=description.match(/\bWG[ -]?\d+\b/ig)||[];
      const hits=invoice ? book.open.filter(i=>includes(description,i.client)) :
        book.bills.filter(b=>!b.cancelledAt && (includes(description,b.supplier)||includes(description,b.reference)));
      const named=hits.length===1 && hits[0].id===doc.id;
      const exactRef=invoice ? references.length===1 && hits.every(i=>i.id===doc.id) :
        includes(description,bill.reference) && hits.filter(b=>includes(description,b.reference)).length===1;
      strong=!!(date>=doc.issued && Math.abs(signed)===(invoice?invoice.balance:balance(bill)) &&
        (exactRef || named) && !duplicate);
    }
    return {bank,id,manual,duplicate,doc,label,category,strong,invoice,bill};
  });
  for (const row of result) {
    const {bank,doc,invoice}=row;
    row.ready=!!(row.strong && counts.get(row.id)===1 && targets.get(doc.id)===1);
    if (row.ready) row.entry={id:bank.key,bankKey:bank.key,date:bank.date,amount:Math.abs(bank.signed),
      version:doc.version,...(invoice?{kind:"invoice",invoiceId:doc.id}:{kind:"expense",billId:doc.id})};
  }
  return result;
}

// Retain all rows for the balance check, even if hidden or skipped during review.
export function reconcile(rows,entries,{opening,closing,incomingOnly=false},outside=new Set()) {
  const active=entries.filter(e=>!e.voidedAt);
  const byKey=new Map(active.filter(e=>e.bankKey).map(e=>[e.bankKey,e]));
  const dates=rows.map(r=>r.date).sort(),first=dates[0],last=dates.at(-1);
  let incoming=0,outgoing=0,posted=0;
  const matched=new Set();
  for (const r of rows) {
    if (r.signed>0) incoming+=r.signed;
    else outgoing-=r.signed;
    const entry=byKey.get(r.key);
    if (entry && entry.date===r.date && movement(entry)===r.signed && !matched.has(r.key)) {
      matched.add(r.key);
      posted+=movement(entry);
    }
  }
  const extra=active.filter(e=>e.date>=first && e.date<=last && !matched.has(e.bankKey) && !outside.has(e.id));
  const extraNet=extra.reduce((n,r)=>n+movement(r),0);
  const complete=Number.isSafeInteger(opening) && Number.isSafeInteger(closing) && !incomingOnly;
  const difference=complete?closing-opening-posted-extraNet:null;
  const balanced=complete && closing===opening+incoming-outgoing;
  return {first,last,incoming,outgoing,matched,extra,posted,extraNet,difference,balanced,
    reconciled:!!rows.length && balanced && difference===0 && matched.size===rows.length && !extra.length};
}
