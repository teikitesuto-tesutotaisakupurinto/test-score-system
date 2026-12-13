"use strict";
let scoreHistoryDb=null,scoreHistoryRows=[],scoreHistoryActors=new Map();
document.addEventListener("DOMContentLoaded",initializeScoreHistory);
async function initializeScoreHistory(){
 try{
  scoreHistoryDb=window.supabaseClient||window.SB;
  if(!scoreHistoryDb)throw new Error("Supabase Clientが初期化されていません。");
  const auth=await requireRole("teacher");if(!auth)return;
  const name=document.getElementById("teacherName");if(name)name.textContent=auth.profile?.name||"先生";
  document.getElementById("logoutButton")?.addEventListener("click",async()=>logout());
  document.getElementById("reloadButton")?.addEventListener("click",loadScoreHistory);
  document.getElementById("testFilter")?.addEventListener("change",renderScoreHistory);
  document.getElementById("searchInput")?.addEventListener("input",renderScoreHistory);
  await loadScoreHistory();
 }catch(error){console.error("採点変更履歴:",error);setHistoryMessage(error.message||"採点変更履歴を読み込めませんでした。",true);}
}
async function loadScoreHistory(){
 setHistoryMessage("採点変更履歴を取得しています...");
 const all=[],size=500;
 for(let offset=0;;offset+=size){
  const {data,error}=await scoreHistoryDb.from("score_change_history").select("id,score_id,answer_sheet_id,test_id,student_id,layout_box_id,question_id,action_type,old_score,new_score,old_status,new_status,changed_by,changed_at,test_name,student_no,student_name,question_label,max_points").order("changed_at",{ascending:false}).range(offset,offset+size-1);
  if(error)throw error;const page=data||[];all.push(...page);if(page.length<size)break;
 }
 scoreHistoryRows=all;await loadScoreHistoryActors();renderScoreHistoryTests();renderScoreHistorySummary();renderScoreHistory();setHistoryMessage(all.length+"件の採点変更記録を表示しています。");
}
async function loadScoreHistoryActors(){
 const ids=[...new Set(scoreHistoryRows.map(r=>r.changed_by).filter(Boolean))];scoreHistoryActors=new Map();
 for(let i=0;i<ids.length;i+=100){
  const {data,error}=await scoreHistoryDb.from("profiles").select("id,email").in("id",ids.slice(i,i+100));
  if(error){console.warn("変更者情報を取得できませんでした。",error);return;}
  (data||[]).forEach(r=>scoreHistoryActors.set(r.id,r.email||r.id.slice(0,8)));
 }
}
function renderScoreHistoryTests(){
 const el=document.getElementById("testFilter"),selected=el.value,tests=new Map();
 scoreHistoryRows.forEach(r=>{if(r.test_id)tests.set(r.test_id,r.test_name||"名称不明");});
 el.replaceChildren(new Option("すべてのテスト",""));
 [...tests.entries()].sort((a,b)=>a[1].localeCompare(b[1],"ja")).forEach(([id,name])=>el.add(new Option(name,id)));
 if(tests.has(selected))el.value=selected;
}
function renderScoreHistorySummary(){
 document.getElementById("historyTotal").textContent=scoreHistoryRows.length.toLocaleString("ja-JP");
 document.getElementById("scoreChangeCount").textContent=scoreHistoryRows.filter(r=>r.old_score!==null&&r.new_score!==null&&Number(r.old_score)!==Number(r.new_score)).length.toLocaleString("ja-JP");
 document.getElementById("lastChanged").textContent=scoreHistoryRows.length?formatHistoryDate(scoreHistoryRows[0].changed_at):"—";
}
function renderScoreHistory(){
 const body=document.getElementById("historyRows"),testId=document.getElementById("testFilter").value,term=normalizeHistorySearch(document.getElementById("searchInput").value);
 const rows=scoreHistoryRows.filter(r=>{
  if(testId&&r.test_id!==testId)return false;
  const actor=scoreHistoryActors.get(r.changed_by)||"";
  return !term||normalizeHistorySearch([r.test_name,r.student_no,r.student_name,r.question_label,r.action_type,actor,r.old_score,r.new_score].join(" ")).includes(term);
 });
 body.replaceChildren();
 if(!rows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=8;td.className="history-empty";td.textContent=scoreHistoryRows.length?"条件に一致する履歴はありません。":"採点変更履歴はまだありません。";tr.appendChild(td);body.appendChild(tr);return;}
 rows.forEach(r=>{
  const tr=document.createElement("tr");
  addHistoryCell(tr,formatHistoryDate(r.changed_at));addHistoryCell(tr,r.test_name||"—");
  addHistoryCell(tr,[r.student_no,r.student_name].filter(Boolean).join(" / ")||"—");addHistoryCell(tr,r.question_label||"—");
  const action=document.createElement("td"),badge=document.createElement("span");badge.className="history-action"+(r.action_type==="insert"?" insert":r.action_type==="delete"?" delete":"");badge.textContent=r.action_type==="insert"?"採点登録":r.action_type==="delete"?"採点削除":"採点変更";action.appendChild(badge);tr.appendChild(action);
  addHistoryCell(tr,formatHistoryScore(r.old_score,r.old_status,r.max_points));addHistoryCell(tr,formatHistoryScore(r.new_score,r.new_status,r.max_points));
  addHistoryCell(tr,scoreHistoryActors.get(r.changed_by)||(r.changed_by?r.changed_by.slice(0,8):"—"));body.appendChild(tr);
 });
}
function addHistoryCell(tr,value){const td=document.createElement("td");td.textContent=value;tr.appendChild(td);}
function formatHistoryScore(score,status,max){
 if(score===null||score===undefined)return status==="marked"?"—":"未採点";
 const n=Number(score),v=Number.isFinite(n)?n.toLocaleString("ja-JP",{maximumFractionDigits:2}):"—";
 return max==null?v+"点":v+" / "+Number(max).toLocaleString("ja-JP",{maximumFractionDigits:2})+"点";
}
function formatHistoryDate(value){if(!value)return"—";const d=new Date(value);return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("ja-JP",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(d);}
function normalizeHistorySearch(value){return String(value||"").normalize("NFKC").replace(/\s+/g,"").toLocaleLowerCase();}
function setHistoryMessage(value,isError=false){const el=document.getElementById("message");el.textContent=value;el.classList.toggle("error",isError);}
