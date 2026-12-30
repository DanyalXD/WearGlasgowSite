// Local, on-demand workbook and CSV packaging. No remote scripts or uploads.
import { zipSync, strToU8 } from "./vendor/fflate-0.8.4.mjs";
import { asCSV } from "./book-data.js?v=1";

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pkg = "http://schemas.openxmlformats.org/package/2006/relationships";
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const clean = s => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"").replaceAll("&","&amp;")
  .replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const pack = files => zipSync(Object.fromEntries(Object.entries(files).map(([name,data])=>[name,typeof data === "string" ? strToU8(data) : data])),{level:5});

function sheet(rows) {
  const widths = rows[0].map((h,i) => Math.min(i===1 && h==="Sole trader bookkeeping" ? 92 : 54,
    Math.max(16,h.length+5,...rows.slice(1,101).map(row=>String(row[i]).length+2))));
  const cols = widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join("");
  const content = rows.map((row,i) => {
    const cells = row.map(value => typeof value==="number" ?
      '<c s="2"><v>'+(value/100).toFixed(2)+'</v></c>' :
      '<c s="'+(i?0:1)+'" t="inlineStr"><is><t xml:space="preserve">'+clean(value)+'</t></is></c>').join("");
    return '<row r="'+(i+1)+'" ht="'+(i?32:44)+'" customHeight="1">'+cells+'</row>';
  }).join("");
  return xml+'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews>'+
    '<cols>'+cols+'</cols><sheetData>'+content+'</sheetData></worksheet>';
}

export function workbook(tables) {
  const types = ['<Override PartName="/xl/workbook.xml" ContentType="'+mime+'sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="'+mime+'styles+xml"/>'];
  const links = ['<Relationship Id="styles" Type="'+rel+'/styles" Target="styles.xml"/>'];
  const tabs = [], files = {};
  Object.entries(tables).forEach(([name,rows],i)=>{
    const id=i+1, path="worksheets/sheet"+id+".xml";
    files["xl/"+path]=sheet(rows);
    types.push('<Override PartName="/xl/'+path+'" ContentType="'+mime+'worksheet+xml"/>');
    links.push('<Relationship Id="r'+id+'" Type="'+rel+'/worksheet" Target="'+path+'"/>');
    tabs.push('<sheet name="'+clean(name)+'" sheetId="'+id+'" r:id="r'+id+'"/>');
  });
  files["[Content_Types].xml"]=xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+types.join("")+'</Types>';
  files["_rels/.rels"]=xml+'<Relationships xmlns="'+pkg+'"><Relationship Id="r1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  files["xl/_rels/workbook.xml.rels"]=xml+'<Relationships xmlns="'+pkg+'">'+links.join("")+'</Relationships>';
  files["xl/workbook.xml"]=xml+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+tabs.join("")+'</sheets></workbook>';
  files["xl/styles.xml"]=xml+'<styleSheet xmlns="'+ns+'">'+
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>'+
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF234637"/><bgColor indexed="64"/></patternFill></fill></fills>'+
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'+
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1" applyFill="1" applyFont="1"><alignment vertical="center" wrapText="1"/></xf>'+
    '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf></cellXfs>'+
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  return pack(files);
}

export function archive(tables,documents={}) {
  const files = { ...documents, "Wear Glasgow.xlsx": workbook(tables) };
  for (const [name,rows] of Object.entries(tables)) files[name+".csv"]="\uFEFF"+asCSV(rows);
  return pack(files);
}
