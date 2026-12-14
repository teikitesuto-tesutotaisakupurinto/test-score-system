"use strict";
let DB=null, students=[], tests=[], subjects=[], answerRows=[], scoreRows=[], boxRows=[], academicYears=[];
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
 const logoutButton=$("logoutButton");if(logoutButton)logoutButton.addEventListener("click",async()=>{logoutButton.disabled=true;logoutButton.textContent="ログアウト中...";await (window.signOut||window.logout)();});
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
 const years=await DB.from("academic_years").select("id,name,start_date,end_date").order("start_date");if(years.error)throw years.error;academicYears=years.data||[];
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
 charts=[];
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
 '<section class="chart-grid"><div class="chart-panel radar-panel"><div class="panel-heading"><span>教科別バランス</span><small>本人平均と受験者平均（得点率）</small></div><svg id="radar-'+i+'" class="vector-chart radar-svg" viewBox="0 0 440 250" role="img" aria-label="教科別レーダーチャート"></svg><div id="radar-note-'+i+'" class="chart-note"></div></div>'+
 '<div class="chart-panel trend-panel"><div class="panel-heading"><span>成績推移</span><small>テストごとの得点率・受験者平均</small></div><svg id="trend-'+i+'" class="vector-chart trend-svg" viewBox="0 0 600 250" role="img" aria-label="成績推移"></svg></div></section>'+
 '<section class="comment-grid"><div class="comment"><small>得意分野</small><strong>'+(best?esc(best.name):"データ不足")+'</strong><span>'+(best?best.studentRate.toFixed(1)+"%":"")+'</span></div><div class="comment"><small>重点確認</small><strong>'+(focus?esc(focus.name):"データ不足")+'</strong><span>'+(focus?focus.studentRate.toFixed(1)+"%":"")+'</span></div><div class="comment recent"><small>直近の変化</small><strong>'+esc(recentText)+'</strong></div></section>'+
 '<section class="history"><div class="history-title">成績記録（直近8件）</div><table class="report-table"><thead><tr><th>実施日</th><th>テスト</th><th>教科</th><th>得点</th><th>満点</th><th>得点率</th></tr></thead><tbody>'+table+'</tbody></table>'+more+'</section>'+
 '<footer class="report-foot"><span>本資料は採点・公開済みの成績データをもとに作成しています。</span><span>テスト成績システム</span></footer></article>';
}
function drawCharts(s,i,from,to){
 const rows=getStudentData(s,from,to),radar=document.getElementById("radar-"+i),trend=document.getElementById("trend-"+i);
 if(!radar||!trend)return;
 drawRadarVector(radar,subjectSummary(rows).filter(x=>x.studentRate!==null));
 drawTrendVector(trend,rows);
}
function svgNode(tag,attrs={},label=""){
 const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
 Object.entries(attrs).forEach(([key,value])=>node.setAttribute(key,String(value)));
 if(label)node.textContent=label;
 return node;
}
function drawRadarVector(svg,items){
 const cx=220,cy=112,r=82,n=items.length;svg.replaceChildren();
 if(n<3){svg.append(svgNode("text",{x:220,y:118,"text-anchor":"middle",fill:"#64748b","font-size":13},"3教科以上の採点済みデータが必要です"));return;}
 const angle=k=>-Math.PI/2+2*Math.PI*k/n;
 for(let level=20;level<=100;level+=20){
  const points=items.map((_,k)=>[cx+Math.cos(angle(k))*r*level/100,cy+Math.sin(angle(k))*r*level/100].join(",")).join(" ");
  svg.append(svgNode("polygon",{points,fill:"none",stroke:"#dbe3ec"}));
  svg.append(svgNode("text",{x:cx+4,y:cy-r*level/100+3,fill:"#94a3b8","font-size":9},level+"%"));
 }
 items.forEach((item,k)=>{
  const a=angle(k),x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;
  svg.append(svgNode("line",{x1:cx,y1:cy,x2:x,y2:y,stroke:"#cbd5e1"}));
  const lx=cx+Math.cos(a)*(r+20),ly=cy+Math.sin(a)*(r+20);
  svg.append(svgNode("text",{x:lx,y:ly+3,"text-anchor":Math.abs(Math.cos(a))<.25?"middle":Math.cos(a)>0?"start":"end",fill:"#334155","font-size":10},item.name));
 });
 [{key:"studentRate",color:"#1769aa",fill:"rgba(23,105,170,.18)"},{key:"cohortRate",color:"#0f766e",fill:"rgba(15,118,110,.12)"}].forEach(series=>{
  const pts=items.map((item,k)=>{const v=Math.max(0,Math.min(100,Number(item[series.key]||0))),a=angle(k);return [cx+Math.cos(a)*r*v/100,cy+Math.sin(a)*r*v/100];});
  svg.append(svgNode("polygon",{points:pts.map(p=>p.join(",")).join(" "),fill:series.fill,stroke:series.color,"stroke-width":2}));
  pts.forEach(([x,y])=>svg.append(svgNode("circle",{cx:x,cy:y,r:3.5,fill:series.color})));
 });
 svg.append(svgNode("text",{x:145,y:238,fill:"#1769aa","font-size":11},"● 本人"));
 svg.append(svgNode("text",{x:255,y:238,fill:"#0f766e","font-size":11},"● 受験者平均"));
}
function drawTrendVector(svg,rows){
 const W=600,H=250,L=42,R=12,T=12,B=48,iw=W-L-R,ih=H-T-B;svg.replaceChildren();
 for(let v=0;v<=100;v+=20){const y=T+ih*(1-v/100);svg.append(svgNode("line",{x1:L,y1:y,x2:W-R,y2:y,stroke:"#e2e8f0"}));svg.append(svgNode("text",{x:L-7,y:y+3,"text-anchor":"end",fill:"#64748b","font-size":9},v+"%"));}
 if(!rows.length){svg.append(svgNode("text",{x:W/2,y:H/2,"text-anchor":"middle",fill:"#64748b"},"成績データがありません"));return;}
 const x=k=>L+(rows.length===1?iw/2:iw*k/(rows.length-1)),y=v=>T+ih*(1-v/100);
 const draw=(values,color,dash)=>{let segment=[];const flush=()=>{if(segment.length>1)svg.append(svgNode("polyline",{points:segment.map(p=>p.join(",")).join(" "),fill:"none",stroke:color,"stroke-width":2,"stroke-dasharray":dash||""}));segment=[];};values.forEach((v,k)=>{if(v===null||!Number.isFinite(v)){flush();return;}segment.push([x(k),y(v)]);svg.append(svgNode("circle",{cx:x(k),cy:y(v),r:2.8,fill:color}));});flush();};
 draw(rows.map(r=>r.rate),"#1769aa","");
 draw(rows.map(r=>getCohortAverage(r.test.id,r.subjectId)),"#0f766e","5 4");
 rows.forEach((row,k)=>{if(rows.length<=8)svg.append(svgNode("text",{x:x(k),y:H-27,"text-anchor":"middle",fill:"#64748b","font-size":8},String(row.test.test_date||"").slice(5)));});
 svg.append(svgNode("text",{x:200,y:238,fill:"#1769aa","font-size":11},"● 本人"));
 svg.append(svgNode("text",{x:300,y:238,fill:"#0f766e","font-size":11},"● 受験者平均"));
}
function fmt(v){return Number(v||0).toLocaleString("ja-JP",{maximumFractionDigits:1});}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function exportReportsPdf(){
 const button=$("printReports");
 if(!selectedStudentIds.size)return;
 const old=button.textContent;button.disabled=true;button.textContent="PDFを作成中…";
 try{
  if(!window.PDFLib||!window.fontkit)throw new Error("PDF生成ライブラリを読み込めません。");
  const L=window.PDFLib,doc=await L.PDFDocument.create();
  doc.setTitle("生徒別面談資料");doc.setAuthor("テスト成績システム");doc.setSubject("学習状況・教科別成績・年度学年比較");
  doc.registerFontkit(window.fontkit);
  const response=await fetch("https://raw.githubusercontent.com/google/fonts/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf",{mode:"cors",cache:"force-cache"});
  if(!response.ok)throw new Error("日本語フォントを取得できません。通信を確認してください。");
  const font=await doc.embedFont(new Uint8Array(await response.arrayBuffer()),{subset:true});
  const C={ink:L.rgb(.10,.15,.21),muted:L.rgb(.38,.45,.53),blue:L.rgb(.09,.35,.58),teal:L.rgb(.05,.46,.43),grid:L.rgb(.82,.87,.91),pale:L.rgb(.94,.96,.98),white:L.rgb(1,1,1),orange:L.rgb(.72,.36,.12),red:L.rgb(.68,.20,.20)};
  const W=842,H=595,M=30;
  const text=(p,value,x,y,size=8,color=C.ink,maxWidth=0)=>{
   const s=String(value??"");if(!s)return;
   const opts={x,y,size,font,color};
   if(maxWidth>0)opts.maxWidth=maxWidth;
   p.drawText(s,opts);
  };
  const rule=(p,x1,y1,x2,y2,color=C.grid,width=.7)=>p.drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},color,thickness:width});
  const rect=(p,x,y,w,h,fill,border=null)=>p.drawRectangle({x,y,width:w,height:h,color:fill,borderColor:border||fill,borderWidth:border?.4:0});
  const dot=(p,x,y,r,color)=>p.drawCircle({x,y,size:r,color});
  const label=(p,s,x,y)=>text(p,s,x,y,7,C.muted);
  const fit=(s,max,size)=>{let v=String(s??"");while(v&&font.widthOfTextAtSize(v,size)>max)v=v.slice(0,-1);return v===String(s??"")?v:(v.length?v+"…":"…");};
  const wrap=(value,maxWidth,size)=>{
   const words=Array.from(String(value??""));const lines=[];let lineText="";
   for(const ch of words){if(lineText&&font.widthOfTextAtSize(lineText+ch,size)>maxWidth){lines.push(lineText);lineText=ch;}else lineText+=ch;}
   if(lineText)lines.push(lineText);return lines.length?lines:["—"];
  };
  const header=(p,student,pageLabel,from,to)=>{
   text(p,"生徒別 面談資料",M,562,10,C.blue);
   text(p,pageLabel,690,562,8,C.muted,120);
   text(p,"学習状況・成績分析",M,535,21,C.ink);
   text(p,"作成日 "+new Date().toLocaleDateString("ja-JP"),690,542,7,C.muted,120);
   rule(p,M,523,W-M,523,C.blue,2);
   rect(p,M,486,W-2*M,27,C.pale);
   text(p,student.name,M+12,495,13,C.ink,150);
   text(p,(student.grade||"学年未設定")+"　"+(student.class_name||"クラス未設定")+"　生徒番号 "+(student.student_no||"—"),M+180,496,8,C.muted,420);
   text(p,"対象期間："+(from||"全期間")+" ～ "+(to||"現在"),W-250,496,7,C.muted,210);
  };
  const footer=(p,student,pageNo,total)=>{
   rule(p,M,25,W-M,25,C.grid,.6);
   text(p,"採点・公開済みの成績データに基づく資料です。",M,13,6.5,C.muted);
   text(p,student.name+"　"+pageNo+" / "+total,W-170,13,6.5,C.muted,140);
  };
  const getTestGroups=rows=>{
   const map=new Map();
   rows.forEach(row=>{
    const id=row.test.id;
    if(!map.has(id))map.set(id,{test:row.test,student:[],cohort:[]});
    const g=map.get(id);
    if(row.rate!==null&&Number.isFinite(row.rate))g.student.push(row.rate);
    const av=getCohortAverage(row.test.id,row.subjectId);
    if(av!==null&&Number.isFinite(av))g.cohort.push(av);
   });
   return [...map.values()].sort((a,b)=>String(a.test.test_date||"").localeCompare(String(b.test.test_date||"")));
  };
  const groupAcademic=rows=>{
   const map=new Map();
   rows.forEach(row=>{
    const yid=row.test.academic_year_id||"__none__";
    const grade=row.test.grade||"学年未設定";
    const key=yid+"|"+grade;
    if(!map.has(key))map.set(key,{yearId:yid,year:academicYears.find(y=>y.id===yid)?.name||"年度未設定",grade,count:new Set(),subjects:new Map()});
    const g=map.get(key);g.count.add(row.test.id);
    if(row.rate!==null){if(!g.subjects.has(row.subject))g.subjects.set(row.subject,[]);g.subjects.get(row.subject).push(row.rate);}
   });
   return [...map.values()];
  };
  const selected=students.filter(s=>selectedStudentIds.has(s.id));
  const from=$("dateFrom").value,to=$("dateTo").value;
  for(const student of selected){
   const rows=getStudentData(student,from,to);
   const summary=subjectSummary(rows).filter(x=>x.studentRate!==null);
   const testGroups=getTestGroups(rows);
   const academic=groupAcademic(rows);
   const pages=[];
   const first=doc.addPage([W,H]);pages.push(first);
   header(first,student,"総合分析",from,to);
   const valid=rows.filter(r=>r.rate!==null&&Number.isFinite(r.rate));
   const avg=valid.length?valid.reduce((n,r)=>n+r.rate,0)/valid.length:null;
   const latest=testGroups.slice(-1)[0],previous=testGroups.slice(-2,-1)[0];
   const latestRate=latest?.student.length?latest.student.reduce((a,b)=>a+b,0)/latest.student.length:null;
   const previousRate=previous?.student.length?previous.student.reduce((a,b)=>a+b,0)/previous.student.length:null;
   const kpis=[
    ["平均得点率",avg===null?"—":avg.toFixed(1)+"%"],
    ["受験テスト数",String(testGroups.length)+"回"],
    ["採点済み教科記録",String(valid.length)+"件"],
    ["直近の変化",latestRate===null?"—":previousRate===null?"比較対象なし":(latestRate-previousRate>=0?"+":"")+(latestRate-previousRate).toFixed(1)+"pt"]
   ];
   const kw=(W-2*M-18)/4;
   kpis.forEach((k,i)=>{const x=M+i*(kw+6);rect(first,x,450,kw,28,C.pale);text(first,k[0],x+8,466,6.5,C.muted);text(first,k[1],x+8,455,11, i===3&&latestRate!==null&&previousRate!==null?(latestRate>=previousRate?C.teal:C.red):C.ink);});
   // Subject radar chart: true polygon chart with axis labels and two datasets.
   text(first,"教科別バランス（本人平均・同一テスト受験者平均）",M,428,10,C.blue);
   const cx=195,cy=315,r=88,n=summary.length,angle=k=>-Math.PI/2+2*Math.PI*k/n;
   if(n>=3){
    for(let level=20;level<=100;level+=20){
     const rr=r*level/100,pts=summary.map((_,k)=>[cx+Math.cos(angle(k))*rr,cy+Math.sin(angle(k))*rr]);
     for(let k=0;k<n;k++)rule(first,pts[k][0],pts[k][1],pts[(k+1)%n][0],pts[(k+1)%n][1],C.grid,.6);
     text(first,level+"%",cx+4,cy+rr-3,6,C.muted);
    }
    summary.forEach((item,k)=>{
     const a=angle(k),x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;
     rule(first,cx,cy,x,y,C.grid,.7);
     const lx=cx+Math.cos(a)*(r+17),ly=cy+Math.sin(a)*(r+17);
     text(first,fit(item.name,72,7),lx-25,ly-2,7,C.ink,72);
    });
    [{key:"studentRate",color:C.blue},{key:"cohortRate",color:C.teal}].forEach(series=>{
     const pts=summary.map((item,k)=>{const v=Math.max(0,Math.min(100,Number(item[series.key]??0))),a=angle(k);return [cx+Math.cos(a)*r*v/100,cy+Math.sin(a)*r*v/100];});
     for(let k=0;k<pts.length;k++)rule(first,pts[k][0],pts[k][1],pts[(k+1)%pts.length][0],pts[(k+1)%pts.length][1],series.color,2);
     pts.forEach(q=>dot(first,q[0],q[1],2.7,series.color));
    });
    rect(first,88,207,10,3,C.blue);text(first,"本人",103,205,7,C.blue);
    rect(first,155,207,10,3,C.teal);text(first,"同一テスト受験者平均",170,205,7,C.teal);
   }else{
    text(first,summary.length?"レーダーチャートには3教科以上の採点済みデータが必要です。":"教科別の採点済みデータがありません。",55,310,8,C.muted);
   }
   // Subject-by-subject table.
   const sx=390,sw=420; text(first,"教科別成績一覧",sx,428,10,C.blue);
   const col=[sx,sx+130,sx+205,sx+285,sx+355,sx+sw];
   rect(first,sx,407,sw,15,C.pale);
   ["教科","本人平均","受験者平均","差","記録数"].forEach((v,i)=>text(first,v,col[i]+5,412,6.5,C.ink));
   summary.forEach((it,k)=>{
    const y=391-k*13;
    if(y<275)return;
    rule(first,sx,y-4,sx+sw,y-4,C.grid,.45);
    const diff=it.cohortRate===null?null:it.studentRate-it.cohortRate;
    [fit(it.name,118,7),it.studentRate.toFixed(1)+"%",it.cohortRate===null?"—":it.cohortRate.toFixed(1)+"%",diff===null?"—":(diff>=0?"+":"")+diff.toFixed(1)+"pt",String(it.count)].forEach((v,i)=>text(first,v,col[i]+5,y,7,i===3&&diff!==null?(diff>=0?C.teal:C.red):C.ink, i===0?118:70));
   });
   // Trend chart across tests (not a compressed one-line summary).
   text(first,"テスト別成績推移（教科平均得点率）",M,184,10,C.blue);
   const gx=M+42,gy=68,gw=735,gh=95;
   for(let v=0;v<=100;v+=25){const y=gy+gh*v/100;rule(first,gx,y,gx+gw,y,C.grid,.55);text(first,v+"%",gx-30,y-2,6,C.muted);}
   if(testGroups.length){
    const point=(k,v)=>[gx+(testGroups.length===1?gw/2:gw*k/(testGroups.length-1)),gy+gh*Math.max(0,Math.min(100,v))/100];
    const drawSeries=(key,color)=>{
     const points=testGroups.map(g=>g[key].length?g[key].reduce((a,b)=>a+b,0)/g[key].length:null);
     for(let k=0;k<points.length;k++){
      if(points[k]===null)continue;
      const p=point(k,points[k]);dot(first,p[0],p[1],2.8,color);
      if(k>0&&points[k-1]!==null){const prev=point(k-1,points[k-1]);rule(first,prev[0],prev[1],p[0],p[1],color,1.7);}
     }
    };
    drawSeries("student",C.blue);drawSeries("cohort",C.teal);
    testGroups.forEach((g,k)=>{if(testGroups.length<=12){const x=point(k,0)[0];text(first,fit((g.test.test_date||"").slice(5),36,5.5),x-14,53,5.5,C.muted,32);}});
    rect(first,620,180,9,3,C.blue);text(first,"本人",633,178,6.5,C.blue);rect(first,674,180,9,3,C.teal);text(first,"受験者平均",687,178,6.5,C.teal);
   }else{text(first,"比較できる成績データがありません。",M+10,112,8,C.muted);}
   footer(first,student,1,1);
   // Academic-year and grade comparison: paginate every subject row, never clip the tail.
   const academicRows=academic.flatMap(group=>[...group.subjects.entries()].map(([subject,values])=>{
    const own=values.reduce((a,b)=>a+b,0)/values.length;
    const matching=rows.filter(r=>(r.test.academic_year_id||"__none__")===group.yearId&&(r.test.grade||student.grade||"学年未設定")===group.grade&&r.subject===subject);
    const cohortValues=matching.map(r=>getCohortAverage(r.test.id,r.subjectId)).filter(v=>v!==null);
    const cohort=cohortValues.length?cohortValues.reduce((a,b)=>a+b,0)/cohortValues.length:null;
    return {year:group.year,grade:group.grade,count:group.count.size,subject,own,cohort,diff:cohort===null?null:own-cohort};
   }));
   const academicPerPage=18,academicPageCount=Math.max(1,Math.ceil(academicRows.length/academicPerPage));
   for(let pageIndex=0;pageIndex<academicPageCount;pageIndex++){
    const p=doc.addPage([W,H]);pages.push(p);
    header(p,student,"年度・学年比較 "+(pageIndex+1)+"/"+academicPageCount,from,to);
    text(p,"年度・学年別の教科比較",M,463,12,C.blue);
    text(p,"各行は該当年度・学年で実施したテストの採点済み得点率平均です。",M,448,7,C.muted);
    const x=[M,M+120,M+195,M+270,M+345,M+445,M+550,M+680],tableW=W-2*M;
    rect(p,M,423,tableW,18,C.pale);
    ["年度","学年","テスト数","教科","本人平均","受験者平均","差"].forEach((v,i)=>text(p,v,x[i]+4,429,7,C.ink));
    const batch=academicRows.slice(pageIndex*academicPerPage,(pageIndex+1)*academicPerPage);
    if(!batch.length)text(p,"比較できる年度・学年データがありません。",M+8,395,9,C.muted);
    batch.forEach((row,k)=>{
     const y=400-k*17;
     if(k%2===1)rect(p,M,y-4,tableW,15,L.rgb(.975,.982,.988));
     const values=[row.year,row.grade,String(row.count),row.subject,row.own.toFixed(1)+"%",row.cohort===null?"—":row.cohort.toFixed(1)+"%",row.diff===null?"—":(row.diff>=0?"+":"")+row.diff.toFixed(1)+"pt"];
     const widths=[112,67,67,67,95,100,90];
     values.forEach((v,i)=>text(p,fit(v,widths[i],7),x[i]+4,y,7,i===6&&row.diff!==null?(row.diff>=0?C.teal:C.red):C.ink,widths[i]));
     rule(p,M,y-5,M+tableW,y-5,C.grid,.4);
    });
    text(p,"比較対象がない項目は「—」で表示しています。",M,72,7,C.muted);
    footer(p,student,2+pageIndex,2+academicPageCount);
   }
   // Page 3+: complete test history, split across pages instead of truncating at 8 rows.
   const historyRows=rows.slice().sort((a,b)=>String(b.test.test_date||"").localeCompare(String(a.test.test_date||"")));
   const perPage=23,totalHistoryPages=Math.max(1,Math.ceil(historyRows.length/perPage));
   for(let pageIndex=0;pageIndex<totalHistoryPages;pageIndex++){
    const p=doc.addPage([W,H]);pages.push(p);
    header(p,student,"成績記録 "+(pageIndex+1)+"/"+totalHistoryPages,from,to);
    text(p,"成績記録（全"+historyRows.length+"件）",M,463,11,C.blue);
    const x=[M,M+88,M+350,M+455,M+525,M+625,M+710],tableW=W-2*M;
    rect(p,M,438,tableW,18,C.pale);
    ["実施日","テスト名","教科","得点","満点","得点率","受験者平均"].forEach((v,i)=>text(p,v,x[i]+4,444,6.5,C.ink));
    const batch=historyRows.slice(pageIndex*perPage,(pageIndex+1)*perPage);
    batch.forEach((row,k)=>{
     const y=420-k*16;
     if(k%2===1)rect(p,M,y-4,tableW,15,L.rgb(.975,.982,.988));
     const avgCohort=getCohortAverage(row.test.id,row.subjectId);
     const values=[row.test.test_date||"—",fit(row.test.name,252,6.5),fit(row.subject,100,6.5),fmt(row.score),fmt(row.max),row.rate===null?"—":row.rate.toFixed(1)+"%",avgCohort===null?"—":avgCohort.toFixed(1)+"%"];
     values.forEach((v,i)=>text(p,v,x[i]+4,y,6.5,i===5&&row.rate!==null?C.blue:C.ink,i===1?252:100));
     rule(p,M,y-5,M+tableW,y-5,C.grid,.35);
    });
    footer(p,student,3+pageIndex,2+totalHistoryPages);
   }
   // Rewrite page numbers after all pages for this student are known.
   const totalPages=pages.length;
   pages.forEach((p,index)=>{
    // footer is already present; page count is visually fixed by page count, add a small definitive counter.
    rect(p,W-190,4,160,15,C.white);
    text(p,student.name+"　"+(index+1)+" / "+totalPages,W-170,13,6.5,C.muted,140);
   });
  }
  const bytes=await doc.save();
  const blob=new Blob([bytes],{type:"application/pdf"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="面談資料_"+new Date().toISOString().slice(0,10)+".pdf";
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(error){console.error(error);alert(error.message||"PDF出力に失敗しました。");}
 finally{button.textContent=old;button.disabled=selectedStudentIds.size===0;}
}