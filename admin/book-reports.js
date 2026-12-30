import { totals } from "./book-data.js?v=3";

// Self-employment section of HMRC's Quarterly Update Direction. Studio labels
// are suggestions for review. No capital allowances or private-use adjustments.
export const headings = [
  "Turnover", "Other business income", "Cost of goods bought for resale or goods used",
  "Construction industry — payments to subcontractors", "Wages, salaries, and other staff costs",
  "Car, van, and travel expenses", "Rent, rates, power, and insurance costs",
  "Repairs and maintenance of property and equipment", "Phone, fax, stationery, and other office costs",
  "Advertising", "Business entertainment costs", "Interest on bank and other loans",
  "Bank, credit card and other financial charges", "Accountancy, legal and other professional fees",
  "Other business expenses"
];
const mapping = new Map([
  ["Sales",0],["Sales returns",0],["Other income",1],["Fabric & materials",2],
  ["Travel",5],["Studio rent",6],["Utilities",6],["Insurance",6],["Repairs",7],
  ["Postage",8],["Software",8],["Marketing",9],["Bank charges",12],["Professional fees",13],
  ["Tools & equipment",14],["Subcontractors",14],["Other costs",14]
]);
const movement = row => row.debit === "Cash & bank" ? row.amount : -row.amount;
const inYear = (date,first,last) => date >= first && date <= last;
const time = ms => ms ? new Date(ms).toISOString() : "";
const total = array => array.reduce((a,b)=>a+b,0);
const source = r => r.bankKey ? "Bank import" : r.kind === "invoice" ? "Invoice" : "Manual";

function supplierReports(book,first,cut,originals) {
  const bills=[["Supplier","Reference","Issued","Due","Category","Gross GBP","Paid GBP","Credit GBP","Outstanding GBP","Status","Payment IDs","Original"]];
  const credits=[["Supplier","Bill","Credit reference","Date","Credit GBP","Status","Original"]];
  function attachment(b,c) {
    const item=c || b;
    if (!item.file) return "";
    const name=(b.supplier+"-"+item.reference).replace(/[^a-zA-Z0-9_-]+/g,"_").slice(0,80);
    const path="Supplier bills/"+name+"-"+(c?.id || b.id).slice(0,16)+"."+item.file.ext;
    originals.push({path,id:b.id,creditId:c?.id});
    return path;
  }
  for (const b of book.bills || []) {
    if (b.issued>cut) continue;
    const payments=book.entries.filter(r=>r.billId===b.id && !r.voidedAt);
    if (total(payments.map(r=>r.amount))!==b.paid) throw Error("Bill payments changed. Refresh and retry.");
    const byCut=payments.filter(r=>r.date<=cut);
    const notes=b.credits.filter(c=>c.date<=cut);
    const paid=total(byCut.map(r=>r.amount)), credited=total(notes.filter(c=>!c.voidedAt).map(c=>c.amount));
    const outstanding=b.cancelledAt?0:b.total-paid-credited;
    if (b.issued<first && !outstanding && ![...notes,...byCut].some(r=>r.date>=first)) continue;
    bills.push([b.supplier,b.reference,b.issued,b.due,b.category,b.total,paid,credited,outstanding,
      b.cancelledAt?"Cancelled":!outstanding?"Settled":paid?"Part paid":"Unpaid",
      byCut.map(r=>r.id).join(", "),attachment(b)]);
    for (const c of notes) credits.push([b.supplier,b.reference,c.reference,c.date,c.amount,
      c.voidedAt?"Voided":"Active",attachment(b,c)]);
  }
  return bills.length>1 ? {"Supplier bills":bills,"Supplier credits":credits} : {};
}

export function buildReports(book, invoices, year, originals=[]) {
  const first = year+"-04-06", last = (year+1)+"-04-05";
  const ends = [year+"-07-05", year+"-10-05", (year+1)+"-01-05", last];
  const cut = book.today < last ? book.today : last;
  const records = book.entries.filter(r => inYear(r.date,first,cut)).sort((a,b)=>a.date.localeCompare(b.date));
  const active = records.filter(r=>!r.voidedAt);
  const {income, expenses, profit, disallowed, categories} = totals(active);
  const journal = [["Date","Reference","Description","Account","Debit GBP","Credit GBP"]];
  const ledger = [["Date","Description","Category","Suggested tax category","Money in GBP","Money out GBP","Source","Reference"]];
  const adjustments = [["Date","Description","Category","Amount GBP","Reason for review","Reference"]];
  const voids = [["Date","Description","Category","Amount GBP","Voided at UTC","Reference"]];
  const accounts = new Map();
  const quarterly = ends.map(()=>headings.map(()=>0));
  for (const row of records) {
    const {date, amount, id, description, category, debit, credit} = row;
    if (row.voidedAt) {
      voids.push([date,description,category,amount,time(row.voidedAt),id]);
      continue;
    }
    const index = mapping.get(category);
    const signed = movement(row);
    ledger.push([date, description, category, headings[index] ?? (row.kind==="disallowed"?"Non-deductible":"Outside profit"), Math.max(signed,0),
      Math.max(-signed,0), source(row), id]);
    if (row.receipt) originals.push({path:"Receipts/"+row.id+"."+row.receipt,entryId:row.id});
    if (["expense","disallowed"].includes(row.kind) && !row.receipt &&
        !(row.billId && book.bills?.some(b=>b.id===row.billId && b.file))) {
      adjustments.push([date,description,category,amount,"Receipt missing from studio",id]);
    }
    if (row.kind==="disallowed") {
      adjustments.push([date,description,category,amount,"Excluded from tax deductions",id]);
    } else if (index !== undefined) {
      ends.forEach((end,i) => {
        if (date <= end) quarterly[i][index] += index < 2 ? signed : -signed;
      });
      if (index === 14 || ["Travel","Postage","Software","Marketing","Utilities"].includes(category)) {
        adjustments.push([date,description,category,amount,"Check category, business share and allowable cost",id]);
      }
    } else if (!["drawings","capital","transferIn","transferOut"].includes(row.kind)) {
      throw Error("Unmapped business category. Review your records before exporting.");
    }
    journal.push([date,id,description,debit,amount,0],[date,id,description,credit,0,amount]);
    accounts.set(debit,(accounts.get(debit) || 0)+amount);
    accounts.set(credit,(accounts.get(credit) || 0)-amount);
  }
  const trial = [["Account","Debit GBP","Credit GBP"]];
  for (const [account, balance] of accounts) trial.push([account,Math.max(balance,0),Math.max(-balance,0)]);
  const debit = total(trial.slice(1).map(r=>r[1])), credit = total(trial.slice(1).map(r=>r[2]));
  if (debit !== credit || total(quarterly[3].slice(0,2)) !== income || total(quarterly[3].slice(2)) !== expenses-disallowed) {
    throw Error("Report totals do not agree. Refresh Finance and retry.");
  }
  trial.push(["Total movement",debit,credit]);

  const sales = [["Invoice","Client","Issue date","Due date","Invoice GBP","Received by cut-off GBP","Outstanding GBP","Status at cut-off"]];
  const items = [["Invoice","Description","Quantity","Unit price GBP","Line total GBP"]];
  const payments = [["Invoice","Date","Method","Amount GBP","Status","Recorded UTC","Voided UTC","Reference"]];
  const expected = new Map(records.filter(r=>r.kind==="invoice").map(r=>[r.id,r]));
  for (const invoice of invoices) {
    if (invoice.status !== "sent") continue;
    const receipts = invoice.payments || [];
    const received = total(receipts.filter(p=>!p.voidedAt && p.date<=cut).map(p=>p.amount));
    const activity = receipts.filter(p=>inYear(p.date,first,cut));
    for (const p of activity) {
      const id = invoice.id + "/" + p.id;
      const row = expected.get(id);
      if (!row || row.amount !== p.amount || row.date !== p.date || row.voidedAt !== p.voidedAt) {
        throw Error("Payments changed during export. Please try again.");
      }
      expected.delete(id);
      payments.push([invoice.number,p.date,p.method,p.amount,p.voidedAt?"Voided":"Active",time(p.recordedAt),time(p.voidedAt),id]);
    }
    if (!activity.length && (invoice.issued>cut || (invoice.issued<first && received>=invoice.total))) continue;
    const due = invoice.total-received;
    sales.push([invoice.number,invoice.client,invoice.issued,invoice.due,invoice.total,received,due,
      invoice.issued>cut?"Advance":!due?"Paid":received?"Part paid":"Unpaid"]);
    for (const item of invoice.items) items.push([invoice.number,item.description,item.quantity,item.price,item.amount]);
  }
  if (expected.size) throw Error("Invoice history is incomplete. Please try again.");
  const columns = ["Start date","Period end",...headings];
  const mtd = [columns];
  const schedule = [["Start date","Period end","Status","Income GBP","Expenses GBP","Profit GBP"]];
  ends.forEach((end,i) => {
    const values = quarterly[i];
    const revenue = total(values.slice(0,2)), costs = total(values.slice(2));
    const closed = end <= book.today;
    const status = closed ? "Period ended" : i > 0 && ends[i-1] >= book.today ? "Future" : "In progress";
    schedule.push([first,end,status,...(status === "Future" ? ["","",""] : [revenue,costs,revenue-costs])]);
    if (closed) mtd.push([first,end,...values]);
  });
  const yearFigures = headings.map((key,i) => [key,quarterly[3][i]]);
  return {
    "Start here": [["Wear Glasgow","Sole trader bookkeeping"],["From",first],["Through",cut],
      ["Tax year ends",last],["Basis","Cash basis · GBP · No VAT split"],
      ["Scope","Studio records only. Keep your original receipts and statements."],
      ["Self Assessment","Review categories, private use, allowable costs and any tax adjustments."],
      ["MTD","Standard 6 April periods only. Import via compatible software. No submission has been made."],
      ["Quarterly amounts","Cumulative from 6 April. Do not add the rows together."],
      ["Trial balance","Movement only. No opening balances. Cash and bank are combined."],
      ["Invoices","Sent invoices issued, outstanding or paid in this period. Excludes drafts."],
      ["Supplier bills","Balances at cut-off. Only payments affect expenses. Original files are optional in ZIP exports."],
      ["Corrections","Voids excluded from totals. Reports reflect current corrections."],
      ["Privacy","Contains business and customer data. Store and transfer securely."]],
    "Self Assessment": [["Business figures before adjustments","GBP"],...yearFigures,
      ["Income after refunds",income],["Deductible expenses after refunds",expenses-disallowed],["Profit before further adjustments",profit+disallowed]],
    "Quarterly overview": schedule,
    "MTD cumulative": mtd,
    "Profit and loss": [["Studio category","GBP"],["Income after refunds",income],...[...categories],
      ["Total expenses",expenses],["Cash profit",profit]],
    "Cashbook": ledger, "Journal": journal, "Trial balance": trial, "Invoices": sales,
    "Invoice items": items, "Payments": payments, "Voids": voids, "Review": adjustments,
    ...supplierReports(book,first,cut,originals)
  };
}
