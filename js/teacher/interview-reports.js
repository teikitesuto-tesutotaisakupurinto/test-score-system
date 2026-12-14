"use strict";
let DB=null, students=[], tests=[], subjects=[], answerRows=[], scoreRows=[], boxRows=[];
let selectedStudentIds=new Set(), charts=[];
const $=id=>document.getElementById(id);
document.addEventListener("DOMContentLoaded",init);
async function init(){
 try{
  DB=window.supabaseClient||window.SB;
  if(!DB)throw new Error("Supabase Clientを初期化できません。");
  const auth=await requireRole("teacher");if(!auth)return;
  $("teacherName").textContent=auth.profile?.name||"先生";
  bind();await loadData();renderStudents();
 }catch(e){console.error(e);$("selectionCount").textContent=e.message||"読み込みに失敗しました。";}
}
function bind(){
 ["gradeFilter","classFilter","studentSearch"].forEach(id=>$(id).addEventListener(id==="studentSearch"?"input":"change",()=>{renderStudents();renderReports();}));
 $("selectVisible").addEventListener("click",()=>{visibleStudents().forEach(s=>selectedStudentIds.add(s.id));renderStudents();renderReports();});
 $("clearSelection").addEventListener("click",()=>{selectedStudentIds.clear();renderStudents();renderReports();});
 $("printReports").addEventListener("click",exportReportsPdf);
 ["dateFrom","dateTo"].forEach(id=>$(id).addEventListener("change",renderReports));
}
async function allRows(query){let out=[];for(let from=0;;from+=1000){const {data,error}=await query(from,from+999);if(error)throw error;out.push(...(data||[]));if(!data||data.length<1000)break;}return out;}
async function loadData(){
 students=await allRows((a,b)=>DB.from("students").select("id,student_no,name,grade,class_name,active").eq("active",true).order("student_no").range(a,b));
 tests=await allRows((a,b)=>DB.from("tests").select("id,name,test_date,grade,class_name,max_score,status,results_published").order("test_date",{ascending:true}).range(a,b));
 const ids=tests.map(t=>t.id);if(!ids.length)return;
 for(let i=0;i<ids.length;i+=150){
  const chunk=ids.slice(i,i+150);
  const [ar,sr,br,tr]=await Promise.all([
   DB.from("answer_sheets").select("id,test_id,student_id,subject_id,status").in("test_id",chunk).not("student_id","is",null),
   DB.from("test_subjects").select("id,test_id,subject_name,sort_order").in("test_id",chunk).order("sort_order"),
   DB.from("layout_boxes").select("id,test_id,subject_id,box_type,box_role,label,points").in("test_id",chunk).eq("box_type","answer"),
   DB.from("tests").select("id,test_date").in("id",chunk)
  ]);
  for(const x of [ar,sr,br,tr])if(x.error)throw x.error;
  answerRows.push(...(ar.data||[]));subjects.push(...(sr.data||[]));boxRows.push(...(br.data||[]));
 }
 const answerIds=answerRows.map(a=>a.id);
 for(let i=0;i<answerIds.length;i+=150){
  const {data,error}=await DB.from("scores").select("answer_sheet_id,question_id,layout_box_id,score,status").in("answer_sheet_id",answerIds.slice(i,i+150));
  if(error)throw error;scoreRows.push(...(data||[]));
 }
 const grades=[...new Set(students.map(s=>s.grade).filter(Boolean))].sort();
 const classes=[...new Set(students.map(s=>s.class_name).filter(Boolean))].sort();
 $("gradeFilter").innerHTML='<option value="">すべて</option>'+grades.map(v=>opt(v)).join("");
 $("classFilter").innerHTML='<option value="">すべて</option>'+classes.map(v=>opt(v)).join("");
}
function opt(v){return '<option value="'+esc(v)+'">'+esc(v)+'</option>';}
function visibleStudents(){
 const g=$("gradeFilter").value,c=$("classFilter").value,q=$("studentSearch").value.trim().toLowerCase();
 return students.filter(s=>(!g||s.grade===g)&&(!c||s.class_name===c)&&(!q||(s.name+" "+s.student_no).toLowerCase().includes(q)));
}
function renderStudents(){
 const rows=visibleStudents();
 $("studentList").innerHTML=rows.map(s=>'<label class="student-option"><input type="checkbox" data-student="'+esc(s.id)+'" '+(selectedStudentIds.has(s.id)?"checked":"")+'><span>'+esc(s.name)+'<small style="display:block;color:#64748b">'+esc(s.grade||"")+' '+esc(s.class_name||"")+' / '+esc(s.student_no||"")+'</small></span></label>').join("")||'<div class="empty">該当する生徒がいません。</div>';
 $("studentList").querySelectorAll("[data-student]").forEach(el=>el.addEventListener("change",()=>{el.checked?selectedStudentIds.add(el.dataset.student):selectedStudentIds.delete(el.dataset.student);updateCount();renderReports();}));
 updateCount();
 renderReports();
}
function updateCount(){$("selectionCount").textContent=selectedStudentIds.size+"人選択中";}
function renderReports(){
 charts.forEach(c=>c.destroy());charts=[];
 const from=$("dateFrom").value,to=$("dateTo").value;
 const selected=students.filter(s=>selectedStudentIds.has(s.id));
 if(!selected.length){$("reportList").innerHTML='<div class="empty">生徒を選択すると資料が自動作成されます。</div>';$("printReports").disabled=true;return;}
 $("reportList").innerHTML=selected.map((s,i)=>buildReport(s,i,from,to)).join("");
 selected.forEach((s,i)=>drawCharts(s,i,from,to));
 $("printReports").disabled=false;
}
function getStudentData(student,from,to){
 const ids=new Set(answerRows.filter(a=>a.student_id===student.id&&["marked","published"].includes(a.status)).map(a=>a.id));
 const rows=[];
 for(const a of answerRows){
  if(!ids.has(a.id))continue;
  const t=tests.find(x=>x.id===a.test_id);if(!t||!t.test_date||(from&&t.test_date<from)||(to&&t.test_date>to))continue;
  const subject=subjects.find(x=>x.id===a.subject_id);if(!subject)continue;
  const scores=scoreRows.filter(x=>x.answer_sheet_id===a.id&&x.status!=="unmarked");
  const score=scores.reduce((n,x)=>n+Number(x.score||0),0);
  const boxMax=boxRows.filter(b=>b.test_id===a.test_id&&b.subject_id===a.subject_id&&["answer","minor"].includes(b.box_role||"answer")&&!["小計","合計","QR","氏名","生徒番号"].includes(b.label)).reduce((n,b)=>n+Number(b.points||0),0);
  const max=boxMax||Number(t.max_score||0);
  rows.push({test:t,subject:subject.subject_name,score,max,rate:max>0?score/max*100:null});
 }
 return rows.sort((a,b)=>String(a.test.test_date).localeCompare(String(b.test.test_date)));
}
function buildReport(s,i,from,to){
 const rows=getStudentData(s,from,to),total=rows.reduce((n,r)=>n+r.score,0),max=rows.reduce((n,r)=>n+r.max,0);
 const dates=[...new Set(rows.map(r=>r.test.test_date))];
 const rate=max?total/max*100:null;
 const subjectRows=[...new Set(rows.map(r=>r.subject))].map(name=>{const rs=rows.filter(r=>r.subject===name);const p=rs.reduce((n,r)=>n+r.score,0),m=rs.reduce((n,r)=>n+r.max,0);return {name,score:p,max:m,rate:m?p/m*100:null};});
 return '<article class="report-page"><div class="report-head"><h2>成績面談資料</h2><span>作成日 '+new Date().toLocaleDateString("ja-JP")+'</span></div><div class="student-meta"><strong>'+esc(s.name)+'</strong><span>学年：'+esc(s.grade||"—")+'</span><span>クラス：'+esc(s.class_name||"—")+'</span><span>生徒番号：'+esc(s.student_no||"—")+'</span><span>対象期間：'+esc(from||"全期間")+' ～ '+esc(to||"現在")+'</span></div><div class="report-charts"><div class="chart-panel"><h3>成績推移（得点率）</h3><canvas id="trend-'+i+'"></canvas></div><div class="chart-panel"><h3>教科別平均得点率（本人・テスト平均）</h3><canvas id="subjects-'+i+'"></canvas></div></div><table class="report-table"><thead><tr><th>実施日</th><th>テスト</th><th>教科</th><th>得点</th><th>満点</th><th>得点率</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.test.test_date)+'</td><td>'+esc(r.test.name)+'</td><td>'+esc(r.subject)+'</td><td>'+fmt(r.score)+'</td><td>'+fmt(r.max)+'</td><td>'+(r.rate===null?"—":r.rate.toFixed(1)+"%")+'</td></tr>').join("")+'</tbody></table>'+(rows.length?"":'<div class="empty">対象期間内に採点済み・公開済みの成績データがありません。</div>')+'</article>';
}
function drawCharts(s,i,from,to){
 const rows=getStudentData(s,from,to),trend=document.getElementById("trend-"+i),sub=document.getElementById("subjects-"+i);
 if(!trend||!sub||!window.Chart)return;
 const labels=rows.map(r=>r.test.test_date+" "+r.subject);
 charts.push(new Chart(trend,{type:"line",data:{labels,datasets:[{label:"得点率",data:rows.map(r=>r.rate),borderColor:"#2563eb",backgroundColor:"rgba(37,99,235,.12)",tension:.25,spanGaps:true}]},options:{responsive:true,maintainAspectRatio:false,scales:{y:{min:0,max:100,ticks:{callback:v=>v+"%"}}},plugins:{legend:{display:false}}}}));
 const names=[...new Set(rows.map(r=>r.subject))];
 const studentAverages=names.map(name=>{
  const rs=rows.filter(r=>r.subject===name&&r.rate!==null);
  return rs.length?rs.reduce((n,r)=>n+r.rate,0)/rs.length:null;
 });
 // 各テスト・各教科の受験者平均得点率を先に算出し、そのテスト平均をさらに平均する。
 const testAverages=names.map(name=>{
  const testIds=[...new Set(rows.filter(r=>r.subject===name).map(r=>r.test.id))];
  const perTest=testIds.map(testId=>{
   const candidates=answerRows.filter(a=>a.test_id===testId&&a.subject_id===subjects.find(x=>x.subject_name===name&&x.test_id===testId)?.id&&["marked","published"].includes(a.status));
   const rates=candidates.map(a=>{
    const scores=scoreRows.filter(x=>x.answer_sheet_id===a.id&&x.status!=="unmarked");
    const score=scores.reduce((n,x)=>n+Number(x.score||0),0);
    const max=boxRows.filter(b=>b.test_id===a.test_id&&b.subject_id===a.subject_id&&["answer","minor"].includes(b.box_role||"answer")&&!["小計","合計","QR","氏名","生徒番号"].includes(b.label)).reduce((n,b)=>n+Number(b.points||0),0)||Number(tests.find(t=>t.id===a.test_id)?.max_score||0);
    return max>0?score/max*100:null;
   }).filter(v=>v!==null);
   return rates.length?rates.reduce((n,v)=>n+v,0)/rates.length:null;
  }).filter(v=>v!==null);
  return perTest.length?perTest.reduce((n,v)=>n+v,0)/perTest.length:null;
 });
 charts.push(new Chart(sub,{type:"radar",data:{labels:names,datasets:[
  {label:"本人のテスト平均",data:studentAverages,borderColor:"#2563eb",backgroundColor:"rgba(37,99,235,.18)",pointBackgroundColor:"#2563eb"},
  {label:"各テストの受験者平均の平均",data:testAverages,borderColor:"#0f766e",backgroundColor:"rgba(15,118,110,.12)",pointBackgroundColor:"#0f766e"}
 ]},options:{responsive:true,maintainAspectRatio:false,scales:{r:{min:0,max:100,ticks:{stepSize:20,callback:v=>v+"%"},pointLabels:{font:{size:12}}}},plugins:{legend:{display:true,position:"bottom"}}}}));
}
function fmt(v){return Number(v||0).toLocaleString("ja-JP",{maximumFractionDigits:1});}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

async function exportReportsPdf(){
 const button=$("printReports");
 if(!selectedStudentIds.size)return;
 if(typeof window.html2pdf!=="function"){
  alert("PDF作成機能を読み込めませんでした。通信を確認して再読み込みしてください。");
  return;
 }
 button.disabled=true;
 const originalText=button.textContent;
 button.textContent="PDFを作成中…";
 $("selectionCount").textContent="選択した生徒のPDFを作成しています…";
 document.body.classList.add("pdf-exporting");
 try{
  renderReports();
  if(document.fonts&&document.fonts.ready)await document.fonts.ready;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const filename="生徒別面談資料_"+new Date().toISOString().slice(0,10)+".pdf";
  await window.html2pdf().set({
   margin:[8,8,8,8],
   filename,
   image:{type:"jpeg",quality:0.98},
   html2canvas:{scale:2,useCORS:true,backgroundColor:"#ffffff",windowWidth:1100,scrollX:0,scrollY:0},
   jsPDF:{unit:"mm",format:"a4",orientation:"landscape"},
   pagebreak:{mode:["css","legacy"]}
  }).from($("reportList")).save();
 }catch(error){
  console.error("面談資料PDF出力エラー",error);
  alert("PDFの作成に失敗しました。時間をおいて再度お試しください。");
 }finally{
  document.body.classList.remove("pdf-exporting");
  button.textContent=originalText;
  button.disabled=selectedStudentIds.size===0;
  updateCount();
 }
}
