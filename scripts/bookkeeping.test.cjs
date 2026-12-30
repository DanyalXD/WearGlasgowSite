const test = require("node:test");
const assert = require("node:assert/strict");
const csv = import("../admin/book-data.js");
const reports = import("../admin/book-reports.js");
const files = import("../admin/book-files.js");

test("incoming-only preview excludes personal costs, handles Nationwide columns and quoted GBP", async () => {
  const {parseStatement,identify} = await csv;
  const example = '\uFEFFAccount Name:,Private\r\nDate,Transaction type,Description,Paid out,Paid in,Balance\r\n' +
    '5 Apr 2026,DD,Personal,£26.50,,0\r\n06/04/2026,Transfer,"WG-1234, test",,"£1,250.22",0';
  const incoming = parseStatement(example);
  assert.deepEqual(incoming,[{date:"2026-04-06",signed:125022,description:"WG-1234, test"}]);
  const full = parseStatement(example,false);
  assert.equal(full[0].signed,-2650);
  const [first,second] = await identify([...incoming,...incoming]);
  assert.notEqual(first.key,second.key);
  assert.equal(second.repeated,true);
  assert.equal((await identify(full))[1].key,first.key);
  assert.equal(parseStatement("Date,Description,Amount\n03/04/2026,Materials,-52.10").length,0);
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
