import { scanner } from "./stock-qr.js?v=2";

const $ = id => document.getElementById(id);
const amount = (r,n=r.quantity) => (n/100) + " " + (r.unit==="each" ? "pcs" : r.unit);
const lineTotal = (r,price) => Math.round(r.quantity*price/100);

export function setupMaterials({request,node,api,apply,money}) {
  const modal = $("job-materials"), content = $("materials-content"), status = $("materials-status");
  const camera = scanner();
  let job, stock = new Map(), turn = 0;
  function button(label,click,style="plain") {
    const b = node("button",label,style);
    b.type = "button";
    b.onclick = click;
    return b;
  }
  function close() {
    turn++;
    camera.close();
    modal.close();
    modal.inert = false;
    content.replaceChildren();
    status.textContent = "";
    stock.clear();
    job = null;
  }
  $("materials-close").onclick = close;
  modal.oncancel = e=>{ e.preventDefault(); if (!modal.inert) close(); };
  async function open(row) {
    const ticket = ++turn;
    job = row;
    stock.clear();
    content.replaceChildren();
    status.textContent = "Loading stock…";
    if (!modal.open) modal.showModal();
    try {
      let after;
      do {
        const page = await request("list",{after},"studioStock");
        if (ticket!==turn) return;
        for (const item of page.items) stock.set(item.id,item);
        after = page.next;
      } while (after);
      status.textContent = "";
      render();
    } catch (error) {
      if (ticket===turn) status.textContent = error.message;
    }
  }
  async function save(action,data) {
    if (modal.inert) return;
    const ticket = turn;
    modal.inert = true;
    status.textContent = "Saving…";
    try {
      const saved = await api(action,{...data,id:job.id,version:job.version});
      if (ticket!==turn) return;
      const item = stock.get(data.stockId);
      if (action!=="priceMaterial") {
        item.quantity += action==="useMaterial" ? -data.quantity : data.quantity;
        item.version++;
      }
      job = saved;
      apply(saved);
      render();
      status.textContent = action==="useMaterial" ? "Deducted from stock." :
        action==="returnMaterial" ? "Returned to stock." : "Price saved. Stock unchanged.";
    } catch (error) {
      if (ticket===turn) status.textContent = error.message;
    } finally { if (ticket===turn) modal.inert = false; }
  }
  function number(form,label,name,max,step) {
    const wrap = node("label",label);
    const input = node("input","");
    Object.assign(input,{name,type:"number",min:"0",step,max,inputMode:"decimal"});
    wrap.append(input);
    form.append(wrap);
    return input;
  }
  function adjust(action,row) {
    const adding = action==="useMaterial", returning = action==="returnMaterial";
    const item = stock.get(adding ? row.id : row.stockId);
    status.textContent = "";
    const form = node("form","","materials-form");
    content.replaceChildren(node("strong",row.name),form);
    if (action!=="priceMaterial") {
      form.append(node("p",amount(item)+" in stock"+(returning ? " · "+amount(row)+" on this job" : ""),"note"));
    }
    let quantity, price;
    if (adding || returning) {
      const step = row.unit==="m" ? "0.01" : "1";
      quantity = number(form,(returning?"Return":"Use")+" quantity ("+row.unit+")","quantity",Math.min(row.quantity,999999)/100,step);
      quantity.min = step;
      quantity.required = true;
      if (returning) quantity.value = row.quantity/100;
    }
    if (!returning) {
      const unit = row.unit==="each" ? "item" : row.unit==="m" ? "metre" : row.unit;
      price = number(form,"Selling price per "+unit+" (£)","price","999999.99","0.01");
      price.placeholder = "Included in base quote";
      if (row.price) price.value = (row.price/100).toFixed(2);
      form.append(node("p","Leave blank to include in the base quote. A price here adds a separate invoice line.","note"));
    }
    const impact = node("div","","material-impact");
    const submit = node("button",adding ? "Add & deduct stock" : returning ? "Return to stock" : "Save price","button primary");
    submit.type = "submit";
    form.append(impact,submit,button("Back",render));
    function preview() {
      const qty = quantity ? Math.round(Number(quantity.value)*100) : row.quantity;
      const rate = price ? Math.round(Number(price.value)*100) : row.price;
      const charge = lineTotal({quantity:returning ? row.quantity-qty : qty},rate);
      const after = adding ? item.quantity-qty : returning ? item.quantity+qty : null;
      impact.textContent = (after!==null ? amount(item,after)+" left in stock · " : "") +
        (charge ? money(charge)+" on invoice" : "No extra charge");
      if (after<0) impact.textContent = "Not enough stock";
      return {qty,rate};
    }
    form.oninput = preview;
    form.onsubmit = e=>{
      e.preventDefault();
      const {qty,rate} = preview();
      save(action,{stockId:item?.id,stockVersion:item?.version,lineId:row.lineId,quantity:qty,price:rate || null});
    };
    preview();
    modal.scrollTop = 0;
    (quantity || price).focus();
  }
  function render() {
    status.textContent = "";
    const closed = ["cancelled","declined"].includes(job.decision);
    const rows = job.materials || [];
    content.replaceChildren(node("strong",job.name),node("p","Job "+job.id.slice(0,8).toUpperCase()+" · "+(job.title || job.source),"note"));
    const summary = node("div","","material-totals");
    const cost = rows.reduce((sum,r)=>sum+lineTotal(r,r.cost),0);
    const missing = rows.some(r=>r.cost===null);
    for (const [label,number] of [["Private cost",money(cost)+(missing?"*":"")],["Added to quote",money(job.extra || 0)],
      ["Job balance",money(job.total+(job.extra || 0)-job.deposit)]]) {
      const block = node("div",label);
      block.append(node("strong",number));
      summary.append(block);
    }
    content.append(summary);
    if (missing) content.append(node("p","* Excludes items without a purchase cost.","note"));
    if (job.invoiceNumber) content.append(node("p","Only unreviewed drafts update automatically. Check "+job.invoiceNumber+" after any changes.","note"));
    for (const r of rows) {
      const line = node("div","","material-line");
      const desc = node("div","");
      desc.append(node("strong",r.name),node("p",amount(r)+" · "+(r.price ? money(r.price)+" / "+r.unit+" · "+money(lineTotal(r,r.price)) : "Included"),"note"));
      const controls = node("div","","tools");
      if (!closed) controls.append(button("Price",()=>adjust("priceMaterial",r)));
      const item = stock.get(r.stockId);
      if (item && !item.archived) controls.append(button("Return",()=>adjust("returnMaterial",r)));
      else controls.append(node("small","Restore in Stock to return"));
      line.append(desc,controls);
      content.append(line);
    }
    modal.scrollTop = 0;
    if (closed) return;
    const heading = node("div","","row material-search");
    const search = node("input","");
    Object.assign(search,{type:"search",placeholder:"Find material or code"});
    search.setAttribute("aria-label","Search available stock");
    heading.append(node("h3","Add from stock"),button("Scan QR",()=>camera.show((id,done)=>{
      const item = stock.get(id);
      if (!item || item.archived || !item.quantity) return "This code is unavailable. Check Stock.";
      done();
      adjust("useMaterial",item);
    }),"button"));
    const results = node("div","","material-results");
    content.append(heading,search,results);
    search.oninput = ()=>{
      const q = search.value.trim().toLowerCase();
      const available = [...stock.values()].filter(r=>!r.archived && r.quantity &&
        [r.name,r.id,r.location,r.category].some(s=>s.toLowerCase().includes(q))).sort((a,b)=>a.name.localeCompare(b.name));
      results.replaceChildren();
      for (const r of available) {
        const item = button("",()=>adjust("useMaterial",r),"material-line");
        const desc = node("span","");
        desc.append(node("strong",r.name),node("small",[r.location,r.id].filter(Boolean).join(" · ")));
        item.append(desc,node("span",amount(r)+"  ＋"));
        results.append(item);
      }
      if (!available.length) results.append(node("p",q ? "No matching stock available." : "Add available items in Stock first.","note"));
    };
    search.oninput();
  }
  return {open,close};
}
