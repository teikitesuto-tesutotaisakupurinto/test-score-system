"use strict";
let DB=null, allStudents=[], allClasses=[], selectedStudentIds=new Set(), qrReady=false, renderToken=0;
function startQrPage(){
 document.getElementById("printButton")?.addEventListener("click",printSelectedQr);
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
async function initializeQR(){try{DB=window.supabaseClient||window.SB;if(!DB)throw Error("Supabase Clientが初期化されていません。");const auth=await requireRole("teacher");if(!auth)return;document.getElementById("teacherName").textContent=auth.profile?.name||"先生";await loadStudents();}catch(e){console.error("QR:",e);showError(e.message||"生徒QRを読み込めませんでした。");}}
async function loadStudents(){qrReady=false;document.getElementById("printButton").disabled=true;setStatus("生徒・クラス情報を取得しています...");const [sr,cr]=await Promise.all([DB.from("students").select("id,student_no,name,active,grade,class_name,class_id").eq("active",true).order("student_no",{ascending:true}),DB.from("classes").select("id,name,grade").order("grade",{ascending:true}).order("name",{ascending:true})]);if(sr.error)throw sr.error;if(cr.error)throw cr.error;allStudents=sr.data||[];allClasses=cr.data||[];selectedStudentIds=new Set(allStudents.map(s=>s.id));populateGradeFilter();updateClassFilter();await renderSelectedQr();}
function populateGradeFilter(){const el=document.getElementById("gradeFilter");const values=[...new Set([...allClasses.map(c=>c.grade),...allStudents.map(s=>s.grade)].filter(v=>v!=null&&String(v).trim()))].sort((a,b)=>String(a).localeCompare(String(b),"ja",{numeric:true}));el.replaceChildren(new Option("すべての学年",""));values.forEach(v=>el.add(new Option(String(v),String(v))));}
function updateClassFilter(){const grade=document.getElementById("gradeFilter").value,el=document.getElementById("classFilter"),old=new Set([...el.selectedOptions].map(o=>o.value)),map=new Map();allClasses.filter(c=>!grade||String(c.grade)===grade).forEach(c=>map.set(c.id,c));allStudents.forEach(s=>{if((!grade||String(s.grade||"")===grade)&&s.class_id&&!map.has(s.class_id))map.set(s.class_id,{id:s.class_id,name:s.class_name,grade:s.grade});});el.replaceChildren();[...map.values()].sort((a,b)=>String(a.grade||"").localeCompare(String(b.grade||""),"ja",{numeric:true})||String(a.name||"").localeCompare(String(b.name||""),"ja",{numeric:true})).forEach(c=>{const o=new Option([c.grade,c.name].filter(Boolean).join(" ")||"クラス未設定",c.id);o.selected=old.has(c.id);el.add(o);});renderStudentChoices();}
function getFilteredStudents(){const grade=document.getElementById("gradeFilter").value,ids=new Set([...document.getElementById("classFilter").selectedOptions].map(o=>o.value)),q=document.getElementById("studentSearch").value.trim().toLocaleLowerCase();return allStudents.filter(s=>{if(grade&&String(s.grade||"")!==grade)return false;if(ids.size&&!ids.has(s.class_id)&&![...ids].some(id=>{const c=allClasses.find(x=>x.id===id);return c&&String(c.grade||"")===String(s.grade||"")&&String(c.name||"")===String(s.class_name||"");}))return false;if(q&&![s.student_no,s.name,s.grade,s.class_name].some(v=>String(v||"").toLocaleLowerCase().includes(q)))return false;return true;});}
function renderStudentChoices(){const root=document.getElementById("studentChoices"),rows=getFilteredStudents();root.replaceChildren();if(!rows.length){const p=document.createElement("p");p.className="filter-empty";p.textContent="条件に一致する生徒はいません。";root.append(p);}rows.forEach(s=>{const l=document.createElement("label");l.className="student-choice";const c=document.createElement("input");c.type="checkbox";c.dataset.studentId=s.id;c.checked=selectedStudentIds.has(s.id);const t=document.createElement("span");t.textContent=[s.grade||"学年未設定",s.class_name||"クラス未設定",s.student_no,s.name].filter(Boolean).join(" / ");l.append(c,t);root.append(l);});updateSelectionCount();}
function setVisibleSelection(on){getFilteredStudents().forEach(s=>on?selectedStudentIds.add(s.id):selectedStudentIds.delete(s.id));renderStudentChoices();renderSelectedQr();}
function updateSelectionCount(){document.getElementById("selectionCount").textContent="選択中："+selectedStudentIds.size+"名 / 全"+allStudents.length+"名";}
async function renderSelectedQr(){const token=++renderToken;qrReady=false;document.getElementById("printButton").disabled=true;const grid=document.getElementById("qrGrid"),root=document.getElementById("qrPrintSheets");grid.replaceChildren();root.replaceChildren();const rows=allStudents.filter(s=>selectedStudentIds.has(s.id));if(!rows.length){const p=document.createElement("div");p.className="empty";p.textContent="印刷対象の生徒を選択してください。";grid.append(p);setStatus("印刷対象が選択されていません。");return;}if(typeof window.QRCode!=="function")throw Error("QRコード生成ライブラリを読み込めません。");rows.forEach(s=>{const card=document.createElement("article");card.className="qr-card";const no=document.createElement("div");no.className="qr-student-no";no.textContent=s.student_no||"";const name=document.createElement("div");name.className="qr-student-name";name.textContent=s.name||"";const image=document.createElement("div");image.className="qr-image";new QRCode(image,{text:String(s.student_no||"").trim(),width:150,height:150,correctLevel:QRCode.CorrectLevel.H});card.append(no,name,image);grid.append(card);});for(let i=0;i<rows.length;i+=3){const page=document.createElement("div");page.className="qr-print-page";for(let j=0;j<3;j++){const s=rows[i+j],band=document.createElement("div");band.className="qr-print-band";if(s){const sticker=document.createElement("div");sticker.className="qr-print-sticker";const code=document.createElement("div");code.className="qr-print-code";new QRCode(code,{text:String(s.student_no||"").trim(),width:240,height:240,correctLevel:QRCode.CorrectLevel.H});const no=document.createElement("div");no.className="qr-print-no";no.textContent=s.student_no||"";const name=document.createElement("div");name.className="qr-print-name";name.textContent=s.name||"";sticker.append(code,no,name);band.append(sticker);}page.append(band);}root.append(page);}await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(token!==renderToken)return;if(!root.querySelectorAll(".qr-print-code canvas").length)throw Error("QR画像を生成できませんでした。");qrReady=true;document.getElementById("printButton").disabled=false;setStatus("印刷対象："+rows.length+"名。A4縦・1ページ3名です。");}
function escapePrintText(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function printSelectedQr(e){
 e?.preventDefault();
 if(!qrReady){showError("QRコードの準備が完了していません。");return;}
 const pages=[...document.querySelectorAll("#qrPrintSheets .qr-print-page")];
 if(!pages.length){showError("印刷対象がありません。");return;}
 // Open the print window synchronously inside the button click so Chrome does not block it as a popup.
 const printWindow=window.open("","_blank","width=900,height=700");
 if(!printWindow){showError("印刷用ウィンドウがブロックされました。ブラウザのポップアップを許可して、もう一度「印刷」を押してください。");return;}
 let html='<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>生徒QRシール</title><style>@page{size:A4 portrait;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;width:210mm;background:white;font-family:Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}.page{width:210mm;height:297mm;display:grid;grid-template-rows:repeat(3,1fr);break-after:page;page-break-after:always;overflow:hidden}.page:last-child{break-after:auto;page-break-after:auto}.band{display:flex;align-items:center;justify-content:center;border-bottom:.2mm dashed #aaa}.band:last-child{border:0}.sticker{width:20mm;height:30mm;border:.25mm solid #222;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;padding:.5mm;text-align:center}.sticker img{width:17mm;height:17mm;display:block;image-rendering:pixelated}.no{font-size:6pt;line-height:1.1;font-weight:bold;max-width:100%;overflow-wrap:anywhere;margin-top:.4mm}.name{font-size:6pt;line-height:1.1;max-width:100%;overflow-wrap:anywhere}</style></head><body>';
 try{
  pages.forEach(p=>{
   html+='<section class="page">';
   [...p.querySelectorAll(".qr-print-band")].forEach(b=>{
    html+='<div class="band">';
    const s=b.querySelector(".qr-print-sticker");
    if(s){
     const canvas=s.querySelector("canvas");
     if(!canvas)throw Error("QR Canvasがありません。");
     html+='<div class="sticker"><img src="'+canvas.toDataURL("image/png")+'" alt="QR"><div class="no">'+escapePrintText(s.querySelector(".qr-print-no").textContent)+'</div><div class="name">'+escapePrintText(s.querySelector(".qr-print-name").textContent)+'</div></div>';
    }
    html+='</div>';
   });
   html+='</section>';
  });
 }catch(err){printWindow.close();showError("印刷データ作成失敗："+err.message);return;}
 html+='</body></html>';
 try{
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.onafterprint=()=>{try{printWindow.close();}catch(_){}};
  setStatus("印刷画面を開いています。印刷設定でA4・倍率100%を確認してください。");
  // Wait for the newly written document and QR data URLs to render before invoking Chrome's print UI.
  setTimeout(()=>{
   try{printWindow.focus();printWindow.print();}
   catch(err){showError("印刷画面を開けません："+err.message);}
  },500);
 }catch(err){printWindow.close();showError("印刷画面の作成に失敗しました："+err.message);}
}
function setStatus(m,error=false){const e=document.getElementById("status");if(e){e.textContent=m;e.className=error?"status error":"status";}}
function showError(m){console.error("QR:",m);setStatus(m,true);}
