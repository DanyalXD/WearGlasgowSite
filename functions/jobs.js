"use strict";
const {randomUUID}=require("node:crypto");
const {requireValue,studioRef}=require("./studio");
const {validDate,schedule,londonDay}=require("./availability");

const { materialChange, syncDraft, bill, extras } = require("./job-materials");
const stages=["enquiry","quoted","booked","progress","ready","invoice","completed"];
const sources=["Phone","Walk-in","WhatsApp","Instagram","Email","Referral","Other"];
const idPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const conflict="Someone updated this job. Refresh Jobs and try again.";
function text(value,max,required=false,multiline=false) {
  const s=typeof value==="string"?value.trim():"";
  requireValue(typeof value==="string" && (!required || s) && s.length<=max &&
    !(multiline?/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/:/[\x00-\x1f\x7f]/).test(s),
    "Check the name, description and contact details.");
  return s;
}
function date(value) {
  requireValue(value==="" || validDate(value),"Check the job dates.");
  return value;
}
function fields(input) {
  const name=text(input.name,100,true), message=text(input.message,5000,true,true);
  const email=text(input.email??"",254),phone=text(input.phone??"",40);
  requireValue(!email || /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email),"Check the email address.");
  const preferredDate=date(input.preferredDate??"");
  const {stage,priority=false,total=0,deposit=0,tasks=[]}=input;
  requireValue(stages.includes(stage) && typeof priority==="boolean");
  requireValue(Number.isSafeInteger(total) && total>=0 && total<=99999999 &&
    Number.isSafeInteger(deposit) && deposit>=0 && deposit<=total,"Check the quote and deposit amounts.");
  requireValue(Array.isArray(tasks) && tasks.length<=30,"Use up to 30 tasks.");
  const checklist=tasks.map(t=>{
    requireValue(typeof t?.done==="boolean");
    return {label:text(t.label,140,true),done:t.done};
  });
  return {name,message,email,phone,preferredDate,jobStage:stage,priority,total,deposit,tasks:checklist,
    title:text(input.title??"",160),deadline:date(input.deadline??""),fitting:date(input.fitting??""),
    notes:text(input.notes??"",3000,false,true),handle:text(input.handle??"",100)};
}
function publicJob(id,row) {
  const decision=row.decision||"pending";
  const stage=decision==="completed"?"completed":row.jobStage || (decision==="approved"?"booked":"enquiry");
  return {id,name:row.name,email:row.email||"",phone:row.phone||"",message:row.message,
    preferredDate:row.preferredDate||"",received:row.createdAt.toMillis(),decision,stage,
    source:row.source||"Website",handle:row.handle||"",title:row.title||"",priority:!!row.priority,
    deadline:row.deadline||"",fitting:row.fitting||"",total:row.total||0,deposit:row.deposit||0,
    materials:row.materials||[],extra:extras(row),invoiceNumber:row.invoiceNumber||"",
    tasks:row.tasks||[],notes:row.notes||"",photos:row.photos||[],version:row.jobVersion||0};
}
function bucket() {
  return require("firebase-admin/storage").getStorage().bucket("wearglasgow-private-bills-698396098493");
}
async function jobPhoto(data) {
  requireValue(typeof data==="string" && data.length<=8388608,"Select a photo up to 6 MB.");
  const buffer=Buffer.from(data,"base64");
  requireValue(buffer.subarray(0,3).toString("hex")==="ffd8ff" ||
    buffer.subarray(0,8).toString("hex")==="89504e470d0a1a0a","Use a JPEG or PNG photo.");
  try {
    return await require("sharp")(buffer,{limitInputPixels:50000000}).rotate()
      .resize(1800,1800,{fit:"inside",withoutEnlargement:true}).jpeg({quality:86}).toBuffer();
  } catch { requireValue(false,"Couldn’t open that photo. Choose a JPEG or PNG."); }
}
async function jobAction(db,body,uid,storage=bucket) {
  const {action,id,version}=body;
  requireValue(typeof id==="string" && idPattern.test(id));
  const ref=db.collection("websiteEnquiries").doc(id);
  const now=Date.now();
  const check=row=>{
    requireValue(row && !["cancelled","declined"].includes(row.decision) && (row.jobVersion||0)===version,conflict,409);
  };
  if (action==="quote" || action==="photo") {
    const row=(await ref.get()).data();
    check(row);
    if (action==="quote") {
      requireValue(row.title && (row.total||0)+extras(row)>0,"Add a job title and quote amount first.");
      const pdf=await require("./job-quote").quote({...row,total:(row.total||0)+extras(row),extra:extras(row)},londonDay.format(now));
      return {data:pdf.toString("base64")};
    }
    requireValue(typeof body.photo==="string" && row.photos?.includes(body.photo),"Photo not found.",404);
    const [bytes]=await storage().file("jobs/"+id+"/"+body.photo+".jpg").download();
    return {data:bytes.toString("base64")};
  }
  if (action==="invoice") {
    const link=await db.runTransaction(async tx=>{
      const row=(await tx.get(ref)).data();
      check(row);
      const invoiceId=row.invoiceId||randomUUID();
      if (!row.invoiceId) tx.update(ref,{invoiceId});
      return {invoiceId, draft:bill(row)};
    });
    const invoice=(await db.collection("websiteInvoices").doc(link.invoiceId).get()).data();
    return {...link,invoice:invoice||null};
  }
  if (["useMaterial","returnMaterial","priceMaterial"].includes(action)) {
    return db.runTransaction(async tx=>{
      const row=(await tx.get(ref)).data();
      if (action==="returnMaterial") requireValue(row && row.jobVersion===version,conflict,409);
      else check(row);
      const change=await materialChange(db,tx,row,body,uid,now);
      const update={materials:change.materials,jobVersion:version+1,jobUpdatedBy:uid,jobUpdatedAt:now};
      const job={...row,...update};
      bill(job);
      await syncDraft(db,tx,job,id,uid,now,false);
      change.commit?.();
      tx.update(ref,update);
      return publicJob(id,job);
    });
  }
  requireValue(["create","save","move","reserve"].includes(action));
  const creating=action==="create";
  const changes=creating || action==="save" ? fields(body) : null;
  if (creating) {
    requireValue(sources.includes(body.source) && body.stage==="enquiry" && version===0);
    changes.source=body.source;
  }
  if (action==="move") requireValue(stages.includes(body.stage));
  let photo,file;
  if (body.file) {
    requireValue(!!changes);
    photo=randomUUID();
    const data=await jobPhoto(body.file);
    file=storage().file("jobs/"+id+"/"+photo+".jpg");
    await file.save(data,{resumable:false,preconditionOpts:{ifGenerationMatch:0},
      metadata:{contentType:"image/jpeg",cacheControl:"private, no-store"}});
  }
  try {
    return await db.runTransaction(async tx=>{
      const row=(await tx.get(ref)).data();
      if (creating) requireValue(!row,"This enquiry was already added. Refresh the inbox.",409);
      else check(row);
      const update={...changes,jobVersion:version+1,jobUpdatedBy:uid,jobUpdatedAt:now};
      if (photo) {
        requireValue((row?.photos||[]).length<10,"Up to 10 photos per job.",409);
        update.photos=[...(row?.photos||[]),photo];
      }
      if (creating) {
        Object.assign(update,{createdAt:require("firebase-admin/firestore").Timestamp.fromMillis(now),
          createdBy:uid,deliveryStatus:"internal",decision:"pending"});
      } else {
        if (changes && row.decision==="approved") {
          requireValue(changes.preferredDate===row.preferredDate,"Cancel the reservation in Enquiries before changing a booked date.",409);
        }
        if (action==="reserve") {
          const day=body.date;
          requireValue(validDate(day) && (!row.decision || row.decision==="pending"),"Check the booking date.",409);
          const diary=studioRef(db), state=(await tx.get(diary)).data()||{};
          requireValue(["available","limited"].includes(schedule(state).days[day]),
            "This date is unavailable. Check the diary for another day.",409);
          tx.set(diary,{...state,reserved:{...state.reserved,[day]:id}});
          Object.assign(update,{preferredDate:day,decision:"approved",decidedBy:uid,decidedAt:now,
            jobStage:["ready","progress","invoice"].includes(row.jobStage)?row.jobStage:"booked"});
        } else {
          update.jobStage=body.stage;
          const current=row.decision||"pending";
          if (body.stage==="completed" && current!=="completed") {
            Object.assign(update,{decision:"completed",beforeCompletion:current,decidedBy:uid,decidedAt:now});
          } else if (body.stage!=="completed" && current==="completed") {
            const state=(await tx.get(studioRef(db))).data();
            const booked=state?.reserved?.[row.preferredDate]===id;
            if (booked && changes) requireValue(changes.preferredDate===row.preferredDate,conflict,409);
            update.decision=booked?"approved":"pending";
          }
        }
      }
      if (!creating && action!=="reserve") {
        const job={...row,...update};
        if (changes) bill(job);
        if (update.jobStage==="invoice" || (changes && row.invoiceNumber))
          Object.assign(update,await syncDraft(db,tx,job,id,uid,now,update.jobStage==="invoice"));
      }
      if (creating) tx.create(ref,update);
      else tx.update(ref,update);
      return publicJob(id,{...row,...update});
    });
  } catch (error) {
    if (file && error.status===409) await file.delete().catch(()=>{});
    throw error;
  }
}
module.exports={jobAction,publicJob};
