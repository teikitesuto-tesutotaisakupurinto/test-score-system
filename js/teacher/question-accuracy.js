"use strict";
let qaDb=null,qaTests=[],qaSubjects=[],qaRows=[];
document.addEventListener("DOMContentLoaded",initializeQuestionAccuracy);
async function initializeQuestionAccuracy(){
 try{
  qaDb=window.supabaseClient||window.SB;if(!qaDb)throw new Error("Supabase Clientが初期化されていません。");
  const auth=await requireRole("teacher");if(!auth)return;
  const name=document.getElementById("teacherName");if(name)name.textContent=auth.profile?.name||"先生";
  document.getElementById("logoutButton")?.addEventListener("click",async()=>logout());
  document.getElementById("testSelect")?.addEventListener("change",loadQuestionSubjects);
  document.getElementById("reloadButton")?.addEventListener("click",loadQuestionAccuracy);
  await loadQuestionTests();
 }catch(error){console.error("問題別正答率分析:",error);setQaMessage(error.message||"分析画面を読み込めませんでした。",true);}
}
async function loadQuestionTests(){
 setQaMessage("テスト一覧を取得しています...");
 const {data,error}=await qaDb.from("tests").select("id,name,test_date,grade,class_name").is("deleted_at",null).order("test_date",{ascending:false,nullsFirst:false}).order("created_at",{ascending:false});
 if(error)throw error;qaTests=data||[];
 const select=document.getElementById("testSelect");select.replaceChildren(new Option("テストを選択してください",""));
 qaTests.forEach(test=>select.add(new Option([test.name,test.grade,test.class_name].filter(Boolean).join(" / "),test.id)));
 setQaMessage(qaTests.length?"テストを選択してください。":"登録されているテストがありません。");
}
async function loadQuestionSubjects(){
 const testId=document.getElementById("testSelect").value,select=document.getElementById("subjectSelect"),button=document.getElementById("reloadButton");
 select.disabled=true;button.disabled=true;select.replaceChildren(new Option("教科を読み込み中...",""));qaSubjects=[];qaRows=[];renderQuestionAccuracy();
 if(!testId){select.replaceChildren(new Option("テストを選択してください",""));return;}
 const {data,error}=await qaDb.from("test_subjects").select("id,subject_name,sort_order").eq("test_id",testId).order("sort_order",{ascending:true});
 if(error)throw error;qaSubjects=data||[];
 select.replaceChildren(new Option("教科を選択してください",""));qaSubjects.forEach(subject=>select.add(new Option(subject.subject_name,subject.id)));
 select.disabled=false;button.disabled=false;setQaMessage(qaSubjects.length?"教科を選択して「分析する」を押してください。":"このテストに教科が登録されていません。");
}
async function loadQuestionAccuracy(){
 const testId=document.getElementById("testSelect").value,subjectId=document.getElementById("subjectSelect").value;
 if(!testId||!subjectId){setQaMessage("テストと教科を選択してください。",true);return;}
 setQaMessage("問題別の集計を取得しています...");document.getElementById("reloadButton").disabled=true;
 try{
  const {data,error}=await qaDb.rpc("get_test_question_accuracy",{p_test_id:testId,p_subject_id:subjectId});
  if(error)throw error;qaRows=data||[];renderQuestionAccuracy();
  const count=Math.max(0,...qaRows.map(row=>Number(row.marked_count)||0));
  setQaMessage(qaRows.length?qaRows.length+"問を集計しました。最新答案・採点済みデータを使用しています。":"対象となる採点済みの問題がありません。");
 }catch(error){console.error("問題別正答率取得:",error);qaRows=[];renderQuestionAccuracy();setQaMessage(error.message||"問題別正答率を取得できませんでした。",true);}
 finally{document.getElementById("reloadButton").disabled=false;}
}
function renderQuestionAccuracy(){
 const body=document.getElementById("questionRows");body.replaceChildren();
 const valid=qaRows.filter(row=>Number(row.marked_count)>0);
 const avgCorrect=valid.length?valid.reduce((sum,row)=>sum+Number(row.correct_rate||0),0)/valid.length:null;
 const avgAchievement=valid.length?valid.reduce((sum,row)=>sum+Number(row.achievement_rate||0),0)/valid.length:null;
 document.getElementById("questionCount").textContent=qaRows.length?qaRows.length.toLocaleString("ja-JP"):"—";
 document.getElementById("markedCount").textContent=valid.length?Math.max(...valid.map(row=>Number(row.marked_count)||0)).toLocaleString("ja-JP"):"—";
 document.getElementById("averageCorrect").textContent=avgCorrect===null?"—":avgCorrect.toFixed(1)+"%";
 document.getElementById("averageAchievement").textContent=avgAchievement===null?"—":avgAchievement.toFixed(1)+"%";
 if(!qaRows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=6;td.className="qa-empty";td.textContent="分析データがありません。";tr.appendChild(td);body.appendChild(tr);return;}
 qaRows.forEach(row=>{
  const tr=document.createElement("tr");
  const label=document.createElement("td");label.className="qa-question";label.textContent=formatQuestionLabel(row);tr.appendChild(label);
  addQaCell(tr,formatQaNumber(row.max_points)+"点","qa-num");
  addQaCell(tr,Number(row.marked_count||0).toLocaleString("ja-JP")+"人","qa-num");
  addQaCell(tr,Number(row.correct_count||0).toLocaleString("ja-JP")+"人","qa-num");
  tr.appendChild(createQaRateCell(row.correct_rate));
  tr.appendChild(createQaRateCell(row.achievement_rate));
  body.appendChild(tr);
 });
}
function formatQuestionLabel(row){
 const label=String(row.question_label||"").trim();if(label)return label;
 const major=Number(row.major_no),minor=Number(row.minor_no);
 if(Number.isFinite(major)&&major>0)return "大問"+major+(Number.isFinite(minor)&&minor>0?"（"+minor+"）":"");
 return "問題";
}
function createQaRateCell(value){
 const td=document.createElement("td");td.className="qa-rate";
 if(value===null||value===undefined){td.textContent="未集計";return td;}
 const rate=Math.max(0,Math.min(100,Number(value)||0));
 const valueEl=document.createElement("div");valueEl.className="qa-rate-value";valueEl.textContent=rate.toFixed(1)+"%";
 const track=document.createElement("div");track.className="qa-track";
 const fill=document.createElement("div");fill.className="qa-fill";fill.style.width=rate+"%";track.appendChild(fill);
 td.append(valueEl,track);return td;
}
function addQaCell(row,value,className=""){const td=document.createElement("td");td.textContent=value;if(className)td.className=className;row.appendChild(td);}
function formatQaNumber(value){const n=Number(value);return Number.isFinite(n)?n.toLocaleString("ja-JP",{maximumFractionDigits:2}):"0";}
function setQaMessage(value,isError=false){const el=document.getElementById("message");el.textContent=value;el.classList.toggle("error",isError);}
