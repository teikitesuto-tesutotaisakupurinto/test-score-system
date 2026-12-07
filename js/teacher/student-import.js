"use strict";

let DB=null;
let importStudents=[];
let importing=false;
const csvFile=document.getElementById("csvFile");
const previewButton=document.getElementById("previewButton");
const importButton=document.getElementById("importButton");
const previewArea=document.getElementById("previewArea");
const previewRows=document.getElementById("previewRows");
const previewCount=document.getElementById("previewCount");
const message=document.getElementById("message");
const progressArea=document.getElementById("importProgress");
const progressBar=document.getElementById("progressBar");
const progressText=document.getElementById("progressText");

document.addEventListener("DOMContentLoaded",initializeImport,{once:true});

async function initializeImport(){
  try{
    DB=window.__APP_SUPABASE_CLIENT__||window.supabaseClient||window.SB;
    if(!DB)throw new Error("Supabase Clientが初期化されていません。");
    const auth=await window.requireRole("teacher");
    if(!auth)return;
    const name=document.getElementById("teacherName");
    if(name)name.textContent=auth.profile?.name||"先生";
    document.getElementById("logoutButton")?.addEventListener("click",()=>window.logout());
    document.getElementById("downloadTemplateButton")?.addEventListener("click",downloadStudentCsvTemplate);
    csvFile?.addEventListener("change",()=>{
      importStudents=[];previewArea.style.display="none";importButton.disabled=true;showMessage("");
    });
    previewButton?.addEventListener("click",previewCsv);
    importButton?.addEventListener("click",importCsv);
  }catch(error){console.error("student-import:",error);showMessage(error.message||"CSV一括登録画面を起動できませんでした。",true);}
}

function downloadStudentCsvTemplate(){
  const rows=[["氏名","学年","クラス","市区町村","学校名"],["山田太郎","中3","1組","福岡市東区","〇〇中学校"],["佐藤花子","中2","2組","",""]];
  const csv="\uFEFF"+rows.map(row=>row.map(value=>{
    const cell=String(value??"");
    return /[",\r\n]/.test(cell)?'"'+cell.replace(/"/g,'""')+'"':cell;
  }).join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download="生徒登録テンプレート.csv";
  document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

async function readFile(file){
  const buffer=await file.arrayBuffer(),bytes=new Uint8Array(buffer);
  if(bytes[0]===255&&bytes[1]===254)return new TextDecoder("utf-16le").decode(buffer).replace(/^\uFEFF/,"");
  if(bytes[0]===254&&bytes[1]===255)return new TextDecoder("utf-16be").decode(buffer).replace(/^\uFEFF/,"");
  try{return new TextDecoder("utf-8",{fatal:true}).decode(buffer).replace(/^\uFEFF/,"");}
  catch(_){try{return new TextDecoder("shift_jis").decode(buffer).replace(/^\uFEFF/,"");}
    catch(error){throw new Error("CSVの文字コードを読み取れません。UTF-8またはShift-JISで保存してください。");}}
}

function splitCSV(text){
  const rows=[];let row=[],cell="",quoted=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(ch==='"'){
      if(quoted&&text[i+1]==='"'){cell+='"';i++;}
      else quoted=!quoted;
    }else if(ch===","&&!quoted){row.push(cell);cell="";}
    else if((ch==="\n"||ch==="\r")&&!quoted){
      if(ch==="\r"&&text[i+1]==="\n")i++;
      row.push(cell);if(row.some(v=>v.trim()!==""))rows.push(row);
      row=[];cell="";
    }else cell+=ch;
  }
  if(quoted)throw new Error("CSVの引用符が閉じられていません。");
  row.push(cell);if(row.some(v=>v.trim()!==""))rows.push(row);
  return rows;
}

function parseCSV(text){
  const rows=splitCSV(String(text||"").replace(/^\uFEFF/,""));
  if(rows.length<2)throw new Error("CSVに登録データがありません。");
  const normalize=v=>String(v??"").replace(/^\uFEFF/,"").trim().replace(/[\s　_-]/g,"").toLowerCase();
  const headers=rows[0].map(normalize);
  const find=names=>headers.findIndex(h=>names.some(n=>h===normalize(n)));
  const ix={name:find(["氏名","名前","name"]),grade:find(["学年","grade"]),className:find(["クラス","class","class_name"]),municipality:find(["市区町村","自治体","municipality"]),schoolName:find(["学校","学校名","school","school_name"])};
  if(ix.name<0)throw new Error("「氏名」列がありません。テンプレートCSVを使用してください。");
  const result=rows.slice(1).map((row,index)=>{
    const get=i=>i>=0?String(row[i]??"").trim():"";
    return {rowNumber:index+2,name:get(ix.name),grade:get(ix.grade),className:get(ix.className),municipality:get(ix.municipality),schoolName:get(ix.schoolName)};
  });
  const invalid=result.filter(s=>!s.name);
  if(invalid.length)throw new Error("氏名が空欄の行があります（"+invalid.map(s=>s.rowNumber+"行目").join("、")+"）。");
  return result;
}

async function previewCsv(){
  if(importing)return;
  const file=csvFile?.files?.[0];
  if(!file){showMessage("CSVファイルを選択してください。",true);return;}
  previewButton.disabled=true;
  try{
    importStudents=parseCSV(await readFile(file));
    renderPreview();importButton.disabled=false;
    showMessage(importStudents.length+"人を登録できます。内容を確認してください。");
  }catch(error){importStudents=[];importButton.disabled=true;previewArea.style.display="none";showMessage(error.message||"CSVを読み込めませんでした。",true);}
  finally{previewButton.disabled=false;}
}

function renderPreview(){
  previewRows.innerHTML=importStudents.map(student=>"<tr><td>"+escapeHtml(student.name)+"</td><td>"+escapeHtml(student.grade)+"</td><td>"+escapeHtml(student.className)+"</td><td>"+escapeHtml(student.municipality)+"</td><td>"+escapeHtml(student.schoolName)+"</td></tr>").join("");
  previewCount.textContent=importStudents.length+"件";
  previewArea.style.display="block";
}

async function importCsv(){
  if(importing||!importStudents.length)return;
  if(!window.confirm(importStudents.length+"人を登録します。よろしいですか？"))return;
  importing=true;setControlsDisabled(true);progressArea.classList.add("show");
  let inserted=0;
  try{
    const chunkSize=100;
    for(let start=0;start<importStudents.length;start+=chunkSize){
      const chunk=importStudents.slice(start,start+chunkSize);
      const rows=chunk.map(s=>({name:s.name,grade:s.grade||null,class_name:s.className||null,municipality:s.municipality||null,school_name:s.schoolName||null}));
      const {data,error}=await DB.from("students").insert(rows).select("id,student_no,name");
      if(error)throw error;
      inserted+=(data||[]).length;
      updateProgress(Math.min(start+chunk.length,importStudents.length),importStudents.length);
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    showMessage(inserted+"人の生徒を登録しました。生徒番号は生徒一覧で確認できます。");
    importStudents=[];importButton.disabled=true;
    setTimeout(()=>{location.href="/teacher/students";},900);
  }catch(error){
    console.error("student import:",error);
    showMessage(inserted>0?inserted+"人の登録が完了しましたが、残りの登録でエラーが発生しました。詳細："+(error.message||"不明なエラー"):error.message||"一括登録に失敗しました。",true);
  }finally{importing=false;setControlsDisabled(false);}
}

function updateProgress(current,total){
  const percent=total?Math.round(current/total*100):0;
  progressBar.style.width=percent+"%";progressText.textContent=current+" / "+total+"人 ("+percent+"%)";
}
function setControlsDisabled(disabled){
  if(csvFile)csvFile.disabled=disabled;
  if(previewButton)previewButton.disabled=disabled;
  if(importButton){importButton.disabled=disabled||!importStudents.length;importButton.textContent=disabled?"登録中...":"登録する";}
}
function showMessage(text,error=false){
  if(!message)return;message.textContent=text;
  message.className=error?"import-message error":text?"import-message success":"import-message";
}
function escapeHtml(value){
  return String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");
}
