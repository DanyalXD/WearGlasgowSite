import { confirmAction } from "./confirmation.js?v=1";

const $ = id => document.getElementById(id);
export const balance = b => b.cancelledAt ? 0 : b.total - b.credited - b.paid;
const key = s => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g," ");
const sum = (rows, read) => rows.reduce((n,r)=>n+read(r),0);
const decimal = n => (n/100).toFixed(2);
export const bytes = file => new Promise((resolve,reject)=>{
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(",")[1]);
  reader.onerror = () => reject(Error("Could not open the file."));
  reader.readAsDataURL(file);
});

export function payable(rows,bank) {
  return rows.filter(b => balance(b)>0 && (!bank ||
    (bank.signed<0 && b.issued<=bank.date && balance(b)>=-bank.signed)));
}
export function matchBill(rows,bank) {
  if (bank.signed>=0) return;
  const text = key(bank.description);
  const choices = payable(rows,bank);
  for (const test of [b=>b.reference.length>=4 && text.includes(key(b.reference)),
    b=>b.supplier.length>=4 && text.includes(key(b.supplier)), b=>balance(b)===-bank.signed]) {
    const hits = choices.filter(test);
    if (hits.length) return hits.length===1 ? hits[0] : undefined;
  }
}

export function setupBills({request,run,say,book,update,pay,money,day,node,line,button,options,saveFile}) {
  const api = (action,data) => request(action,data,"studioBills");
  const history = $("bill-history"), filter = $("bill-status"), supplier = $("bill-supplier"), search = $("bill-search");
  const editor = $("bill-editor"), form = $("bill-form"), f = form.elements;
  const detail = $("bill-detail"), info = $("bill-info");
  let creditFor, ticket=0, limit=15, file, saving=false;
  const late = b => balance(b)>0 && b.due<book().today;
  const soon = b => balance(b)>0 && !late(b) && Date.parse(b.due)-Date.parse(book().today)<=7*86400000;
  function status(b) {
    if (b.cancelledAt) return "Cancelled";
    if (!balance(b)) return b.credited===b.total ? "Credited" : "Settled";
    return [b.paid && "Part paid", late(b)?"Overdue":soon(b)?"Due soon":!b.paid?"Unpaid":""].filter(Boolean).join(" · ");
  }
  function list() {
    const bills=book().bills.filter(b=>!supplier.value || key(b.supplier)===supplier.value);
    const profile=$("bill-profile");
    profile.textContent = supplier.value ? [bills.find(b=>b.contact)?.contact,
      money(sum(bills,b=>b.paid))+" paid", money(sum(bills,balance))+" outstanding"].filter(Boolean).join(" · ") : "";
    const include = {open:balance,late,soon,settled:b=>!b.cancelledAt && !balance(b),cancelled:b=>b.cancelledAt};
    const rows=bills.filter(b=>(!filter.value || include[filter.value](b)) &&
      key(b.supplier+" "+b.reference).includes(key(search.value)))
      .sort((a,b)=>!!balance(b)-!!balance(a) || (balance(a)?a.due.localeCompare(b.due):b.issued.localeCompare(a.issued)));
    const target=$("bill-list");
    target.replaceChildren();
    for (const b of rows.slice(0,limit)) {
      const item=button("",()=>show(b));
      item.className="book-line";
      const label=node("span",b.supplier), value=node("strong",money(balance(b)||b.total));
      label.append(node("small",b.reference+" · "+(balance(b)?"Due "+day(b.due):day(b.issued))));
      value.append(node("small",status(b)));
      if (late(b)) value.lastChild.className="warning";
      item.append(label,value);
      target.append(item);
    }
    if (!rows.length) target.append(node("p","No matching bills."));
    $("bill-more").hidden=rows.length<=limit;
  }
  filter.onchange=supplier.onchange=search.oninput=()=>{limit=15; list();};
  $("bill-more").onclick=()=>{limit+=15;list();};
  function render() {
    const rows=book().bills;
    const names=new Map(rows.map(b=>[key(b.supplier),b.supplier]));
    const previous=supplier.value;
    options(supplier,[["","All suppliers"],...[...names].sort(([a],[b])=>a.localeCompare(b))]);
    if (names.has(previous)) supplier.value=previous;
    options($("supplier-names"),[...names.values()].map(name=>[name,name]));
    const count=rows.filter(late).length;
    $("bill-summary").replaceChildren(...(rows.length ? [node("strong",money(sum(rows,balance))),
      " outstanding across all dates",node("br",""),node("span",count+" overdue"),
      " · "+rows.filter(soon).length+" due in the next 7 days"] : ["Add a supplier invoice or receipt. Only payments count towards expenses."]));
    if (count) $("bill-summary").querySelector("span").className="warning";
    history.hidden=!rows.length;
    list();
  }
  function message(text,error=false) {
    $("bill-feedback").textContent=text;
    $("bill-feedback").classList.toggle("warning",error);
  }
  function clear() {
    ticket++;
    editor.close();
    form.reset();
    $("bill-close").disabled=false;
    form.querySelector("details").open=false;
    form.querySelector("fieldset").disabled=saving=false;
    creditFor=file=null;
    $("bill-context").textContent="";
    message("");
  }
  function reset() {
    clear();
    detail.close();
    history.open=false;
    search.value=filter.value="";
    limit=15;
    for (const id of ["bill-info","bill-name","bill-list","bill-summary","bill-profile","supplier-names","bill-supplier"]) $(id).replaceChildren();
  }
  function start(b) {
    clear();
    creditFor=b;
    $("bill-title").textContent=b?"Credit note":"Add bill";
    $("bill-save").textContent=b?"Save credit":"Save bill";
    $("bill-context").textContent=b ? b.supplier+" · "+b.reference+" · Up to "+money(balance(b)) :
      "Check the details before saving. Use the full amount including VAT.";
    $("bill-party").hidden=f.supplier.disabled=f.contact.disabled=!!b;
    $("bill-due").hidden=f.due.disabled=!!b;
    $("bill-category").hidden=f.category.disabled=!!b;
    f.total.max=b?decimal(balance(b)):"99999999.99";
    f.issued.min=b?.issued || "1900-01-01";
    f.issued.max=book().today;
    f.due.min="";
    options(f.category,[["","Choose category"],...book().types.expense.categories.map(c=>[c,c])]);
    editor.showModal();
    editor.scrollTop=0;
  }
  $("bill-add").onclick=()=>start(null);
  $("bill-close").onclick=clear;
  editor.oncancel=e=>{e.preventDefault();if(!saving) clear();};
  f.issued.oninput=()=>{f.due.min=f.issued.value;};
  function autofill() {
    const last=book().bills.filter(b=>!b.cancelledAt && key(b.supplier)===key(f.supplier.value))
      .sort((a,b)=>b.createdAt-a.createdAt)[0];
    f.contact.value=last?.contact || "";
    form.querySelector("details").open=!!last?.contact;
    f.category.value=last?.category || "";
  }
  f.supplier.onchange=autofill;
  f.attachment.onchange=async()=>{
    const source=f.attachment.files[0], current=++ticket;
    file=null;
    message("");
    if (!source) return;
    if (source.size>6*1024*1024 || !source.size) {
      f.attachment.value="";
      return message("Choose a non-empty PDF, JPEG or PNG up to 6 MB.",true);
    }
    form.querySelector("fieldset").disabled=true;
    message("Reading the document…");
    try {
      const data=await bytes(source);
      if (current!==ticket) return;
      const result=await api("scan",{file:data});
      if (current!==ticket) return;
      file=data;
      if (!creditFor) {
        f.supplier.value=result.supplier || "";
        autofill();
        f.due.value=result.due || "";
      }
      f.reference.value=result.reference || "";
      f.issued.value=result.issued || "";
      f.issued.oninput();
      f.total.value=result.total?decimal(result.total):"";
      if (result.unreadable) message("Couldn’t read the file. Enter the details manually or choose another file.",true);
      else if (result.isCredit && !creditFor) message("Looks like a credit note. Open the original bill to apply a credit.",true);
      else message("Check the suggested details against the original before saving.");
    } catch (err) {
      if (current===ticket) {
        f.attachment.value="";
        message(err.message+" Choose the file again or enter the details manually.",true);
      }
    } finally {
      if (current===ticket) form.querySelector("fieldset").disabled=false;
    }
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if (form.querySelector("fieldset").disabled) return;
    const b=creditFor,current=++ticket;
    const reference=f.reference.value.trim(),issued=f.issued.value,total=Math.round(f.total.valueAsNumber*100);
    const data=b ? {id:b.id,version:b.version,amount:total,date:issued,reference,file} :
      {supplier:f.supplier.value,contact:f.contact.value,reference,issued,due:f.due.value,total,category:f.category.value,file};
    form.querySelector("fieldset").disabled=$("bill-close").disabled=saving=true;
    message("Saving…");
    try {
      const saved=await api(b?"credit":"create",data);
      if (current!==ticket) return;
      clear();
      history.open=true;
      filter.value=search.value=supplier.value="";
      update(saved);
      show(saved);
      say("");
    } catch (err) {
      if (current===ticket) {
        message(err.message,true);
        $("bill-feedback").scrollIntoView({block:"center"});
      }
    } finally {
      if(current===ticket) $("bill-close").disabled=form.querySelector("fieldset").disabled=saving=false;
    }
  };
  async function original(id,creditId) {
    const result=await api("original",{id,creditId});
    return Uint8Array.from(atob(result.data),c=>c.charCodeAt(0));
  }
  function download(b,c) {
    detail.close();
    run(async()=>{
      const data=await original(b.id,c?.id);
      const name=(c||b).reference.replace(/[^a-z0-9_-]/gi,"_");
      saveFile("Supplier-"+name+"."+(c||b).file.ext,new Blob([data]));
    },"Original downloaded.");
  }
  async function undo(b,c) {
    if (!await confirmAction({title:c?"Void credit?":"Cancel bill?",action:c?"Void credit":"Cancel bill",danger:true,
      summary:{label:b.supplier,detail:(c||b).reference,value:money(c?c.amount:b.total)},
      message:c?"This restores the amount owed.":"This removes the amount owed. The record stays in bill history."})) return;
    detail.close();
    run(async()=>update(await api(c?"voidCredit":"cancel",{id:b.id,version:b.version,creditId:c?.id})),
      c?"Credit voided.":"Bill cancelled.");
  }
  $("bill-back").onclick=()=>detail.close();
  function show(b) {
    $("bill-name").textContent=b.supplier;
    info.replaceChildren(node("p",[b.reference,status(b),b.category,b.contact].filter(Boolean).join(" · ")),
      line("Gross total","Issued "+day(b.issued),money(b.total)));
    if (b.file) info.append(button("Download original",()=>download(b)));
    for (const c of b.credits) {
      const actions=node("div","");
      actions.className="row";
      if(c.file) actions.append(button("Download credit",()=>download(b,c)));
      if(!c.voidedAt) actions.append(button("Void credit",()=>undo(b,c)));
      info.append(line("Credit · "+c.reference,day(c.date)+(c.voidedAt?" · Voided":""),money(c.amount)),actions);
    }
    for (const r of book().entries.filter(r=>r.billId===b.id && !r.voidedAt)) {
      info.append(line("Payment",day(r.date)+(r.bankKey?" · Bank import":" · Manual"),money(r.amount)));
    }
    info.append(line("Outstanding","Due "+day(b.due),money(balance(b))));
    if (balance(b)) {
      const payment=button("Record payment",()=>{detail.close();pay(b);});
      payment.className="button primary";
      const actions=node("div","");
      actions.className="row";
      actions.append(button("Add credit note",()=>{detail.close();start(b);}));
      if(!b.paid && !b.credited) actions.append(button("Cancel bill",()=>undo(b)));
      info.append(payment,actions);
    }
    if (b.paid) info.append(node("small","To correct a payment, void its entry in the cashbook."));
    detail.showModal();
    detail.scrollTop=0;
  }
  return {reset,render,original};
}
