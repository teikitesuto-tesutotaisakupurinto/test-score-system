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
 tests=await allRows((a,b)=>DB.from("tests").select("id,name,test_date,grade,class_name,max_score,status,results_published,academic_year_id").order("test_date",{ascending:true}).range(a,b));
 const ids=tests.map(t=>t.id);if(!ids.length)return;
 for(let i=0;i<ids.length;i+=150){
  const chunk=ids.slice(i,i+150);
  const [ar,sr,br]=await Promise.all([
   DB.from("answer_sheets").select("id,test_id,student_id,subject_id,status").in("test_id",chunk).not("student_id","is",null),
   DB.from("test_subjects").select("id,test_id,subject_name,sort_order").in("test_id",chunk).order("sort_order"),
   DB.from("layout_boxes").select("id,test_id,subject_id,box_type,box_role,label,points").in("test_id",chunk).eq("box_type","answer")
  ]);
  for(const x of [ar,sr,br])if(x.error)throw x.error;
  answerRows.push(...(ar.data||[]));subjects.push(...(sr.data||[]));boxRows.push(...(br.data||[]));
 }
 const answerIds=answerRows.map(a=>a.id);
 for(let i=0;i<answerIds.length;i+=150){
  const {data,error}=await DB.from("scores").select("answer_sheet_id,question_id,layout_box_id,score,status").in("answer_sheet_id",answerIds.slice(i,i+150));
  if(error)throw error;scoreRows.push(...(data||[]));
 }
 const grades=[...new Set(students.map(s=>s.grade).filter(Boolean))].sort();
 const classes=[...new Set(students.map(s=>s.class_name).filter(Boolean))].sort();
 $("gradeFilter").innerHTML='<option value="">すべて</option>'+grades.map(opt).join("");
 $("classFilter").innerHTML='<option value="">すべて</option>'+classes.map(opt).join("");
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
 updateCount();renderReports();
}
function updateCount(){$("selectionCount").textContent=selectedStudentIds.size+"人選択中";}
function renderReports(){
 charts.forEach(c=>c.destroy());charts=[];
 const from=$("dateFrom").value,to=$("dateTo").value;
 const selected=students.filter(s=>selectedStudentIds.has(s.id));
 if(!selected.length){$("reportList").innerHTML='<div class="empty">生徒を選択すると保護者面談資料を自動作成します。</div>';$("printReports").disabled=true;return;}
 $("reportList").innerHTML=selected.map((s,i)=>buildReport(s,i,from,to)).join("");
 // Off-screen rendering is intentional: keep the pages measurable so Chart.js creates full-size canvases.
 requestAnimationFrame(()=>selected.forEach((s,i)=>drawCharts(s,i,from,to)));
 $("printReports").disabled=false;
}
function scoreForAnswer(answerId){
 return scoreRows.filter(x=>x.answer_sheet_id===answerId&&x.status!=="unmarked").reduce((n,x)=>n+Number(x.score||0),0);
}
function maxFor(testId,subjectId){
 const total=boxRows.filter(b=>b.test_id===testId&&b.subject_id===subjectId&&["answer","minor"].includes(b.box_role||"answer")&&!["小計","合計","QR","氏名","生徒番号"].includes(b.label)).reduce((n,b)=>n+Number(b.points||0),0);
 return total||Number(tests.find(t=>t.id===testId)?.max_score||0);
}
function getStudentData(student,from,to){
 const rows=[];
 for(const a of answerRows){
  if(a.student_id!==student.id||!["marked","published"].includes(a.status))continue;
  const t=tests.find(x=>x.id===a.test_id);if(!t||!t.test_date||(from&&t.test_date<from)||(to&&t.test_date>to))continue;
  const subject=subjects.find(x=>x.id===a.subject_id);if(!subject)continue;
  const score=scoreForAnswer(a.id),max=maxFor(a.test_id,a.subject_id);
  rows.push({test:t,subject:subject.subject_name,subjectId:a.subject_id,score,max,rate:max>0?score/max*100:null});
 }
 return rows.sort((a,b)=>String(a.test.test_date).localeCompare(String(b.test.test_date)));
}
function getCohortAverage(testId,subjectId){
 const candidates=answerRows.filter(a=>a.test_id===testId&&a.subject_id===subjectId&&["marked","published"].includes(a.status));
 const rates=candidates.map(a=>{const max=maxFor(testId,subjectId);return max>0?scoreForAnswer(a.id)/max*100:null;}).filter(v=>v!==null&&Number.isFinite(v));
 return rates.length?rates.reduce((n,v)=>n+v,0)/rates.length:null;
}
function subjectSummary(rows){
 const names=[...new Set(rows.map(r=>r.subject))];
 return names.map(name=>{
  const rs=rows.filter(r=>r.subject===name&&r.rate!==null);
  const studentRate=rs.length?rs.reduce((n,r)=>n+r.rate,0)/rs.length:null;
  const cohortValues=rs.map(r=>getCohortAverage(r.test.id,r.subjectId)).filter(v=>v!==null);
  const cohortRate=cohortValues.length?cohortValues.reduce((n,v)=>n+v,0)/cohortValues.length:null;
  return {name,studentRate,cohortRate,count:rs.length};
 });
}
function buildReport(s,i,from,to){
 const rows=getStudentData(s,from,to),summary=subjectSummary(rows);
 const latest=rows.slice(-1)[0],previous=rows.slice(-2,-1)[0];
 const best=summary.filter(x=>x.studentRate!==null).sort((a,b)=>b.studentRate-a.studentRate)[0];
 const focus=summary.filter(x=>x.studentRate!==null).sort((a,b)=>a.studentRate-b.studentRate)[0];
 const recentText=latest?(previous?(latest.rate>=previous.rate?"直近の得点率は前回より上昇":"直近の得点率は前回より低下"):"比較できる過去のテストがありません"):"採点済みデータがありません";
 const shown=rows.slice(-8).reverse();
 const table=shown.map(r=>'<tr><td>'+esc(r.test.test_date)+'</td><td>'+esc(r.test.name)+'</td><td>'+esc(r.subject)+'</td><td class="num">'+fmt(r.score)+'</td><td class="num">'+fmt(r.max)+'</td><td class="num">'+(r.rate===null?"—":r.rate.toFixed(1)+"%")+'</td></tr>').join("");
 const more=rows.length>8?'<div class="table-note">直近8件を表示。成績推移グラフには対象期間内の全'+rows.length+'件を反映しています。</div>':"";
 return '<article class="report-page" id="report-'+i+'">'+
 '<header class="report-head"><div><div class="report-kicker">保護者面談用 成績レポート</div><h2>学習状況・成績推移</h2></div><div class="report-date">作成日 '+new Date().toLocaleDateString("ja-JP")+'</div></header>'+
 '<section class="student-band"><div class="student-name">'+esc(s.name)+'</div><div>'+esc(s.grade||"学年未設定")+'</div><div>'+esc(s.class_name||"クラス未設定")+'</div><div>生徒番号 '+esc(s.student_no||"—")+'</div><div class="period">対象 '+esc(from||"全期間")+' ～ '+esc(to||"現在")+'</div></section>'+
 '<section class="chart-grid"><div class="chart-panel radar-panel"><div class="panel-heading"><span>教科別バランス</span><small>本人平均と受験者平均（得点率）</small></div><canvas id="radar-'+i+'"></canvas><div id="radar-note-'+i+'" class="chart-note"></div></div>'+
 '<div class="chart-panel trend-panel"><div class="panel-heading"><span>成績推移</span><small>テストごとの得点率・受験者平均</small></div><canvas id="trend-'+i+'"></canvas></div></section>'+
 '<section class="comment-grid"><div class="comment"><small>得意分野</small><strong>'+(best?esc(best.name):"データ不足")+'</strong><span>'+(best?best.studentRate.toFixed(1)+"%":"")+'</span></div><div class="comment"><small>重点確認</small><strong>'+(focus?esc(focus.name):"データ不足")+'</strong><span>'+(focus?focus.studentRate.toFixed(1)+"%":"")+'</span></div><div class="comment recent"><small>直近の変化</small><strong>'+esc(recentText)+'</strong></div></section>'+
 '<section class="history"><div class="history-title">成績記録（直近8件）</div><table class="report-table"><thead><tr><th>実施日</th><th>テスト</th><th>教科</th><th>得点</th><th>満点</th><th>得点率</th></tr></thead><tbody>'+table+'</tbody></table>'+more+'</section>'+
 '<footer class="report-foot"><span>本資料は採点・公開済みの成績データをもとに作成しています。</span><span>テスト成績システム</span></footer></article>';
}
function drawCharts(s,i,from,to){
 const rows=getStudentData(s,from,to),radar=document.getElementById("radar-"+i),trend=document.getElementById("trend-"+i);
 if(!radar||!trend||!window.Chart)return;
 const summary=subjectSummary(rows);
 const radarLabels=summary.map(x=>x.name);
 const studentData=summary.map(x=>x.studentRate===null?0:Number(x.studentRate.toFixed(1)));
 const cohortData=summary.map(x=>x.cohortRate===null?0:Number(x.cohortRate.toFixed(1)));
 const hasSubjectData=summary.some(x=>x.studentRate!==null);
 charts.push(new Chart(radar,{type:"radar",data:{labels:radarLabels.length?radarLabels:["教科データなし"],datasets:[
  {label:"本人",data:radarLabels.length?studentData:[0],borderColor:"#1769aa",backgroundColor:"rgba(23,105,170,.18)",pointBackgroundColor:"#1769aa",pointRadius:5,borderWidth:2},
  {label:"受験者平均",data:radarLabels.length?cohortData:[0],borderColor:"#0f766e",backgroundColor:"rgba(15,118,110,.12)",pointBackgroundColor:"#0f766e",pointRadius:4,borderWidth:2}
 ]},options:{responsive:true,maintainAspectRatio:false,animation:false,scales:{r:{min:0,max:100,ticks:{stepSize:20,backdropColor:"transparent",callback:v=>v+"%"},pointLabels:{font:{size:12,weight:"600"},color:"#334155"},grid:{color:"#dbe3ec"},angleLines:{color:"#e2e8f0"}}},plugins:{legend:{display:true,position:"bottom",labels:{usePointStyle:true,boxWidth:8,font:{size:11}}}}}}));
 if(!hasSubjectData)$("radar-note-"+i).textContent="教科別の採点済みデータが登録されると比較が表示されます。";
 const labels=rows.map(r=>r.test.test_date+" "+r.subject);
 const cohort=rows.map(r=>getCohortAverage(r.test.id,r.subjectId));
 charts.push(new Chart(trend,{type:"line",data:{labels,datasets:[
  {label:"本人",data:rows.map(r=>r.rate),borderColor:"#1769aa",backgroundColor:"rgba(23,105,170,.10)",tension:.25,pointRadius:3,spanGaps:true},
  {label:"受験者平均",data:cohort,borderColor:"#0f766e",borderDash:[5,4],backgroundColor:"transparent",tension:.25,pointRadius:2,spanGaps:true}
 ]},options:{responsive:true,maintainAspectRatio:false,animation:false,scales:{y:{min:0,max:100,ticks:{callback:v=>v+"%"},grid:{color:"#e5eaf0"}},x:{ticks:{maxRotation:45,minRotation:20,maxTicksLimit:8,font:{size:9}}}},plugins:{legend:{display:true,position:"bottom",labels:{usePointStyle:true,boxWidth:8,font:{size:11}}}}}}));
}
function fmt(v){return Number(v||0).toLocaleString("ja-JP",{maximumFractionDigits:1});}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function exportReportsPdf(){
 const button=$("printReports");if(!selectedStudentIds.size)return;
 if(typeof window.html2canvas!=="function"||!window.jspdf?.jsPDF){alert("PDF作成機能を読み込めませんでした。再読み込みしてください。");return;}
 button.disabled=true;const originalText=button.textContent;button.textContent="PDFを作成中…";$("selectionCount").textContent="選択した生徒のPDFを作成しています…";
 document.body.classList.add("pdf-exporting");
 try{
  renderReports();
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(document.fonts?.ready)await document.fonts.ready;
  await new Promise(resolve=>setTimeout(resolve,250));
  const pages=[...$("reportList").querySelectorAll(".report-page")];
  if(!pages.length)throw new Error("出力対象の資料がありません。");
  const {jsPDF}=window.jspdf;
  const pdf=new jsPDF({orientation:"landscape",unit:"mm",format:"a4",compress:true});
  for(let i=0;i<pages.length;i++){
   const canvas=await window.html2canvas(pages[i],{scale:2,useCORS:true,backgroundColor:"#ffffff",width:1060,height:750,windowWidth:1200,scrollX:0,scrollY:0,logging:false});
   const image=canvas.toDataURL("image/jpeg",0.96);
   if(i>0)pdf.addPage("a4","landscape");
   const pageW=297,pageH=210,ratio=Math.min(pageW/canvas.width,pageH/canvas.height),w=canvas.width*ratio,h=canvas.height*ratio;
   pdf.addImage(image,"JPEG",(pageW-w)/2,(pageH-h)/2,w,h,undefined,"FAST");
  }
  pdf.save("保護者面談資料_"+new Date().toISOString().slice(0,10)+".pdf");
 }catch(error){console.error("面談資料PDF出力エラー",error);alert("PDFの作成に失敗しました。再読み込みして再度お試しください。");}
 finally{document.body.classList.remove("pdf-exporting");button.textContent=originalText;button.disabled=selectedStudentIds.size===0;updateCount();}
}