import { confirmAction } from "./confirmation.js?v=1";
import { labels, scanner } from "./stock-qr.js?v=2";

const categories = ["Fabric","Thread","Fastenings","Trim","Packaging","Other"];
const units = {m:"Metres", each:"Individual", reel:"Reels", pack:"Packs", pair:"Pairs", roll:"Rolls"};
const names = {create:"Added", edit:"Edited", count:"Counted", receive:"Received", use:"Used", return:"Returned", archive:"Archived", restore:"Restored"};
const money = n => (n/100).toLocaleString("en-GB",{style:"currency",currency:"GBP"});
const date = ms => new Date(ms).toLocaleDateString("en-GB",{timeZone:"Europe/London",day:"numeric",month:"short",year:"numeric"});
const value = r => Math.round(r.quantity*r.cost/100);
const low = r => r.quantity <= r.minimum;
const ref = ({id,version}) => ({id,version});
const amount = (row, n=row.quantity) => n/100 + " " + (row.unit==="m" ? "m" : row.unit==="each" ? "pcs" :
  row.unit + (Math.abs(n)===100 ? "" : "s"));
const scaled = input => Math.round(Number(input.value)*100);

function csv(rows) {
  const data = [["Code","Item","Category","Location","Supplier","Unit","On hand","Reorder at","Unit cost GBP","Stock value GBP","Last counted","Status"]];
  for (const r of rows) data.push([r.id,r.name,r.category,r.location,r.supplier,r.unit,r.quantity/100,r.minimum/100,
    r.cost === null ? "" : r.cost/100, r.cost === null ? "" : value(r)/100,date(r.countedAt),
    r.archived ? "Archived" : low(r) ? "Reorder" : "In stock"]);
  const cell = x => '"' + (/^\s*[=+@-]/.test(x) ? "'" : "") + String(x).replaceAll('"','""') + '"';
  const text = data.map(row=>row.map(cell).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\ufeff",text],{type:"text/csv;charset=utf-8"}));
  link.download = "Wear-Glasgow-stock-" + new Date().toISOString().slice(0,10) + ".csv";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

export function setupStock({request,run,say,node}) {
  const $ = name => document.getElementById("stock-"+name);
  const api = (name,data={}) => request(name,data,"studioStock");
  const search = $("search"), filter = $("state"), category = $("category");
  const modal = $("modal"), content = $("content"), camera = scanner();
  let items = new Map(), shown = [], dirty = false, turn = 0;
  const button = (label,click,style="button") => {
    const el = node("button",label,style);
    el.type = "button";
    el.onclick = click;
    return el;
  };
  for (const name of categories) category.add(new Option(name));
  function clear() { search.value = category.value = filter.value = ""; }
  function render() {
    const all = [...items.values()], active = all.filter(r=>!r.archived);
    $("all").querySelector("strong").textContent = active.length;
    $("low").querySelector("strong").textContent = active.filter(low).length;
    $("value").textContent = money(active.reduce((sum,r)=>sum+value(r),0));
    const missing = active.filter(r=>r.cost === null && r.quantity).length;
    $("missing").textContent = missing ? "Stock value excludes " + missing + (missing===1 ? " item" : " items") + " without a cost." : "";
    const q = search.value.trim().toLowerCase();
    shown = all.filter(r=>r.archived === (filter.value==="archived") &&
      (filter.value !== "low" || low(r)) && (filter.value !== "out" || !r.quantity) &&
      (!category.value || r.category === category.value) &&
      [r.name,r.location,r.category,r.id,r.supplier].some(v=>v.toLowerCase().includes(q)))
      .sort((a,b)=>a.name.localeCompare(b.name,"en",{numeric:true}));
    const list = $("rows");
    list.replaceChildren();
    $("count").disabled = !shown.length || filter.value==="archived";
    $("labels").disabled = $("export").disabled = !shown.length;
    if (!shown.length) {
      const empty = node("div","","stock-empty");
      empty.append(node("h2",all.length ? "No matching items" : "Start with one material"));
      if (all.length) empty.append(button("Clear filters",()=>{clear();render();},"plain"));
      else empty.append(node("p","Add a fabric, fastening or supply to create its first QR label.","note"),
        button("+ Add item",()=>edit(),"button primary"));
      list.append(empty);
    }
    for (const r of shown) {
      const row = button("",()=>detail(r),"stock-row");
      const name = node("span","");
      name.append(node("strong",r.name),node("small",[r.category,r.location].filter(Boolean).join(" · ")));
      const cost = node("span",r.cost === null ? "Unpriced" : money(value(r)),"stock-cost");
      cost.append(node("small",r.cost === null ? r.unit : money(r.cost)+" / "+r.unit));
      const qty = node("span","","stock-qty");
      qty.append(node("strong",amount(r)), node("small",r.archived ? "Archived" : !r.quantity ? "Out of stock" :
        low(r) ? "Reorder" : "In stock", low(r) && !r.archived ? "stock-warn" : ""));
      row.append(name,node("span",r.id,"stock-code"),cost,qty,node("span","›","stock-arrow"));
      list.append(row);
    }
  }
  async function populate(page) {
    const all = new Map();
    for (;;) {
      for (const row of page.items) all.set(row.id,row);
      if (!page.next) break;
      page = await api("list",{after:page.next});
    }
    items = all;
    render();
  }
  function leave() {
    turn++;
    camera.close();
    modal.close();
    modal.inert = dirty = false;
    content.replaceChildren();
    $("heading").textContent = $("error").textContent = "";
    document.getElementById("stock-sheet")?.remove();
  }
  function reset() {
    leave();
    items.clear();
    clear();
    render();
  }
  async function cancel() {
    if (modal.inert) return;
    if (dirty && !await confirmAction({title:"Discard changes?",message:"Your unsaved stock changes will be lost.",
      action:"Discard",cancel:"Keep editing",danger:true})) return;
    leave();
  }
  $("close").onclick = cancel;
  modal.oncancel = e => { e.preventDefault(); cancel(); };
  window.addEventListener("beforeunload",e=>{ if (dirty) { e.preventDefault(); e.returnValue=""; } });
  function show(title) {
    turn++;
    dirty = false;
    $("heading").textContent = title;
    $("error").textContent = "";
    content.replaceChildren();
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    return turn;
  }
  function formFor(submit) {
    const form = node("form","");
    form.autocomplete = "off";
    form.oninput = ()=>{ dirty = true; };
    form.onsubmit = e=>{ e.preventDefault(); submit(); };
    content.append(form);
    return form;
  }
  function input(root,label,name,type="text",initial="") {
    const wrap = node("label",label);
    const field = node(type==="select" ? "select" : "input","");
    field.name = name;
    if (type!=="select") {
      field.type = type;
      field.value = initial;
      if (type==="number") {
        field.inputMode = "decimal";
        field.min = "0";
        field.max = "999999.99";
        field.step = "0.01";
      } else field.maxLength = 100;
    }
    wrap.append(field);
    root.append(wrap);
    return field;
  }
  function submitButton(form,label) {
    const b = node("button",label,"button primary");
    b.type = "submit";
    form.append(b);
    return b;
  }
  async function save(action,data) {
    if (modal.inert) return;
    const current = turn;
    modal.inert = true;
    $("error").textContent = "Saving…";
    try {
      const result = await api(action,data);
      if (turn!==current) return;
      for (const row of result.items) items.set(row.id,row);
      if (action==="create" || action==="restore") clear();
      render();
      leave();
      if (action==="create") detail(result.items[0]);
      say(action==="count" ? "Stocktake saved for " + result.items.length + (result.items.length===1?" item.":" items.") : "Stock saved.");
    } catch (error) {
      if (turn===current) {
        modal.inert = false;
        $("error").textContent = error.message;
        $("error").scrollIntoView({block:"nearest"});
      }
    }
  }
  function edit(r) {
    show(r ? "Edit item" : "Add stock item");
    const id = r?.id || "WG-" + crypto.randomUUID().slice(0,8).toUpperCase();
    const form = formFor(()=>{
      const data = {id,name:name.value,category:group.value,unit:unit.value,location:place.value,supplier:supplier.value,
        minimum:scaled(min),cost:cost.value==="" ? null : scaled(cost)};
      if (r) data.version = r.version;
      else data.quantity = scaled(quantity);
      save(r ? "edit" : "create",data);
    });
    const name = input(form,"Item name","name","text",r?.name);
    name.required = true;
    name.placeholder = "e.g. Navy linen · 150 cm wide";
    const pair = node("div","","pair");
    form.append(pair);
    const group = input(pair,"Category","category","select");
    for (const c of categories) group.add(new Option(c));
    const unit = input(pair,"Unit","unit","select");
    for (const [value,label] of Object.entries(units)) unit.add(new Option(label,value));
    if (r) { unit.value=r.unit; unit.disabled=true; group.value=r.category; }
    const quantity = r ? null : input(form,"Opening quantity","quantity","number","0");
    if (quantity) quantity.required = true;
    const amounts = node("div","","pair");
    form.append(amounts);
    const min = input(amounts,"Reorder at","minimum","number",(r?.minimum || 0)/100);
    const cost = input(amounts,"Unit cost (£)","cost","number",r?.cost != null ? (r.cost/100).toFixed(2) : "");
    cost.max = "99999.99";
    const place = input(form,"Location","location","text",r?.location);
    place.maxLength = 60;
    const supplier = input(form,"Supplier","supplier","text",r?.supplier);
    unit.onchange = () => {
      for (const el of [min,quantity].filter(Boolean)) el.step = unit.value==="m" ? "0.01" : "1";
    };
    unit.onchange();
    if (!r) form.append(node("p","Choose the unit carefully. It stays fixed for this item’s history.","note"));
    submitButton(form,r ? "Save details" : "Add item");
    name.focus();
  }
  function detail(r) {
    const current = show(r.name);
    content.append(node("p",[r.id,r.category,r.location].filter(Boolean).join(" · "),"note"));
    const info = node("div","","stock-info");
    info.append(node("strong",amount(r)),node("span",r.archived ? "Archived" : "Reorder at "+amount(r,r.minimum)));
    content.append(info,node("p",["Last counted "+date(r.countedAt),r.supplier,r.cost!==null ? money(r.cost)+" / "+r.unit : ""].filter(Boolean).join(" · "),"note"));
    const controls = node("div","","stock-commands");
    if (!r.archived) {
      controls.append(button("Use stock",()=>move(r,"use"),"button primary"),button("Receive",()=>move(r,"receive")),
        button("Count",()=>count([r])),button("Edit details",()=>edit(r)));
    }
    controls.append(button("QR label",()=>preview([r])));
    if (!r.quantity) controls.append(button(r.archived?"Restore":"Archive",()=>save(r.archived?"restore":"archive",ref(r)),"plain"));
    content.append(controls,node("h3","Recent activity"));
    const history = node("div","Loading…","stock-history");
    content.append(history);
    api("history",{id:r.id}).then(({events})=>{
      if (turn!==current) return;
      history.replaceChildren();
      for (const e of events) {
        const line = node("div","");
        line.append(node("strong",names[e.action]),node("span",amount(r,e.before)+" → "+amount(r,e.after)),
          node("small",[date(e.at),e.note].filter(Boolean).join(" · ")));
        history.append(line);
      }
    }).catch(error=>{history.textContent=error.message;});
  }
  function move(r,action) {
    show(action==="use" ? "Use stock" : "Receive stock");
    content.append(node("p",r.name+" · "+amount(r)+" on hand","note"));
    const form = formFor(()=>save(action,{...ref(r),quantity:scaled(q),note:note.value}));
    const q = input(form,"Quantity ("+r.unit+")","quantity","number");
    q.step = q.min = r.unit==="m" ? "0.01" : "1";
    q.max = (action==="use" ? r.quantity : 99999999-r.quantity)/100;
    q.required = true;
    const note = input(form,"Note or job reference","note");
    note.maxLength = 160;
    const next = node("p","","note");
    form.append(next);
    q.oninput = ()=>{next.textContent=q.value && q.validity.valid ?
      "New balance · "+amount(r,r.quantity+(action==="use"?-1:1)*scaled(q)) : "";};
    submitButton(form,action==="use" ? "Record use" : "Record delivery");
    q.focus();
  }
  function count(rows) {
    show("Stocktake");
    content.append(node("p","Enter actual quantities. Leave uncounted items blank. Save up to 200 at once.","note"));
    const fields = new Map();
    const form = formFor(async ()=>{
      const entries = [];
      let differences = 0;
      for (const r of rows) {
        const field = fields.get(r.id);
        if (field.value==="") continue;
        const quantity = scaled(field);
        entries.push({...ref(r),quantity});
        if (quantity!==r.quantity) differences++;
      }
      if (!entries.length || entries.length>200) {
        $("error").textContent = "Enter between 1 and 200 counts.";
        return;
      }
      if (await confirmAction({title:"Save stocktake?",message:entries.length+" counted · "+differences+
        " changed. Blank items will stay as they are.",action:"Save counts",cancel:"Review"}))
        save("count",{entries});
    });
    const header = node("div","","row stock-count-bar");
    const progress = node("strong","");
    header.append(progress,button("Scan QR",()=>camera.show((id,close)=>{
      const field = fields.get(id);
      if (!field) return "This item isn’t in the current stocktake. Check your filters.";
      close();
      field.focus();
      field.select();
      field.scrollIntoView({block:"center"});
    })));
    form.append(header);
    let counted = 0;
    const update = ()=>{progress.textContent=counted+" of "+rows.length+" counted";};
    update();
    for (const r of rows) {
      const row = node("label","","stock-count-row");
      const text = node("span",r.name);
      text.append(node("small",[r.location,r.id,amount(r)+" expected"].filter(Boolean).join(" · ")));
      const q = node("input","");
      Object.assign(q,{type:"number",inputMode:"decimal",min:"0",max:"999999.99",step:r.unit==="m"?"0.01":"1",placeholder:r.unit});
      q.setAttribute("aria-label","Count "+r.name);
      fields.set(r.id,q);
      const delta = node("small","");
      text.append(delta);
      let filled = false;
      q.oninput = ()=>{
        counted += Number(q.value!=="") - Number(filled);
        filled = q.value!=="";
        update();
        const difference = scaled(q)-r.quantity;
        delta.textContent = !filled || !q.validity.valid ? "" : difference ?
          "Difference "+(difference>0?"+":"")+amount(r,difference) : "Matches";
      };
      row.append(text,q);
      form.append(row);
    }
    submitButton(form,"Review counts");
  }
  async function preview(rows) {
    const current = show(rows.length===1 ? "QR label" : "QR labels");
    content.append(node("p","Print the labels shown and attach them to rolls, boxes or shelves.","note"));
    try {
      const tiles = await labels(rows);
      if (turn!==current) return;
      const print = button("Print labels",()=>{
        const sheet = node("div","");
        sheet.id = "stock-sheet";
        document.body.append(sheet);
        sheet.append(...tiles);
        const restore = ()=>{
          if (turn === current) content.append(...tiles);
          sheet.remove();
        };
        window.addEventListener("afterprint",restore,{once:true});
        window.print();
      },"button primary");
      content.append(print,...tiles);
    } catch { $("error").textContent="Couldn’t create labels. Please try again."; }
  }
  function open(id,close) {
    const r = items.get(id);
    if (!r) {
      const msg = "No matching stock item. Refresh Stock and check the code.";
      if (!close) say(msg,true);
      return msg;
    }
    close?.();
    detail(r);
  }
  search.oninput = category.onchange = filter.onchange = render;
  $("all").onclick = ()=>{clear();render();};
  $("low").onclick = ()=>{clear();filter.value="low";render();};
  $("refresh").onclick = ()=>run(async()=>populate(await api("list")),"Stock refreshed.");
  $("new").onclick = ()=>edit();
  $("scan").onclick = ()=>camera.show(open);
  $("count").onclick = ()=>count(shown);
  $("labels").onclick = ()=>preview(shown);
  $("export").onclick = ()=>csv(shown);
  return {populate,reset,leave,open};
}
