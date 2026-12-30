const test = require("node:test");
const assert = require("node:assert/strict");
const csv = import("../admin/book-data.js");
const reports = import("../admin/book-reports.js");
const files = import("../admin/book-files.js");

test("incoming-only preview excludes personal costs, handles Nationwide columns and quoted GBP", async () => {
  const {parseStatement,identify} = await csv;
  const example = '\uFEFFAccount Name:,Private\r\nDate,Transaction type,Description,Paid out,Paid in,Balance\r\n' +
    '5 Apr 2026,DD,Personal,£26.50,,0\r\n06/04/2026,Transfer,"WG-1234, test",,"£1,250.22",0';
  const incoming = parseStatement(example,true);
  assert.deepEqual(incoming,[{date:"2026-04-06",signed:125022,description:"WG-1234, test"}]);
  const full = parseStatement(example,false);
  assert.equal(full[0].signed,-2650);
  const [first,second] = await identify([...incoming,...incoming]);
  assert.notEqual(first.key,second.key);
  assert.equal(second.repeated,true);
  assert.equal((await identify(full))[1].key,first.key);
  assert.equal(parseStatement("Date,Description,Amount\n03/04/2026,Materials,-52.10",true).length,0);
});

test("rejects ambiguous and corrupted rows, never interprets formula text",async () => {
  const {parseStatement,asCSV} = await csv;
  for (const row of ["31/02/2026,Shop,5","27/12/2025,Shop,1.001","2026-05-06,Shop,1,200",
    '2026-05-06,"unclosed,100']) assert.throws(()=>parseStatement("Date,Description,Amount\n"+row));
  assert.throws(()=>parseStatement("Date,Description,Paid in,Paid out\n2026-01-01,Test,1,1"));
  assert.equal(asCSV([["=1+1","@bad",-101]]),'"\'=1+1","\'@bad",-1.01');
});

test("explicit invoice reference beats amount hints, ambiguous matches stay unresolved",async () => {
  const {suggestion} = await csv;
  const one = {number:"WG-0001",client:"Client A",balance:300};
  const two = {number:"WG-0002",client:"Client B",balance:150};
  const suggest = (description,signed=150) => suggestion({description,signed},[one,two]);
  assert.equal(suggest("WG 0001"),one);
  assert.equal(suggest("WG-0001 and WG-0002"),null);
  assert.equal(suggest("WG-0099"),null);
  assert.equal(suggest("WG-0001",500),null);
  assert.equal(suggest("Client B"),two);
  assert.equal(suggest("cash",-150),null);
});

test("UK year cutoff, refunds, equity movements and voids give balanced quarterly and annual books", async () => {
  const {taxYear} = await csv;
  assert.equal(taxYear("2026-04-05"),2025);
  assert.equal(taxYear("2026-04-06"),2026);
  const { buildReports } = await reports;
  const entries = [];
  function add(date,amount,kind,category,incoming=false,voidedAt=null) {
    entries.push({date,amount,kind,category,description:"Example & Co",id:String(entries.length),voidedAt,
      debit:incoming?"Cash & bank":category,credit:incoming?category:"Cash & bank"});
  }
  add("2026-04-05",555,"income","Sales",true);
  add("2026-04-06",3000,"income","Sales",true);
  add("2026-07-05",2000,"expense","Fabric & materials");
  add("2026-07-06",500,"rebate","Fabric & materials",true);
  add("2026-10-05",100,"drawings","Drawings");
  add("2026-10-06",300,"capital","Capital introduced",true);
  add("2027-01-05",999,"expense","Travel",false,1700000000000);
  add("2027-01-06",100,"refund","Sales returns");
  add("2027-04-05",300,"income","Other income",true);
  add("2027-04-06",500,"expense","Travel");
  const data = buildReports({entries,today:"2027-04-06"},[],2026);
  assert.equal(data["MTD cumulative"].length,5);
  assert.deepEqual(data["Quarterly overview"].slice(1).map(r=>r.at(-1)),[1000,1500,1500,1700]);
  assert.equal(data["Self Assessment"].at(-1)[1],1700);
  assert.equal(data.Journal.length,15);
  assert.equal(data.Voids.length,2);
  const trial = data["Trial balance"].at(-1);
  assert.equal(trial[1],trial[2]);
  const part = buildReports({entries,today:"2026-09-30"},[],2026);
  assert.equal(part["MTD cumulative"].length,2);
  const {archive} = await files;
  const {unzipSync,strFromU8} = await import("../admin/vendor/fflate-0.8.4.mjs");
  const zip = unzipSync(archive(data));
  assert.match(strFromU8(zip["Cashbook.csv"]),/Example & Co/);
  const excel=unzipSync(zip["Wear Glasgow.xlsx"]);
  assert.match(strFromU8(excel["xl/worksheets/sheet6.xml"]),/Example &amp; Co/);
});

test("export includes prior-year invoice payments once and stops on inconsistent reads",async()=>{
  const {buildReports}=await reports;
  const record={id:"i/3",date:"2026-04-10",amount:123,kind:"invoice",category:"Sales",description:"WG-0001",
    debit:"Cash & bank",credit:"Sales"};
  const book={entries:[record],today:"2027-02-01"};
  const invoice={id:"i",number:"WG-0001",status:"sent",issued:"2025-10-01",payments:[{id:3,amount:123,date:record.date}],total:150,items:[]};
  const data=buildReports(book,[invoice],2026);
  assert.equal(data.Invoices[1][6],27);
  assert.equal(data.Payments.length,2);
  assert.equal(data["Self Assessment"].at(-1)[1],123);
  assert.throws(()=>buildReports(book,[],2026));
});

test("supplier matches require an eligible open balance and a single suggestion",async()=>{
  const {payable,matchBill}=await import("../admin/bills.js");
  const bill={supplier:"Calico",reference:"CL-001",issued:"2025-06-01",total:8000,paid:2500,credited:500};
  const other={...bill,supplier:"Darn",reference:"DA-003"};
  const rows=[bill,other,{...bill,paid:7500},{...bill,cancelledAt:1},{...bill,issued:"2025-08-02"}];
  const bank={description:"Card",date:"2025-08-01",signed:-5000};
  assert.deepEqual(payable(rows,bank),[bill,other]);
  assert.equal(matchBill(rows,bank),undefined);
  assert.equal(matchBill(rows,{...bank,description:"Calico CL-001",signed:-2000}),bill);
  assert.equal(matchBill(rows,{...bank,description:"Darn",signed:-5001}),undefined);
  assert.equal(matchBill(rows,{...bank,description:"Darn",signed:5000}),undefined);
});

test("supplier exports include carryovers and dated credits, counting only actual payments",async()=>{
  const {buildReports}=await reports;
  const {archive}=await files;
  const {unzipSync}=await import("../admin/vendor/fflate-0.8.4.mjs");
  const file={ext:"pdf"};
  const bill={supplier:"../Fabric",reference:"A/35",id:"b",issued:"2025-11-15",due:"2026-03-01",
    category:"Fabric & materials",total:9000,paid:6000,credits:[
      {date:"2026-04-07",amount:1200,reference:"CN1",id:"c",file},
      {date:"2027-04-06",amount:1800,reference:"CN2",id:"d",file}],file};
  const row={billId:"b",date:"2026-06-01",amount:4500,kind:"expense",category:bill.category,
    description:"Fabric",id:"p",debit:bill.category,credit:"Cash & bank"};
  const book={bills:[bill],entries:[row,{...row,id:"p2",amount:1500,date:"2027-04-07"}],today:"2027-04-10"};
  const docs=[];
  const tables=buildReports(book,[],2026,docs);
  assert.deepEqual(tables["Supplier bills"][1].slice(5,11),[9000,4500,1200,3300,"Part paid","p"]);
  assert.equal(tables["Supplier credits"].length,2);
  assert.equal(tables["Self Assessment"].at(-1)[1],-4500);
  assert.equal(docs.length,2);
  assert.ok(docs.every(d=>!d.path.includes("..")));
  const bytes=new Uint8Array([1,2,3,255]);
  assert.deepEqual(unzipSync(archive(tables,{[docs[0].path]:bytes}))[docs[0].path],bytes);
  assert.throws(()=>buildReports({...book,entries:[row]},[],2026));
});
