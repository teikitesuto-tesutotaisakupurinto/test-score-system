"use strict";
let DB=null, allStudents=[], allClasses=[], selectedStudentIds=new Set(), qrReady=false, renderToken=0, qrLogoUrl="", qrLogoPath="qr-branding/qr-logo", pendingLogoFile=null;
function startQrPage(){
 document.getElementById("printButton")?.addEventListener("click",downloadSelectedQrPdf);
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
 const grid=document.getElementById("qrGrid"),root=document.getElementById("qrPrintSheets");
 grid.replaceChildren();root.replaceChildren();
 const rows=allStudents.filter(s=>selectedStudentIds.has(s.id));
 if(!rows.length){const p=document.createElement("div");p.className="empty";p.textContent="印刷対象の生徒を選択してください。";grid.append(p);setStatus("印刷対象が選択されていません。");document.getElementById("selectionCount").textContent="選択中：0名 / 全"+allStudents.length+"名";return;}
 if(typeof window.QRCode!=="function")throw Error("QRコード生成ライブラリを読み込めません。");
 rows.forEach(s=>{const card=document.createElement("article");card.className="qr-card";const no=document.createElement("div");no.className="qr-student-no";no.textContent=s.student_no||"";const name=document.createElement("div");name.className="qr-student-name";name.textContent=s.name||"";const image=document.createElement("div");image.className="qr-image";new QRCode(image,{text:String(s.student_no||"").trim(),width:150,height:150,correctLevel:QRCode.CorrectLevel.H});card.append(no,name,image);grid.append(card);});
 const testName=String(document.getElementById("testName")?.value||"").trim();
 for(let i=0;i<rows.length;i+=3){
  const page=document.createElement("div");page.className="qr-print-page";
  for(let j=0;j<3;j++){
   const s=rows[i+j],band=document.createElement("div");band.className="qr-print-band";
   if(s){
    const header=document.createElement("div");header.className="qr-print-header";
    const left=document.createElement("div");left.className="qr-print-header-left";
    const logo=document.createElement("div");logo.className="qr-print-logo";
    if(qrLogoUrl){const img=document.createElement("img");img.src=qrLogoUrl;img.alt="塾ロゴ";logo.append(img);}
    const title=document.createElement("div");title.className="qr-print-test-name";title.textContent=testName;
    left.append(logo,title);
    const meta=document.createElement("div");meta.className="qr-print-student-meta";
    const gradeClass=document.createElement("div");gradeClass.textContent="学年："+(s.grade||"未設定")+"　クラス："+(s.class_name||"未設定");
    const studentName=document.createElement("div");studentName.textContent="氏名："+(s.name||"");
    meta.append(gradeClass,studentName);header.append(left,meta);
    const labels=document.createElement("div");labels.className="qr-print-label-grid";
    for(let k=0;k<15;k++){
     const sticker=document.createElement("div");sticker.className="qr-print-sticker";
     const code=document.createElement("div");code.className="qr-print-code";new QRCode(code,{text:String(s.student_no||"").trim(),width:240,height:240,correctLevel:QRCode.CorrectLevel.H});
     sticker.append(code);labels.append(sticker);
    }
    band.append(header,labels);
   }
   page.append(band);
  }
  root.append(page);
 }
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(token!==renderToken)return;
 if(!root.querySelectorAll(".qr-print-code canvas").length)throw Error("QR画像を生成できませんでした。");
 const pageCount=Math.ceil(rows.length/3);
 
 qrReady=true;document.getElementById("printButton").disabled=false;
 setStatus("印刷対象："+rows.length+"名。PDFはA4縦"+pageCount+"ページ、1ページ3名・各人15枚で作成します。");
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
async function downloadSelectedQrPdf(){
 if(!qrReady){showError("QRコードの準備が完了していません。");return;}
 const root=document.getElementById("qrPrintSheets");
 const rows=allStudents.filter(s=>selectedStudentIds.has(s.id));
 if(!rows.length||!root?.querySelector(".qr-print-page")){showError("PDFにする生徒が選択されていません。");return;}
 if(typeof window.html2canvas!=="function"||!window.jspdf?.jsPDF){showError("PDF作成ライブラリを読み込めません。ページを再読み込みしてください。");return;}
 const btn=document.getElementById("printButton"),oldText=btn.textContent;
 btn.disabled=true;btn.textContent="PDF作成中...";
 let stage=null;
 try{
  const pdf=new window.jspdf.jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
  const testName=String(document.getElementById("testName")?.value||"").trim();
  const logoUrl=qrLogoUrl||"";
  const pageCount=Math.ceil(rows.length/3);
  stage=document.createElement("div");
  stage.id="qrPdfRenderStage";
  stage.style.cssText="position:absolute;left:-10000px;top:0;width:794px;background:#fff;z-index:-1;";
  document.body.append(stage);
  const waitImage=img=>new Promise((resolve,reject)=>{
   if(img.complete&&img.naturalWidth){resolve();return;}
   img.onload=()=>resolve();img.onerror=()=>reject(new Error("ロゴ画像を読み込めませんでした。ロゴを再登録してからお試しください。"));
  });
  for(let p=0;p<pageCount;p++){
   const page=document.createElement("div");
   page.style.cssText="box-sizing:border-box;width:794px;height:1123px;background:#fff;display:grid;grid-template-rows:repeat(3,374.333px);overflow:hidden;font-family:Arial,'Noto Sans JP',sans-serif;color:#111;";
   for(let b=0;b<3;b++){
    const student=rows[p*3+b],band=document.createElement("section");
    band.style.cssText="box-sizing:border-box;width:794px;height:374.333px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;padding:0 0 19px;overflow:hidden;background:#fff;";
    if(student){
     const header=document.createElement("div");
     header.style.cssText="box-sizing:border-box;width:794px;height:91px;flex:0 0 91px;display:grid;grid-template-columns:1fr 1fr;align-items:center;padding:5px 57px 0;margin:0;";
     const left=document.createElement("div");
     left.style.cssText="height:80px;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;min-width:0;";
     if(logoUrl){
      const logo=document.createElement("img");logo.crossOrigin="anonymous";logo.src=logoUrl;logo.alt="塾ロゴ";
      logo.style.cssText="display:block;width:264px;height:45px;object-fit:contain;object-position:left center;";
      left.append(logo);await waitImage(logo);
     }
     const title=document.createElement("div");title.textContent=testName;
     title.style.cssText="max-width:340px;margin-top:5px;font-size:15px;line-height:20px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#111;";
     left.append(title);
     const meta=document.createElement("div");
     meta.style.cssText="height:80px;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;font-size:15px;line-height:25px;color:#111;white-space:nowrap;overflow:hidden;";
     const grade=document.createElement("div");grade.textContent="学年："+(student.grade||"未設定")+"　クラス："+(student.class_name||"未設定");
     const name=document.createElement("div");name.textContent="氏名："+(student.name||"");
     meta.append(grade,name);header.append(left,meta);
     const grid=document.createElement("div");
     grid.style.cssText="box-sizing:border-box;width:643px;height:263px;display:grid;grid-template-columns:repeat(5,113px);grid-template-rows:repeat(3,75px);column-gap:19px;row-gap:19px;justify-content:center;align-content:center;margin:0 auto;";
     const sourceBand=root.querySelectorAll(".qr-print-band")[p*3+b];
     const qrContainers=sourceBand?[...sourceBand.querySelectorAll(".qr-print-code")]:[];
     if(qrContainers.length!==15)throw new Error((student.name||"生徒")+"さんのQRコード枠が15個揃っていません（現在"+qrContainers.length+"個）。");
     for(const container of qrContainers){
      // QRCode.jsは1つのQR枠にcanvasとimgの両方を生成するため、枠ごとに画像を1つだけ取得する。
      const source=container.querySelector("canvas")||container.querySelector("img");
      if(!source)throw new Error((student.name||"生徒")+"さんのQRコード画像を読み込めませんでした。");
      const cell=document.createElement("div");
      cell.style.cssText="box-sizing:border-box;width:113px;height:75px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#fff;";
      const img=document.createElement("img");
      img.src=source.tagName==="CANVAS"?source.toDataURL("image/png"):source.src;
      img.style.cssText="display:block;width:68px;height:68px;object-fit:contain;";
      cell.append(img);grid.append(cell);
     }
     band.append(header,grid);
    }
    page.append(band);
   }
   stage.append(page);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const canvas=await window.html2canvas(page,{backgroundColor:"#ffffff",scale:2,useCORS:true,allowTaint:false,logging:false,width:794,height:1123,windowWidth:1200,windowHeight:1300});
   const image=canvas.toDataURL("image/jpeg",0.96);
   if(p>0)pdf.addPage("a4","portrait");
   pdf.addImage(image,"JPEG",0,0,210,297,undefined,"FAST");
   page.remove();
  }
  const now=new Date(),date=now.getFullYear()+String(now.getMonth()+1).padStart(2,"0")+String(now.getDate()).padStart(2,"0");
  pdf.save("生徒QRラベル_"+date+".pdf");
  setStatus("PDFをダウンロードしました。A4縦"+pageCount+"ページ／"+rows.length+"名です。日本語・ロゴ・テスト名を含めて作成しました。印刷時は倍率100%を指定してください。");
 }catch(e){console.error("QR PDF:",e);showError("PDF作成に失敗しました："+(e.message||e));}
 finally{stage?.remove();btn.disabled=false;btn.textContent=oldText;}
}
function setStatus(m,error=false){const e=document.getElementById("status");if(e){e.textContent=m;e.className=error?"status error":"status";}}
function showError(m){console.error("QR:",m);setStatus(m,true);}
