const test = require("node:test");
const assert = require("node:assert/strict");
const reader = import("../admin/statement-pdf.js");
const data = import("../admin/book-data.js");

function page(rows,reverse=false) {
  const items=[];
  const add=(str,x,y)=>{ if (str) items.push({str,width:str.length*5,transform:[10,0,0,10,x,y]}); };
  const labels=["Date","Description","£ Out","£ In","£ Balance"];
  [labels,...rows].forEach(([date,desc,out,income,bal],i)=>{
    const y=690-14*i;
    add(date,20,y);
    add(desc,94,y);
    for (const [j,str] of (reverse?[income,out,bal]:[out,income,bal]).entries()) {
      if (str) add(str,360+j*90-str.length*5,y);
    }
  });
  return items.reverse();
}

test("PDF rows survive page breaks and column order, ignore balances and match CSV keys",async()=>{
  const {parsePages}=await reader;
  const {identify,parseStatement}=await data;
  const pages=[page([
    ["2025"],["30 Dec","Balance from statement 12",,, "100.00"],
    ["31 Dec","Transfer",,"1,000.50","1,100.50"],
    ["","WG-0002"],
    ["","Fabric","£40.25",,"1,060.25"]
  ]),page([
    ["2026"],["","Balance brought forward",,,"1,060.25"],
    ["2 Jan","Total Fuel","60.25",,"1,000.00"],
    ["3 Jan","Closing balance",,,"1,000.00"]
  ],true)];
  const rows=parsePages(pages);
  assert.deepEqual(rows.map(r=>[r.date,r.description,r.signed,r.page]),[
    ["2025-12-31","Transfer WG-0002",100050,1],
    ["2025-12-31","Fabric",-4025,1],["2026-01-02","Total Fuel",-6025,2]
  ]);
  const csv=parseStatement("Date,Description,Amount\n31/12/2025,Transfer WG-0002,1000.50");
  assert.equal((await identify(rows))[0].key,(await identify(csv))[0].key);
});

test("PDF short dates require a year and allow a December to January statement",async()=>{
  const {parsePages}=await reader;
  const pages=[page([["30 Dec","Cleaning","5.00"],["02 Jan","Refund",,"2.50"]])];
  assert.throws(()=>parsePages(pages),/statement end month/);
  assert.deepEqual(parsePages(pages,"2026-01").map(r=>r.date),["2025-12-30","2026-01-02"]);
  assert.throws(()=>parsePages([page([["31 Feb","Sale",,"1.25"]])],"2026-02"),/page 1/);
});

test("unsupported layouts, inconsistent balances and ambiguous directions stop the import",async()=>{
  const {parsePages}=await reader;
  assert.throws(()=>parsePages([[]]),/columns/);
  for (const row of [
    ["02 Mar","Expense","9.00",,"95.00"],["02 Mar","Deposit","2.00","5.00"],
    ["02 Mar","Expense","5.00","", "95,00"],["02 Mar","No amount"],
    ["","Missing date","10.00"],["02 Mar","Invalid credit",,"-10.00"]
  ]) {
    assert.throws(()=>parsePages([page([["2026"],["","Opening balance",,,"100.00"],row])]),/page 1/);
  }
});

test("separately drawn glyphs, right sidebar and page carry-over do not pollute rows",async()=>{
  function glyphs(rows) {
    const items=page(rows);
    return items.flatMap(t=>Array.from(t.str,(str,j)=>({
      str,width:5,transform:[10,0,0,10,t.transform[4]+j*5,t.transform[5]]
    }))).concat([
      {str:"Account balance",width:80,transform:[10,0,0,10,600,676]},
      {str:"9,999.99",width:45,transform:[10,0,0,10,600,662]}
    ]);
  }
  const {parsePages}=await reader;
  const rows=parsePages([glyphs([
    ["2025","Balance from statement 01",,,"50.00"],
    ["15 Feb","Contactless Payment","5.40"],
    ["","Local market"],
    ["","Effective Date 14 Feb 2025"],
    ["","Online purchase","10.50",,"34.10"],
    ["","10.50000GBP at 1.0000"]
  ]),glyphs([
    ["2025","",,,"34.10"],
    ["16 Feb","Transfer",,"4.00","38.10"]
  ])]);
  assert.deepEqual(rows.map(r=>[r.date,r.description,r.signed]),[
    ["2025-02-15","Contactless Payment Local market",-540],
    ["2025-02-15","Online purchase",-1050],
    ["2025-02-16","Transfer",400]
  ]);
});
