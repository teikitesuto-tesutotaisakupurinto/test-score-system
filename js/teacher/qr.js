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
 document.getElementById("studentChoices")?.addEventListener("change",e=>{const c=e.target.closest("input[data-student-id]");if(!c)return;c.checked?selectedStudentIds.add(String(c.dataset.studentId)):selectedStudentIds.delete(String(c.dataset.studentId));updateSelectionCount();renderSelectedQr();});
 initializeQR();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",startQrPage,{once:true});else startQrPage();
async function initializeQR(){try{DB=window.supabaseClient||window.SB;if(!DB)throw Error("Supabase Clientが初期化されていません。");const auth=await requireRole("teacher");if(!auth)return;document.getElementById("teacherName").textContent=auth.profile?.name||"先生";await loadQrLogo();await loadStudents();}catch(e){console.error("QR:",e);showError(e.message||"生徒QRを読み込めませんでした。");}}
async function fetchQrRows(buildQuery,pageSize=1000){const rows=[];for(let from=0;;from+=pageSize){const {data,error}=await buildQuery().range(from,from+pageSize-1);if(error)throw error;rows.push(...(data||[]));if(!data||data.length<pageSize)break;}return rows;}
async function loadStudents(){qrReady=false;document.getElementById("printButton").disabled=true;setStatus("生徒・クラス情報を取得しています...");const [students,classes]=await Promise.all([fetchQrRows(()=>DB.from("students").select("id,student_no,name,active,grade,class_name,class_id").eq("active",true).order("student_no",{ascending:true}).order("id",{ascending:true})),fetchQrRows(()=>DB.from("classes").select("id,name,grade").order("grade",{ascending:true}).order("name",{ascending:true}).order("id",{ascending:true}))]);allStudents=students;allClasses=classes;selectedStudentIds=new Set(allStudents.map(s=>String(s.id)));populateGradeFilter();updateClassFilter();await renderSelectedQr();}
function populateGradeFilter(){const el=document.getElementById("gradeFilter");const values=[...new Set([...allClasses.map(c=>c.grade),...allStudents.map(s=>s.grade)].filter(v=>v!=null&&String(v).trim()))].sort((a,b)=>String(a).localeCompare(String(b),"ja",{numeric:true}));el.replaceChildren(new Option("すべての学年",""));values.forEach(v=>el.add(new Option(String(v),String(v))));}
function updateClassFilter(){const grade=document.getElementById("gradeFilter").value,el=document.getElementById("classFilter"),old=new Set([...el.selectedOptions].map(o=>o.value)),map=new Map();allClasses.filter(c=>!grade||String(c.grade)===grade).forEach(c=>map.set(c.id,c));allStudents.forEach(s=>{if((!grade||String(s.grade||"")===grade)&&s.class_id&&!map.has(s.class_id))map.set(s.class_id,{id:s.class_id,name:s.class_name,grade:s.grade});});el.replaceChildren();[...map.values()].sort((a,b)=>String(a.grade||"").localeCompare(String(b.grade||""),"ja",{numeric:true})||String(a.name||"").localeCompare(String(b.name||""),"ja",{numeric:true})).forEach(c=>{const o=new Option([c.grade,c.name].filter(Boolean).join(" ")||"クラス未設定",c.id);o.selected=old.has(c.id);el.add(o);});renderStudentChoices();}
function getFilteredStudents(){const grade=document.getElementById("gradeFilter").value,ids=new Set([...document.getElementById("classFilter").selectedOptions].map(o=>o.value)),q=document.getElementById("studentSearch").value.trim().toLocaleLowerCase();return allStudents.filter(s=>{if(grade&&String(s.grade||"")!==grade)return false;if(ids.size&&!ids.has(s.class_id)&&![...ids].some(id=>{const c=allClasses.find(x=>x.id===id);return c&&String(c.grade||"")===String(s.grade||"")&&String(c.name||"")===String(s.class_name||"");}))return false;if(q&&![s.student_no,s.name,s.grade,s.class_name].some(v=>String(v||"").toLocaleLowerCase().includes(q)))return false;return true;});}
function renderStudentChoices(){const root=document.getElementById("studentChoices"),rows=getFilteredStudents();root.replaceChildren();if(!rows.length){const p=document.createElement("p");p.className="filter-empty";p.textContent="条件に一致する生徒はいません。";root.append(p);}rows.forEach(s=>{const l=document.createElement("label");l.className="student-choice";const c=document.createElement("input");c.type="checkbox";c.dataset.studentId=String(s.id);c.checked=selectedStudentIds.has(String(s.id));const t=document.createElement("span");t.textContent=[s.grade||"学年未設定",s.class_name||"クラス未設定",s.student_no,s.name].filter(Boolean).join(" / ");l.append(c,t);root.append(l);});updateSelectionCount();}
function setVisibleSelection(on){getFilteredStudents().forEach(s=>on?selectedStudentIds.add(String(s.id)):selectedStudentIds.delete(String(s.id)));renderStudentChoices();renderSelectedQr();}
function updateSelectionCount(){document.getElementById("selectionCount").textContent="選択中："+selectedStudentIds.size+"名 / 全"+allStudents.length+"名";}
async function renderSelectedQr(){
 const token=++renderToken;qrReady=false;document.getElementById("printButton").disabled=true;
 const grid=document.getElementById("qrGrid"),root=document.getElementById("qrPrintSheets");
 grid.replaceChildren();root.replaceChildren();
 const rows=allStudents.filter(s=>selectedStudentIds.has(String(s.id)));
 if(!rows.length){const p=document.createElement("div");p.className="empty";p.textContent="印刷対象の生徒を選択してください。";grid.append(p);setStatus("印刷対象が選択されていません。");document.getElementById("selectionCount").textContent="選択中：0名 / 全"+allStudents.length+"名";return;}
 const missingStudentNo=rows.find(s=>!String(s.student_no||"").trim());
 if(missingStudentNo){showError((missingStudentNo.name||"対象生徒")+"の生徒番号が未登録のため、QRコードを作成できません。生徒情報を確認してください。");return;}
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
    if(qrLogoUrl){const img=document.createElement("img");img.crossOrigin="anonymous";img.src=qrLogoUrl;img.alt="塾ロゴ";logo.append(img);}
    const title=document.createElement("div");title.className="qr-print-test-name";title.textContent=testName;
    left.append(logo,title);
    const meta=document.createElement("div");meta.className="qr-print-student-meta";
    const gradeClass=document.createElement("div");gradeClass.textContent=(s.grade||"未設定")+"　"+(s.class_name||"未設定");
    const studentName=document.createElement("div");studentName.textContent=String(s.name||"");
    meta.append(gradeClass,studentName);header.append(left,meta);
    const labels=document.createElement("div");labels.className="qr-print-label-grid";
    for(let k=0;k<15;k++){
     const sticker=document.createElement("div");sticker.className="qr-print-sticker";
     const code=document.createElement("div");code.className="qr-print-code";const qrInstance=new QRCode(code,{text:String(s.student_no||"").trim(),width:240,height:240,correctLevel:QRCode.CorrectLevel.M});code.replaceChildren(createQrVectorSvg(qrInstance._oQRCode));
     const text=document.createElement("div");text.className="qr-print-text";
     const no=document.createElement("div");no.className="qr-print-no";no.textContent=String(s.student_no||"");
     const name=document.createElement("div");name.className="qr-print-name";name.textContent=String(s.name||"");
     text.append(no,name);sticker.append(code,text);labels.append(sticker);
    }
    band.append(header,labels);
   }
   page.append(band);
  }
  root.append(page);
 }
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(token!==renderToken)return;
 const generatedQrCount=root.querySelectorAll(".qr-print-code svg").length;
 const expectedQrCount=rows.length*15;
 if(generatedQrCount!==expectedQrCount)throw Error("QR画像の生成数が一致しません。必要："+expectedQrCount+"個／生成："+generatedQrCount+"個");
 const stickerCount=root.querySelectorAll(".qr-print-sticker").length;
 if(stickerCount!==expectedQrCount)throw Error("QRシールの配置数が一致しません。必要："+expectedQrCount+"枚／配置："+stickerCount+"枚");
 const pageCount=Math.ceil(rows.length/3);
 if(root.querySelectorAll(".qr-print-page").length!==pageCount)throw Error("A4ページ数の計算が一致しません。");
 
 qrReady=true;document.getElementById("printButton").disabled=false;
 setStatus("印刷対象："+rows.length+"名。PDFはA4縦"+pageCount+"ページ、1ページ3名・各人15枚で作成します。");
}

function createQrVectorSvg(model){
 if(!model||typeof model.getModuleCount!=="function")throw new Error("QRコードのマトリクスを取得できません。");
 const count=model.getModuleCount(),quiet=4,total=count+quiet*2,svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
 svg.setAttribute("viewBox","0 0 "+total+" "+total);svg.setAttribute("role","img");svg.setAttribute("aria-label","生徒番号QRコード");svg.setAttribute("shape-rendering","crispEdges");
 const bg=document.createElementNS("http://www.w3.org/2000/svg","rect");bg.setAttribute("width",total);bg.setAttribute("height",total);bg.setAttribute("fill","#fff");svg.append(bg);
 let path="";for(let row=0;row<count;row++)for(let col=0;col<count;col++)if(model.isDark(row,col))path+="M"+(col+quiet)+" "+(row+quiet)+"h1v1h-1z";
 const fg=document.createElementNS("http://www.w3.org/2000/svg","path");fg.setAttribute("d",path);fg.setAttribute("fill","#000");svg.append(fg);return svg;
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
async function loadQrLogoDataForPdf(){
 if(!qrLogoUrl)return null;
 const img=new Image();img.crossOrigin="anonymous";
 await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error("ロゴ画像を読み込めません。"));img.src=qrLogoUrl;});
 const sourceWidth=img.naturalWidth||img.width,sourceHeight=img.naturalHeight||img.height;
 if(!sourceWidth||!sourceHeight)throw new Error("ロゴ画像のサイズを取得できません。");
 const scale=Math.min(3,6000/Math.max(sourceWidth,sourceHeight));
 const canvas=document.createElement("canvas");
 canvas.width=Math.max(1,Math.round(sourceWidth*scale));canvas.height=Math.max(1,Math.round(sourceHeight*scale));
 const ctx=canvas.getContext("2d",{alpha:true});ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";ctx.drawImage(img,0,0,canvas.width,canvas.height);
 return {data:canvas.toDataURL("image/png"),width:canvas.width,height:canvas.height};
}
function drawQrCodePdf(pdf,value,x,y,size){
 const host=document.createElement("div");
 const qr=new QRCode(host,{text:String(value||"").trim(),width:240,height:240,correctLevel:QRCode.CorrectLevel.M});
 const model=qr._oQRCode;
 if(!model||typeof model.getModuleCount!=="function")throw new Error("QRコードのデータを取得できません。");
 const count=model.getModuleCount(),quiet=4,module=size/(count+quiet*2);
 pdf.setFillColor(255,255,255);pdf.rect(x,y,size,size,"F");
 pdf.setFillColor(0,0,0);
 for(let row=0;row<count;row++){
  for(let col=0;col<count;col++){
   if(model.isDark(row,col))pdf.rect(x+(col+quiet)*module,y+(row+quiet)*module,module+0.002,module+0.002,"F");
  }
 }
}
let qrJapaneseFontPromise=null;
async function registerQrJapaneseFont(pdf){
 if(!qrJapaneseFontPromise){
  qrJapaneseFontPromise=(async()=>{
   const response=await fetch("https://cdn.jsdelivr.net/npm/@reogrid/font-jp@2.0.0/NotoSansJP-Regular.ttf");
   if(!response.ok)throw new Error("日本語フォントを取得できませんでした。");
   const bytes=new Uint8Array(await response.arrayBuffer());
   let binary="";
   const chunk=0x8000;
   for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,i+chunk));
   return btoa(binary);
  })().catch(error=>{qrJapaneseFontPromise=null;throw error;});
 }
 const base64=await qrJapaneseFontPromise;
 pdf.addFileToVFS("NotoSansJP-Regular.ttf",base64);
 pdf.addFont("NotoSansJP-Regular.ttf","NotoSansJP","normal");
 pdf.setFont("NotoSansJP","normal");
}
function drawQrText(pdf,text,x,y,width,fontSize,maxLines=2){
 const value=String(text||"");if(!value)return;
 let size=fontSize,lines=[];
 pdf.setFont("NotoSansJP","normal");
 while(size>=4.5){
  pdf.setFontSize(size);lines=pdf.splitTextToSize(value,width);
  if(lines.length<=maxLines)break;
  size-=0.5;
 }
 pdf.setFontSize(size);
 pdf.text(lines.slice(0,maxLines),x,y,{baseline:"alphabetic",lineHeightFactor:1.12});
}
async function downloadSelectedQrPdf(){
 if(!qrReady){showError("QRコードの準備が完了していません。");return;}
 const rows=allStudents.filter(s=>selectedStudentIds.has(String(s.id)));
 if(!rows.length){showError("PDFにする生徒が選択されていません。");return;}
 const root=document.getElementById("qrPrintSheets");
 if(!root.querySelector(".qr-print-code svg")){showError("QRコードを生成できませんでした。");return;}
 if(!window.jspdf?.jsPDF){showError("PDF作成ライブラリを読み込めません。再読み込みしてください。");return;}
 const btn=document.getElementById("printButton");btn.disabled=true;
 try{
  setStatus("PDFを作成しています...");
  const pdf=new window.jspdf.jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
  pdf.setFont("HeiseiKakuGo-W5","normal");
  const logo=await loadQrLogoDataForPdf();
  const testName=String(document.getElementById("testName")?.value||"").trim();
  const pageCount=Math.ceil(rows.length/3);
  const pageWidth=210,bandHeight=99,gridLeft=20,stickerWidth=30,stickerHeight=20,colStep=35,rowStep=25;
  for(let pageIndex=0;pageIndex<pageCount;pageIndex++){
   if(pageIndex>0)pdf.addPage("a4","portrait");
   for(let slot=0;slot<3;slot++){
    const student=rows[pageIndex*3+slot];if(!student)continue;
    const bandY=slot*bandHeight;
    // Header: original left logo/test-name block is preserved.
    if(logo){
     const maxW=35,maxH=12.7,ratio=Math.min(maxW/logo.width,maxH/logo.height);
     const w=logo.width*ratio,h=logo.height*ratio;
     pdf.addImage(logo.data,"PNG",20,bandY+(20-h)/2,w,h,undefined,"NONE");
    }
    pdf.setFont("HeiseiKakuGo-W5","normal");pdf.setFontSize(12);pdf.setTextColor(0,0,0);
    if(testName)pdf.text(testName.slice(0,55),20+(logo?40:0),bandY+13,{maxWidth:75});
    // Only the grade/class/name block is right-aligned, as requested.
    pdf.setFontSize(9.75);
    const gradeClass=[student.grade||"未設定",student.class_name||"未設定"].join("　");
    pdf.text(gradeClass,190,bandY+9.5,{align:"right",maxWidth:50});
    pdf.text(String(student.name||""),190,bandY+16,{align:"right",maxWidth:50});
    for(let n=0;n<15;n++){
     const col=n%5,row=Math.floor(n/5);
     const sx=gridLeft+col*colStep,sy=bandY+24+row*rowStep;
     const qrSize=11.64,qx=sx+1,qy=sy+(stickerHeight-qrSize)/2;
     drawQrCodePdf(pdf,student.student_no,qx,qy,qrSize);
     const tx=sx+14.62,tw=12.95;
     drawQrText(pdf,student.student_no,tx,sy+9.0,tw,6,2);
     drawQrText(pdf,student.name,tx,sy+12.0,tw,6.75,2);
    }
   }
   setStatus("PDFを作成しています... "+(pageIndex+1)+"/"+pageCount+"ページ");
  }
  const label=String(testName||"生徒QR").trim().replace(/[\\/:*?"<>|]/g,"_").slice(0,50)||"生徒QR";
  pdf.save(label+"_QRシール.pdf");
  setStatus("PDFをダウンロードしました。対象："+rows.length+"名／"+pageCount+"ページ");
 }catch(e){console.error("QR PDF:",e);showError("PDFの作成に失敗しました："+(e.message||e));}
 finally{btn.disabled=false;}
}
function setStatus(m,error=false){const e=document.getElementById("status");if(e){e.textContent=m;e.className=error?"status error":"status";}}
function showError(m){console.error("QR:",m);setStatus(m,true);}
