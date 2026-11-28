"use strict";
let DB=null, allStudents=[], allClasses=[], selectedStudentIds=new Set(), qrReady=false, renderToken=0, qrLogoUrl="", qrLogoPath="qr-branding/qr-logo", pendingLogoFile=null;
function startQrPage(){
 document.getElementById("printButton")?.addEventListener("click",printSelectedQr);
 document.getElementById("logoFile")?.addEventListener("change",previewLogoFile);
 document.getElementById("saveLogoButton")?.addEventListener("click",saveQrLogo);
 document.getElementById("deleteLogoButton")?.addEventListener("click",deleteQrLogo);
 document.getElementById("reloadButton")?.addEventListener("click",loadStudents);
 document.getElementById("logoutButton")?.addEventListener("click",async()=>logout());
 document.getElementById("gradeFilter")?.addEventListener("change",updateClassFilter);
 document.getElementById("classFilter")?.addEventListener("change",renderStudentChoices);
 document.getElementById("studentSearch")?.addEventListener("input",renderStudentChoices);
 document.getElementById("selectVisibleButton")?.addEventListener("click",()=>setVisibleSelection(true));
 document.getElementById("clearSelectionButton")?.addEventListener("click",()=>{selectedStudentIds.clear();renderStudentChoices();renderSelectedQr();});
 document.getElementById("studentChoices")?.addEventListener("change",e=>{const c=e.target.closest("input[data-student-id]");if(!c)return;c.checked?selectedStudentIds.add(c.dataset.studentId):selectedStudentIds.delete(c.dataset.studentId);updateSelectionCount();renderSelectedQr();});
 initializeQR();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",startQrPage,{once:true});else startQrPage();
async function initializeQR(){try{DB=window.supabaseClient||window.SB;if(!DB)throw Error("Supabase Clientが初期化されていません。");const auth=await requireRole("teacher");if(!auth)return;document.getElementById("teacherName").textContent=auth.profile?.name||"先生";await loadQrLogo();await loadStudents();}catch(e){console.error("QR:",e);showError(e.message||"生徒QRを読み込めませんでした。");}}
async function loadStudents(){qrReady=false;document.getElementById("printButton").disabled=true;setStatus("生徒・クラス情報を取得しています...");const [sr,cr]=await Promise.all([DB.from("students").select("id,student_no,name,active,grade,class_name,class_id").eq("active",true).order("student_no",{ascending:true}),DB.from("classes").select("id,name,grade").order("grade",{ascending:true}).order("name",{ascending:true})]);if(sr.error)throw sr.error;if(cr.error)throw cr.error;allStudents=sr.data||[];allClasses=cr.data||[];selectedStudentIds=new Set(allStudents.map(s=>s.id));populateGradeFilter();updateClassFilter();await renderSelectedQr();}
function populateGradeFilter(){const el=document.getElementById("gradeFilter");const values=[...new Set([...allClasses.map(c=>c.grade),...allStudents.map(s=>s.grade)].filter(v=>v!=null&&String(v).trim()))].sort((a,b)=>String(a).localeCompare(String(b),"ja",{numeric:true}));el.replaceChildren(new Option("すべての学年",""));values.forEach(v=>el.add(new Option(String(v),String(v))));}
function updateClassFilter(){const grade=document.getElementById("gradeFilter").value,el=document.getElementById("classFilter"),old=new Set([...el.selectedOptions].map(o=>o.value)),map=new Map();allClasses.filter(c=>!grade||String(c.grade)===grade).forEach(c=>map.set(c.id,c));allStudents.forEach(s=>{if((!grade||String(s.grade||"")===grade)&&s.class_id&&!map.has(s.class_id))map.set(s.class_id,{id:s.class_id,name:s.class_name,grade:s.grade});});el.replaceChildren();[...map.values()].sort((a,b)=>String(a.grade||"").localeCompare(String(b.grade||""),"ja",{numeric:true})||String(a.name||"").localeCompare(String(b.name||""),"ja",{numeric:true})).forEach(c=>{const o=new Option([c.grade,c.name].filter(Boolean).join(" ")||"クラス未設定",c.id);o.selected=old.has(c.id);el.add(o);});renderStudentChoices();}
function getFilteredStudents(){const grade=document.getElementById("gradeFilter").value,ids=new Set([...document.getElementById("classFilter").selectedOptions].map(o=>o.value)),q=document.getElementById("studentSearch").value.trim().toLocaleLowerCase();return allStudents.filter(s=>{if(grade&&String(s.grade||"")!==grade)return false;if(ids.size&&!ids.has(s.class_id)&&![...ids].some(id=>{const c=allClasses.find(x=>x.id===id);return c&&String(c.grade||"")===String(s.grade||"")&&String(c.name||"")===String(s.class_name||"");}))return false;if(q&&![s.student_no,s.name,s.grade,s.class_name].some(v=>String(v||"").toLocaleLowerCase().includes(q)))return false;return true;});}
function renderStudentChoices(){const root=document.getElementById("studentChoices"),rows=getFilteredStudents();root.replaceChildren();if(!rows.length){const p=document.createElement("p");p.className="filter-empty";p.textContent="条件に一致する生徒はいません。";root.append(p);}rows.forEach(s=>{const l=document.createElement("label");l.className="student-choice";const c=document.createElement("input");c.type="checkbox";c.dataset.studentId=s.id;c.checked=selectedStudentIds.has(s.id);const t=document.createElement("span");t.textContent=[s.grade||"学年未設定",s.class_name||"クラス未設定",s.student_no,s.name].filter(Boolean).join(" / ");l.append(c,t);root.append(l);});updateSelectionCount();}
function setVisibleSelection(on){getFilteredStudents().forEach(s=>on?selectedStudentIds.add(s.id):selectedStudentIds.delete(s.id));renderStudentChoices();renderSelectedQr();}
function updateSelectionCount(){document.getElementById("selectionCount").textContent="選択中："+selectedStudentIds.size+"名 / 全"+allStudents.length+"名";}
async function renderSelectedQr(){
 const token=++renderToken;qrReady=false;document.getElementById("printButton").disabled=true;
 const grid=document.getElementById("qrGrid"),root=document.getElementById("qrPrintSheets");grid.replaceChildren();root.replaceChildren();
 const rows=allStudents.filter(s=>selectedStudentIds.has(s.id));
 if(!rows.length){const p=document.createElement("div");p.className="empty";p.textContent="印刷対象の生徒を選択してください。";grid.append(p);setStatus("印刷対象が選択されていません。");return;}
 if(typeof window.QRCode!=="function")throw Error("QRコード生成ライブラリを読み込めません。");
 rows.forEach(s=>{const card=document.createElement("article");card.className="qr-card";const no=document.createElement("div");no.className="qr-student-no";no.textContent=s.student_no||"";const name=document.createElement("div");name.className="qr-student-name";name.textContent=s.name||"";const image=document.createElement("div");image.className="qr-image";new QRCode(image,{text:String(s.student_no||"").trim(),width:150,height:150,correctLevel:QRCode.CorrectLevel.H});card.append(no,name,image);grid.append(card);});
 const testName=String(document.getElementById("testName")?.value||"").trim();
 for(let i=0;i<rows.length;i+=3){
  const page=document.createElement("div");page.className="qr-print-page";
  for(let j=0;j<3;j++){
   const s=rows[i+j],band=document.createElement("div");band.className="qr-print-band";
   if(s){
    const header=document.createElement("div");header.className="qr-print-header";
    const logo=document.createElement("div");logo.className="qr-print-logo";
    if(qrLogoUrl){const img=document.createElement("img");img.src=qrLogoUrl;img.alt="塾ロゴ";logo.append(img);}
    const title=document.createElement("div");title.className="qr-print-test-name";title.textContent=testName;header.append(logo,title);
    const labels=document.createElement("div");labels.className="qr-print-label-grid";
    for(let k=0;k<24;k++){
     const sticker=document.createElement("div");sticker.className="qr-print-sticker";
     const code=document.createElement("div");code.className="qr-print-code";new QRCode(code,{text:String(s.student_no||"").trim(),width:180,height:180,correctLevel:QRCode.CorrectLevel.H});
     const text=document.createElement("div");text.className="qr-print-text";
     const name=document.createElement("div");name.className="qr-print-name";name.textContent=s.name||"";
     const no=document.createElement("div");no.className="qr-print-no";no.textContent=s.student_no||"";
     text.append(name,no);sticker.append(code,text);labels.append(sticker);
    }
    band.append(header,labels);
   }
   page.append(band);
  }
  root.append(page);
 }
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(token!==renderToken)return;
 if(!root.querySelectorAll(".qr-print-code canvas").length)throw Error("QR画像を生成できませんでした。");
 qrReady=true;document.getElementById("printButton").disabled=false;setStatus("印刷対象："+rows.length+"名。A4縦1枚につき3名、各人24枚（横6×縦4）です。");
}
function escapePrintText(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function loadQrLogo(){
 const preview=document.getElementById("logoPreview");if(!DB||!preview)return;
 try{const {data,error}=await DB.storage.from("test-files").createSignedUrl(qrLogoPath,3600);if(error)throw error;qrLogoUrl=data?.signedUrl||"";preview.replaceChildren();if(qrLogoUrl){const img=document.createElement("img");img.src=qrLogoUrl;img.alt="登録済み塾ロゴ";preview.append(img);preview.classList.add("has-image");}else preview.classList.remove("has-image");}
 catch(e){console.warn("QR logo load:",e);qrLogoUrl="";preview.textContent="ロゴ未登録";preview.classList.remove("has-image");}
}
function previewLogoFile(e){
 pendingLogoFile=e.target.files?.[0]||null;const preview=document.getElementById("logoPreview");
 if(!pendingLogoFile)return;
 if(!/^image\/(png|jpeg|webp)$/.test(pendingLogoFile.type)){showError("ロゴはPNG・JPG・WEBP形式で選択してください。");e.target.value="";pendingLogoFile=null;return;}
 if(pendingLogoFile.size>5*1024*1024){showError("ロゴ画像は5MB以下にしてください。");e.target.value="";pendingLogoFile=null;return;}
 const url=URL.createObjectURL(pendingLogoFile);preview.replaceChildren();const img=document.createElement("img");img.src=url;img.alt="ロゴプレビュー";preview.append(img);preview.classList.add("has-image");setStatus("ロゴを確認中です。保存ボタンで登録してください。");
}
async function saveQrLogo(){
 if(!pendingLogoFile){showError("先にロゴ画像を選択してください。");return;}
 const btn=document.getElementById("saveLogoButton");btn.disabled=true;
 try{
  const {error}=await DB.storage.from("test-files").upload(qrLogoPath,pendingLogoFile,{upsert:true,contentType:pendingLogoFile.type,cacheControl:"3600"});
  if(error)throw error;
  pendingLogoFile=null;document.getElementById("logoFile").value="";await loadQrLogo();await renderSelectedQr();setStatus("塾ロゴを保存しました。次回以降の印刷にも使用します。");
 }catch(e){showError("ロゴ保存に失敗しました："+(e.message||e));}
 finally{btn.disabled=false;}
}
async function deleteQrLogo(){
 const btn=document.getElementById("deleteLogoButton");btn.disabled=true;
 try{const {error}=await DB.storage.from("test-files").remove([qrLogoPath]);if(error)throw error;qrLogoUrl="";pendingLogoFile=null;document.getElementById("logoFile").value="";const p=document.getElementById("logoPreview");p.replaceChildren(document.createTextNode("ロゴ未登録"));p.classList.remove("has-image");await renderSelectedQr();setStatus("塾ロゴを削除しました。");}
 catch(e){showError("ロゴ削除に失敗しました："+(e.message||e));}
 finally{btn.disabled=false;}
}
function printSelectedQr(e){
 e?.preventDefault();
 if(!qrReady){showError("QRコードの準備が完了していません。");return;}
 const root=document.getElementById("qrPrintSheets");
 if(!root||!root.querySelector(".qr-print-page")){showError("印刷対象がありません。");return;}
 const missing=[...root.querySelectorAll(".qr-print-code")].find(el=>!el.querySelector("canvas,img"));
 if(missing){showError("QRコード画像が生成されていません。生徒を再読み込みしてください。");return;}
 // Open the print document synchronously during the trusted click. This also
 // leaves a visible, printable tab if the browser does not launch its dialog.
 let printWindow=null;
 try{printWindow=window.open("about:blank","_blank");}catch(err){console.error("QR print window:",err);}
 if(!printWindow){
  showError("印刷用タブを開けませんでした。Chromeでこのサイトのポップアップを許可してから、もう一度印刷してください。");
  return;
 }
 const title=String(document.getElementById("testName")?.value||"").trim();
 const sheets=root.cloneNode(true);
 sheets.removeAttribute("aria-hidden");
 sheets.querySelectorAll(".qr-print-test-name").forEach(el=>el.textContent=title);
 // Canvas elements are not reliably copied by cloneNode; convert each QR to
 // a data URL image so the print tab receives the actual QR artwork.
 const sourceCodes=[...root.querySelectorAll(".qr-print-code")];
 const targetCodes=[...sheets.querySelectorAll(".qr-print-code")];
 for(let i=0;i<sourceCodes.length;i++){
  const canvas=sourceCodes[i].querySelector("canvas");
  const image=sourceCodes[i].querySelector("img");
  if(canvas){
   try{const img=printWindow.document.createElement("img");img.src=canvas.toDataURL("image/png");img.alt="生徒QRコード";targetCodes[i].replaceChildren(img);}
   catch(err){printWindow.close();showError("QR画像を印刷用に変換できませんでした："+(err.message||err));return;}
  }else if(image){
   const img=printWindow.document.createElement("img");img.src=image.src;img.alt="生徒QRコード";targetCodes[i].replaceChildren(img);
  }
 }
 const styles=[...document.querySelectorAll("style")].map(s=>s.textContent).join("\n");
 const links=[...document.querySelectorAll('link[rel="stylesheet"]')].map(l=>'<link rel="stylesheet" href="'+l.href+'">').join("\n");
 const doc='<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>QRシール印刷</title>'+links+'<style>'+styles+'\nhtml,body{margin:0!important;padding:0!important;background:#fff!important}.qr-print-sheets{display:block!important;visibility:visible!important;width:210mm!important}.qr-print-page{display:grid!important;margin:0!important;box-shadow:none!important}.qr-print-code img{display:block;width:12mm!important;height:12mm!important;max-width:12mm!important;max-height:12mm!important;image-rendering:pixelated}</style></head><body>'+sheets.outerHTML+'</body></html>';
 try{
  printWindow.document.open();
  printWindow.document.write(doc);
  printWindow.document.close();
  setStatus("印刷用タブを開きました。印刷プレビューが開かない場合は、新しいタブで Ctrl+P を押してください。");
  let printInvoked=false;
  const invoke=()=>{
   if(printInvoked||printWindow.closed)return;
   printInvoked=true;
   try{printWindow.focus();printWindow.print();}
   catch(err){setStatus("印刷用タブは開きましたが、自動印刷を開始できません。新しいタブで Ctrl+P を押してください。",true);}
  };
  printWindow.addEventListener("load",()=>setTimeout(invoke,250),{once:true});
  // document.write can complete before load has fired in some Chromium builds.
  setTimeout(()=>{if(!printWindow.closed)invoke();},700);
 }catch(err){
  try{printWindow.close();}catch(_){}
  showError("印刷用ページを作成できませんでした："+(err.message||err));
 }
}

function setStatus(m,error=false){const e=document.getElementById("status");if(e){e.textContent=m;e.className=error?"status error":"status";}}
function showError(m){console.error("QR:",m);setStatus(m,true);}
