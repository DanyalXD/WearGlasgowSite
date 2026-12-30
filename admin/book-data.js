// This module works entirely on the device. Never upload the bank file or a list of candidates.
export const taxYear = date => Number(date.slice(0,4)) - (date.slice(5) < "04-06" ? 1 : 0);

export function totals(entries) {
  let income = 0, expenses = 0, disallowed = 0;
  const categories = new Map();
  for (const entry of entries) {
    if (entry.voidedAt) continue;
    const { kind, amount, category } = entry;
    if (kind === "income" || kind === "invoice") income += amount;
    if (kind === "refund") income -= amount;
    if (kind==="disallowed") disallowed+=amount;
    if (kind === "expense" || kind === "rebate" || kind==="disallowed") {
      const value = kind === "rebate" ? -amount : amount;
      expenses += value;
      categories.set(category, (categories.get(category) || 0) + value);
    }
  }
  return { income, expenses, disallowed, profit: income - expenses, categories };
}

function cells(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? "\n";
    if (c === '"') {
      if (quoted && text[i+1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (quoted || ![",","\r","\n"].includes(c)) cell += c;
    else {
      row.push(cell.trim());
      cell = "";
      if (c !== ",") {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    }
  }
  if (quoted) throw Error("Check the quotation marks in your CSV.");
  return rows;
}

export function ukDate(s) {
  const uk = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  const named = /^(\d{1,2})[ -]([a-z]+)[ -](\d{4})$/i.exec(s);
  if (named) {
    const month = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(named[2].slice(0,3).toLowerCase())+1;
    s = [named[3],String(month).padStart(2,"0"),named[1].padStart(2,"0")].join("-");
  }
  const date = uk ? [uk[3],uk[2].padStart(2,"0"),uk[1].padStart(2,"0")].join("-") : s;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10) !== date) return null;
  return date;
}
export function pence(input) {
  const value = input.replace(/£|\s/g,"");
  if (!value) return 0;
  if (!/^[+-]?(?:\d{1,8}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(value)) return NaN;
  return Math.round(Number(value.replaceAll(",","")) * 100);
}
function headers(row) {
  const names = row.map(field => field.toLowerCase().replace(/[^a-z]/g,"").replace(/gbp$/,""));
  const find = (...list) => names.findIndex(name => list.includes(name));
  return { balance:find("balance","runningbalance"), date: find("date","transactiondate"), description: find("description","details","transactiondescription","payee"),
    amount: find("amount","value","signedamount"), paidIn: find("paidin","moneyin","credit","income","in"),
    paidOut: find("paidout","moneyout","debit","expenses","expense","out"), reference: find("reference","paymentreference") };
}
export function parseStatement(text, incomingOnly = false, summary = {}) {
  const rows = cells(text.replace(/^\uFEFF/,""));
  let h;
  const start = rows.findIndex(row => {
    h = headers(row);
    return h.date >= 0 && h.description >= 0 && (h.amount >= 0 || (h.paidIn >= 0 && h.paidOut >= 0));
  });
  if (start < 0) throw Error("Use a CSV with Date, Description and either Amount or Paid in and Paid out.");
  if (h.amount >= 0 && (h.paidIn >= 0 || h.paidOut >= 0)) throw Error("Use one signed Amount column or separate paid in and out columns.");
  const result = rows.slice(start+1).map((r, i) => {
    const date = ukDate(r[h.date]);
    const incoming = pence(r[h.paidIn] || ""), outgoing = Math.abs(pence(r[h.paidOut] || ""));
    const signed = h.amount >= 0 ? pence(r[h.amount] || "") : incoming - outgoing;
    const description = [r[h.description],r[h.reference]].filter(Boolean).join(" ").replace(/\s+/g," ").trim();
    if (r.length !== rows[start].length || !date || !description || !Number.isSafeInteger(signed) ||
        !signed || Math.abs(signed) >= 10000000000 || incoming < 0 || (incoming && outgoing)) {
      throw Error("Check transaction " + (i+1) + " for the date, description and a single non-zero GBP amount.");
    }
    return { date, signed, description };
  });
  if (!result.length || result.length > 5000) throw Error("Select between 1 and 5,000 transactions.");
  if (h.balance>=0 && !incomingOnly) {
    const balances=rows.slice(start+1).map(row=>row[h.balance] ? pence(row[h.balance]) : NaN);
    const ordered=result.every((r,i)=>!i || result[i-1].date<=r.date);
    const reversed=result.every((r,i)=>!i || result[i-1].date>=r.date);
    if (balances.every(Number.isSafeInteger)) {
      if (ordered && result.every((r,i)=>!i || balances[i-1]+r.signed===balances[i])) {
        summary.opening=balances[0]-result[0].signed;
        summary.closing=balances.at(-1);
      } else if (reversed && result.every((r,i)=>i===result.length-1 || balances[i+1]+r.signed===balances[i])) {
        summary.opening=balances.at(-1)-result.at(-1).signed;
        summary.closing=balances[0];
      } else summary.inconsistent=true;
    }
  }
  return incomingOnly ? result.filter(row => row.signed > 0) : result;
}

export async function identify(rows) {
  // Exclude balances and statement ranges so overlapping exports are recognised.
  const counts = new Map(), encoder = new TextEncoder();
  return Promise.all(rows.map(async row => {
    const base = JSON.stringify([row.date, row.signed, row.description.toLowerCase()]);
    const n = counts.get(base) || 0;
    counts.set(base,n+1);
    const digest = await crypto.subtle.digest("SHA-256",encoder.encode(base + ":" + n));
    return { ...row, repeated: n > 0, key: [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,"0")).join("") };
  }));
}

export function suggestion(row, open) {
  if (row.signed <= 0) return null;
  const refs = [...row.description.toUpperCase().matchAll(/\bWG[ -]?(\d+)\b/g)];
  const possible = open.filter(inv => row.signed <= inv.balance);
  if (refs.length) {
    if (refs.length !== 1) return null;
    return possible.find(inv => Number(inv.number.slice(3)) === Number(refs[0][1])) || null;
  }
  const names = possible.filter(inv => inv.client.length >= 4 &&
    row.description.toLowerCase().includes(inv.client.toLowerCase()));
  const exact = possible.filter(inv => inv.balance === row.signed);
  if (names.length) return names.length === 1 ? names[0] : null;
  return exact.length === 1 ? exact[0] : null;
}

export function asCSV(rows) {
  // Spreadsheet text must never become an executable formula.
  return rows.map(row => row.map(cell => {
    if (typeof cell === "number") return (cell/100).toFixed(2);
    const safe = /^\s*[=+@-]/.test(cell) ? "'" + cell : cell;
    return '"' + safe.replaceAll('"','""') + '"';
  }).join(",")).join("\r\n");
}
