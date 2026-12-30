"use strict";
const PDFDocument=require("pdfkit");
const path=require("node:path");
const {money,date}=require("./invoice-data");
function quote(row,today) {
  const doc=new PDFDocument({size:"A4",margin:50,info:{Title:"Wear Glasgow quote"}});
  const chunks=[];
  const result=new Promise((resolve,reject)=>{
    doc.on("data",chunk=>chunks.push(chunk));
    doc.on("end",()=>resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
  });
  doc.registerFont("Body",path.join(__dirname,"fonts","OpenSans-Regular.ttf"));
  doc.image(path.join(__dirname,"wear-logo.jpg"),50,32,{width:72});
  doc.fillColor("#202520").font("Times-Italic").fontSize(42).text("Quote",150,44);
  doc.font("Body").fontSize(11).text(date(today),350,59,{align:"right"});
  doc.moveTo(50,115).lineTo(545,115).stroke("#c7cebf");
  doc.fontSize(10).fillColor("#45604c").text("PREPARED FOR",50,146);
  doc.fontSize(16).fillColor("#202520").text(row.name,{width:490}).moveDown();
  doc.fontSize(10).fillColor("#45604c").text("WORK").moveDown(0.4);
  doc.fontSize(14).fillColor("#202520").text(row.title,{width:490}).moveDown(1.4);
  if (row.extra) doc.fontSize(11).text("Includes "+money(row.extra)+" in additional materials.").moveDown();
  const y=doc.y;
  doc.rect(50,y,495,58).fill("#eef3ea");
  doc.fillColor("#203729").font("Times-Italic").fontSize(23).text("Quoted total",64,y+17);
  doc.font("Body").fontSize(18).text(money(row.total),245,y+14,{width:285,align:"right"});
  doc.fontSize(11).text("Please contact Wear Glasgow to confirm the work and agree a date.",50,y+90,{width:480});
  doc.moveTo(50,750).lineTo(545,750).stroke("#c7cebf");
  doc.fontSize(10).text("WEAR GLASGOW     /     QUOTATION",50,766);
  doc.end();
  return result;
}
module.exports={quote};
