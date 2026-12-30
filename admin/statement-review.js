import { confirmAction } from "./confirmation.js?v=1";
import { reviewRows, reconcile, movement } from "./bank-review.js?v=1";

const $=id=>document.getElementById(id);
const value=id=>$(id).validity.valid && $(id).value!=="" ? Math.round($(id).valueAsNumber*100) : null;
const amount=n=>Number.isSafeInteger(n)?(n/100).toFixed(2):"";
const flow=(rows,money)=>{
  const sum=sign=>money(rows.reduce((n,r)=>n+Math.max(0,r.signed*sign),0));
  return [sum(1)+" in",sum(-1)+" out"];
};

export function setupReview({book,edit,api,run,paid,composing,populate,line,button,day,node,options,money,download}) {
  let rows=[],summary={},limit=10,results=[],view,version=0;
  const skipped=new Set(), outside=new Set();
  const card=$("book-review"),filter=$("bank-filter"),batch=$("batch-panel"),selectAll=$("batch-all");
  function closeBatch() {
    batch.close();
    selectAll.checked=selectAll.indeterminate=false;
    $("batch-rows").replaceChildren();
    $("batch-total").textContent="";
    $("batch-save").onclick=selectAll.onchange=null;
  }
  function clear() {
    version++;
    closeBatch();
    card.hidden=true;
    rows=[];
    results=[];
    view=null;
    summary={};
    limit=10;
    skipped.clear();
    outside.clear();
    $("bank-check").open=false;
    $("bank-start").value=$("bank-end").value="";
    for (const id of ["bank-range","bank-state","bank-flow","book-progress","bank-difference","bank-extra","book-preview","bank-filter"]) $(id).replaceChildren();
  }
  function start(data,meta) {
    clear();
    rows=data;
    summary=meta;
    card.hidden=false;
    $("bank-start").value=amount(meta.opening);
    $("bank-end").value=amount(meta.closing);
    $("bank-check").hidden=meta.incomingOnly;
    render();
    card.scrollIntoView({block:"start"});
  }
  function check() {
    const opening=value("bank-start"),closing=value("bank-end");
    view=reconcile(rows,book().entries,{...summary,opening,closing},outside);
    const {first,last,matched,extra,posted,extraNet,balanced,difference,reconciled}=view;
    $("bank-range").textContent=day(first)+" – "+day(last);
    const complete=reconciled && !summary.inconsistent;
    $("bank-state").textContent=summary.incomingOnly?"Incoming only":complete?"Reconciled":
      summary.inconsistent || difference!==null && !balanced?"Check balances":matched.size===rows.length?"Check entries":"In review";
    $("bank-state").classList.toggle("complete",complete);
    $("bank-flow").replaceChildren(...flow(rows,money).slice(0,summary.incomingOnly?1:2).map(s=>node("span",s)));
    $("bank-progress").max=rows.length;
    $("bank-progress").value=matched.size;
    $("book-progress").textContent=matched.size+" of "+rows.length+" recorded"+
      (skipped.size?" · "+skipped.size+" skipped":"")+
      (!summary.incomingOnly && extra.length?" · "+extra.length+" other cashbook entries":"");
    $("bank-difference").textContent=summary.inconsistent?"The CSV running balances disagree. Check for missing rows or use the original PDF.":
      difference===null?"Enter both statement balances to reconcile this period.":
      "Cashbook closing balance "+money(opening+posted+extraNet)+" · Difference "+money(difference)+". "+
      (!balanced?"The statement rows don’t agree with the balances. Check the file.":
        !complete?"Resolve every payment and other cashbook entry, even if the difference is zero.":
        "All rows match. Check the dates and balances against the original.");
    const extras=$("bank-extra");
    extras.replaceChildren();
    if (extra.length) extras.append(node("p","Other cashbook entries on these dates. Link matching payments in Review. Exclude cash or other accounts for this check only."));
    for (const e of extra) {
      const item=line(e.description,day(e.date),money(movement(e)));
      item.append(button("Outside statement",()=>{outside.add(e.id);check();}));
      extras.append(item);
    }
    if (outside.size) extras.append(button("Restore excluded entries ("+outside.size+")",()=>{outside.clear();check();}));
  }
  $("bank-start").oninput=$("bank-end").oninput=check;
  $("bank-report").onclick=()=>{
    const {first,last,incoming,outgoing,difference,matched,extra}=view;
    download("WG-reconciliation-"+first+"-"+last,[
      ["Statement check",first,last,$("bank-state").textContent],
      ["Opening GBP",value("bank-start")??""],["In GBP",incoming],["Out GBP",outgoing],
      ["Closing GBP",value("bank-end")??""],["Difference GBP",difference??""],
      ["Date","Description","Amount GBP","Status","Cashbook entry"],
      ...rows.map(r=>[r.date,r.description,r.signed,matched.has(r.key)?"Recorded":skipped.has(r.key)?"Skipped":"Unresolved",
        book().entries.find(e=>e.bankKey===r.key && !e.voidedAt)?.id||""]),
      ...[...extra,...book().entries.filter(e=>outside.has(e.id))].map(e=>[e.date,e.description,movement(e),
        outside.has(e.id)?"Outside statement":"Unmatched cashbook",e.id])
    ]);
  };
  function render() {
    if (card.hidden) return;
    check();
    const imported=new Set(book().imported);
    const remaining=rows.filter(r=>!view.matched.has(r.key));
    results=reviewRows(remaining,book());
    const groups={all:[],ready:[],check:[],skip:[]};
    for (const result of results) {
      const key=result.bank.key;
      result.blocked=imported.has(key);
      if (result.blocked) result.ready=false;
      if (skipped.has(key)) groups.skip.push(result);
      else {
        groups.all.push(result);
        groups[result.ready?"ready":"check"].push(result);
      }
    }
    const previous=filter.value;
    options(filter,[["all","To review"],["check","Needs attention"],["ready","Matched"],["skip","Skipped"]]
      .map(([key,title])=>[key,title+" ("+groups[key].length+")"]));
    if (groups[previous]?.length) filter.value=previous;
    else if (!groups.all.length && groups.skip.length) filter.value="skip";
    const chosen=groups[filter.value];
    const list=$("book-preview");
    list.replaceChildren();
    const bulk=$("bank-bulk");
    bulk.hidden=!groups.ready.length || !book().bankReview;
    bulk.textContent="Review matches ("+groups.ready.length+")";
    for (const result of chosen.slice(0,limit)) {
      const {bank,ready,label,duplicate,category,manual,blocked}=result;
      const flag=blocked?"Voided import · Check the correction in the cashbook":manual.length?"Possible duplicate · Link existing payment":
        duplicate?"Possible duplicate":label?(ready?"Matched · ":"Suggested · ")+label:
        category?"Previous category · "+category:"Unmatched";
      const item=line(bank.description,day(bank.date)+(bank.page?" · Page "+bank.page:"")+" · "+flag,money(bank.signed));
      item.classList.toggle("positive",bank.signed>0);
      if (blocked || duplicate) item.querySelector("small").className="warning";
      if (skipped.has(bank.key)) item.append(button("Restore",()=>{skipped.delete(bank.key);render();}));
      else {
        item.append(button("Skip",()=>{skipped.add(bank.key);render();}));
        if (!blocked) item.append(button("Review",()=>edit(bank,null,result)));
      }
      list.append(item);
    }
    $("review-more").hidden=limit>=chosen.length;
    if (!remaining.length) list.append(node("p","All statement payments are recorded."));
  }
  filter.onchange=()=>{limit=10;render();};
  $("review-more").onclick=()=>{limit+=10;render();};
  $("batch-close").onclick=closeBatch;
  batch.oncancel=e=>{e.preventDefault();closeBatch();};
  $("bank-bulk").onclick=()=>{
    const active=version;
    const eligible=results.filter(r=>r.ready && !skipped.has(r.bank.key)).slice(0,25);
    const selected=new Set();
    const controls=[];
    function total() {
      const entries=[...selected].map(r=>r.bank);
      $("batch-total").textContent=flow(entries,money).join(" · ");
      $("batch-save").disabled=!selected.size;
      $("batch-save").textContent="Approve selected ("+selected.size+")";
      selectAll.checked=selected.size===eligible.length;
      selectAll.indeterminate=!!selected.size && !selectAll.checked;
    }
    for (const result of eligible) {
      const label=node("label","");
      const input=node("input","");
      input.type="checkbox";
      input.onchange=()=>{if(input.checked) selected.add(result); else selected.delete(result);total();};
      controls.push(input);
      const {bank}=result;
      label.append(input,line(result.label,day(bank.date)+" · "+bank.description,money(bank.signed)));
      $("batch-rows").append(label);
    }
    selectAll.onchange=()=>{
      const checked=selectAll.checked;
      controls.forEach(c=>{c.checked=checked;c.onchange();});
    };
    $("batch-save").onclick=async()=>{
      const entries=[...selected].map(r=>r.entry);
      if (!entries.length || !await confirmAction({title:"Record these payments?",action:"Record payments",
        summary:{label:entries.length+" matched payments",detail:$("batch-total").textContent},
        message:"This updates all selected balances and posts the payments to the cashbook."}) || active!==version) return;
      closeBatch();
      await run(async()=>{
        if(entries.some(e=>e.invoiceId && composing(e.invoiceId))) throw Error("Close the related invoice email first.");
        const result=await api("approveBank",{entries});
        result.invoices.forEach(paid);
        populate(await api("books").catch(()=>{throw Error("Payments recorded. Refresh Finance to see the changes.");}));
      },entries.length+" payments recorded.");
    };
    total();
    batch.showModal();
    batch.scrollTop=0;
  };
  return {start,clear,render};
}
