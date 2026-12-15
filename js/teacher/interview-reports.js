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
 if(n<2){svg.append(svgNode("text",{x:220,y:118,"text-anchor":"middle",fill:"#64748b","font-size":13},"教科別データが2教科以上あると表示できます"));return;}
 const angle=k=>n===2?[-Math.PI/2,0][k]:-Math.PI/2+2*Math.PI*k/n;
 for(let level=20;level<=100;level+=20){
  const rr=r*level/100;
  if(n===2){
   svg.append(svgNode("line",{x1:cx-rr,y1:cy,x2:cx+rr,y2:cy,stroke:"#dbe3ec"}));
   svg.append(svgNode("line",{x1:cx,y1:cy-rr,x2:cx,y2:cy+rr,stroke:"#dbe3ec"}));
  }else{
   const points=items.map((_,k)=>[cx+Math.cos(angle(k))*rr,cy+Math.sin(angle(k))*rr].join(",")).join(" ");
   svg.append(svgNode("polygon",{points,fill:"none",stroke:"#dbe3ec"}));
  }
  svg.append(svgNode("text",{x:cx+4,y:cy-rr+3,fill:"#94a3b8","font-size":9},level+"%"));
 }
 items.forEach((item,k)=>{
  const a=angle(k),x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;
  svg.append(svgNode("line",{x1:cx,y1:cy,x2:x,y2:y,stroke:"#cbd5e1"}));
  const lx=cx+Math.cos(a)*(r+20),ly=cy+Math.sin(a)*(r+20);
  svg.append(svgNode("text",{x:lx,y:ly+3,"text-anchor":Math.abs(Math.cos(a))<.25?"middle":Math.cos(a)>0?"start":"end",fill:"#334155","font-size":10},item.name));
 });
 [{key:"studentRate",color:"#1769aa",fill:"rgba(23,105,170,.18)"},{key:"cohortRate",color:"#0f766e",fill:"rgba(15,118,110,.12)"}].forEach(series=>{
  const pts=items.map((item,k)=>{
   const raw=item[series.key];
   if(raw===null||raw===undefined||!Number.isFinite(Number(raw)))return null;
   const v=Math.max(0,Math.min(100,Number(raw))),a=angle(k);
   return [cx+Math.cos(a)*r*v/100,cy+Math.sin(a)*r*v/100];
  });
  const valid=pts.filter(Boolean);
  if(valid.length>1){
   if(n>=3&&valid.length===n)svg.append(svgNode("polygon",{points:pts.map(p=>p.join(",")).join(" "),fill:series.fill,stroke:series.color,"stroke-width":2}));
   else svg.append(svgNode("polyline",{points:valid.map(p=>p.join(",")).join(" "),fill:"none",stroke:series.color,"stroke-width":2}));
  }
  valid.forEach(([x,y])=>svg.append(svgNode("circle",{cx:x,cy:y,r:3.5,fill:series.color})));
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
  doc.setTitle("生徒別面談資料");doc.setAuthor("テスト成績システム");doc.setSubject("学習状況・教科別成績・成績推移");
  doc.registerFontkit(window.fontkit);
  const response=await fetch("https://raw.githubusercontent.com/google/fonts/main/ofl/mplus1p/MPLUS1p-Regular.ttf",{mode:"cors",cache:"force-cache"});
  if(!response.ok)throw new Error("日本語フォントを取得できません。通信を確認してください。");
  const fontBytes=new Uint8Array(await response.arrayBuffer());
  const font=await doc.embedFont(fontBytes,{subset:true});
  const C={ink:L.rgb(.10,.15,.21),muted:L.rgb(.38,.45,.53),blue:L.rgb(.09,.35,.58),teal:L.rgb(.05,.46,.43),grid:L.rgb(.82,.87,.91),pale:L.rgb(.94,.96,.98),white:L.rgb(1,1,1),red:L.rgb(.68,.20,.20)};
  const W=842,H=595,M=28;
  const fit=(value,maxWidth,size)=>{
   const chars=Array.from(String(value??""));let out="";
   for(const ch of chars){if(font.widthOfTextAtSize(out+ch,size)>maxWidth)break;out+=ch;}
   return out.length===chars.length?out:(out?out+"…":"…");
  };
  const drawText=(p,value,x,y,size=8,color=C.ink,maxWidth=0)=>{
   const raw=String(value??"");if(!raw)return;
   p.drawText(maxWidth>0?fit(raw,maxWidth,size):raw,{x,y,size,font,color});
  };
  const rule=(p,x1,y1,x2,y2,color=C.grid,width=.7)=>p.drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},color,thickness:width});
  const rect=(p,x,y,w,h,fill,border=null)=>p.drawRectangle({x,y,width:w,height:h,color:fill,borderColor:border||fill,borderWidth:border?.4:0});
  const dot=(p,x,y,r,color)=>p.drawCircle({x,y,size:r,color});
  const drawHeader=(p,student,from,to)=>{
   drawText(p,"生徒別 面談資料",M,566,9,C.blue);
   drawText(p,"学習状況・成績分析",M,538,21,C.ink);
   drawText(p,"作成日 "+new Date().toLocaleDateString("ja-JP"),690,562,7,C.muted,124);
   rule(p,M,526,W-M,526,C.blue,2);
   rect(p,M,490,W-2*M,27,C.pale);
   drawText(p,student.name,M+10,499,13,C.ink,150);
   drawText(p,(student.grade||"学年未設定")+"　"+(student.class_name||"クラス未設定")+"　生徒番号 "+(student.student_no||"—"),M+170,499,8,C.muted,390);
   drawText(p,"対象期間："+(from||"全期間")+" ～ "+(to||"現在"),W-250,499,7,C.muted,218);
  };
  const drawRadar=(p,items)=>{
   const cx=215,cy=350,r=66,n=items.length;
   if(n<2){drawText(p,"教科別データが2教科以上あると表示できます。",65,350,8,C.muted,300);return;}
   const angle=k=>n===2?[-Math.PI/2,0][k]:-Math.PI/2+2*Math.PI*k/n;
   for(let level=20;level<=100;level+=20){
    const rr=r*level/100,pts=items.map((_,k)=>[cx+Math.cos(angle(k))*rr,cy+Math.sin(angle(k))*rr]);
    if(n===2){rule(p,cx-rr,cy,cx+rr,cy,C.grid,.55);rule(p,cx,cy-rr,cx,cy+rr,C.grid,.55);}
    else for(let k=0;k<n;k++)rule(p,pts[k][0],pts[k][1],pts[(k+1)%n][0],pts[(k+1)%n][1],C.grid,.55);
    drawText(p,level+"%",cx+3,cy+rr-2,5.5,C.muted);
   }
   items.forEach((item,k)=>{
    const a=angle(k),x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;
    rule(p,cx,cy,x,y,C.grid,.6);
    const lx=cx+Math.cos(a)*(r+15),ly=cy+Math.sin(a)*(r+15);
    drawText(p,item.name,lx-25,ly-2,6,C.ink,50);
   });
   const series=[{key:"studentRate",color:C.blue},{key:"cohortRate",color:C.teal}];
   series.forEach(s=>{
    const pts=items.map((item,k)=>{const v=Math.max(0,Math.min(100,Number(item[s.key]??0))),a=angle(k);return [cx+Math.cos(a)*r*v/100,cy+Math.sin(a)*r*v/100];});
    for(let k=0;k<pts.length;k++){if(k<pts.length-1)rule(p,pts[k][0],pts[k][1],pts[k+1][0],pts[k+1][1],s.color,2);}
    if(n>=3)rule(p,pts[pts.length-1][0],pts[pts.length-1][1],pts[0][0],pts[0][1],s.color,2);
    pts.forEach(q=>dot(p,q[0],q[1],2.8,s.color));
   });
   rect(p,120,269,9,3,C.blue);drawText(p,"本人",134,267,6.5,C.blue);
   rect(p,178,269,9,3,C.teal);drawText(p,"受験者平均",192,267,6.5,C.teal);
  };
  const drawTrend=(p,groups)=>{
   const x0=455,y0=315,w=350,h=105;
   for(let v=0;v<=100;v+=25){const y=y0+h*v/100;rule(p,x0,y,x0+w,y,C.grid,.65);drawText(p,v+"%",x0-28,y-2,6,C.muted,24);}
   rule(p,x0,y0,x0,y0+h,C.muted,.7);rule(p,x0,y0,x0+w,y0,C.muted,.7);
   if(!groups.length){drawText(p,"対象期間内に採点済みの成績記録がありません。",x0+35,y0+48,8,C.muted,280);return;}
   const px=k=>x0+(groups.length===1?w/2:w*k/(groups.length-1));
   const py=v=>y0+h*Math.max(0,Math.min(100,Number(v)))/100;
   const drawSeries=(key,color)=>{
    const vals=groups.map(g=>g[key].length?g[key].reduce((a,b)=>a+b,0)/g[key].length:null);
    let previous=null;
    vals.forEach((v,k)=>{
     if(v===null||!Number.isFinite(v)){previous=null;return;}
     const point={x:px(k),y:py(v)};
     if(previous)rule(p,previous.x,previous.y,point.x,point.y,color,2);
     dot(p,point.x,point.y,3,color);previous=point;
    });
   };
   drawSeries("student",C.blue);drawSeries("cohort",C.teal);
   const step=Math.max(1,Math.ceil(groups.length/7));
   groups.forEach((g,k)=>{if(k%step===0||k===groups.length-1){const label=String(g.test.test_date||"").slice(5);rule(p,px(k),y0,px(k),y0-3,C.muted,.5);drawText(p,label,px(k)-17,y0-15,5.5,C.muted,36);}});
   rect(p,585,269,9,3,C.blue);drawText(p,"本人",599,267,6.5,C.blue);
   rect(p,638,269,9,3,C.teal);drawText(p,"受験者平均",652,267,6.5,C.teal);
  };
  const selected=students.filter(s=>selectedStudentIds.has(s.id));
  const from=$("dateFrom").value,to=$("dateTo").value;
  for(const student of selected){
   const rows=getStudentData(student,from,to);
   const summary=subjectSummary(rows).filter(x=>x.studentRate!==null);
   const testGroups=(()=>{
    const map=new Map();
    rows.forEach(row=>{
     if(!map.has(row.test.id))map.set(row.test.id,{test:row.test,student:[],cohort:[]});
     const group=map.get(row.test.id);
     if(row.rate!==null&&Number.isFinite(row.rate))group.student.push(row.rate);
     const avg=getCohortAverage(row.test.id,row.subjectId);
     if(avg!==null&&Number.isFinite(avg))group.cohort.push(avg);
    });
    return [...map.values()].sort((a,b)=>String(a.test.test_date||"").localeCompare(String(b.test.test_date||"")));
   })();
   const valid=rows.filter(r=>r.rate!==null&&Number.isFinite(r.rate));
   const average=valid.length?valid.reduce((n,r)=>n+r.rate,0)/valid.length:null;
   const latest=testGroups.slice(-1)[0],previous=testGroups.slice(-2,-1)[0];
   const latestRate=latest?.student.length?latest.student.reduce((a,b)=>a+b,0)/latest.student.length:null;
   const previousRate=previous?.student.length?previous.student.reduce((a,b)=>a+b,0)/previous.student.length:null;
   const change=latestRate===null||previousRate===null?null:latestRate-previousRate;
   const page=doc.addPage([W,H]);
   drawHeader(page,student,from,to);
   const kpis=[
    ["平均得点率",average===null?"—":average.toFixed(1)+"%"],
    ["受験テスト数",String(testGroups.length)+"回"],
    ["採点済み記録",String(valid.length)+"件"],
    ["直近の変化",change===null?"比較対象なし":(change>0?"+":"")+change.toFixed(1)+"pt"]
   ];
   const kw=(W-2*M-18)/4;
   kpis.forEach((item,i)=>{const x=M+i*(kw+6);rect(page,x,447,kw,31,C.pale);drawText(page,item[0],x+8,465,6.5,C.muted);drawText(page,item[1],x+8,452,10.5,i===3&&change!==null?(change>=0?C.teal:C.red):C.ink,kw-16);});
   drawText(page,"教科別バランス",M,426,9,C.blue);
   drawText(page,"本人と受験者平均の得点率",M+120,426,6.5,C.muted,190);
   drawText(page,"成績推移（全テスト）",430,426,9,C.blue);
   drawText(page,"本人と受験者平均の得点率",560,426,6.5,C.muted,240);
   drawRadar(page,summary);
   drawTrend(page,testGroups);
   rule(page,M,253,W-M,253,C.grid,.8);
   drawText(page,"教科別成績一覧",M,239,9,C.blue);
   drawText(page,"対象期間内の平均得点率",M+100,239,6.5,C.muted,160);
   drawText(page,"直近の成績記録",430,239,9,C.blue);
   drawText(page,"推移グラフは全"+rows.length+"件を反映",550,239,6.5,C.muted,255);
   const leftX=M,leftW=382,tableY=222,rowH=14;
   rect(page,leftX,tableY,leftW,16,C.pale);
   const subjectCols=[leftX+5,leftX+132,leftX+205,leftX+285,leftX+345];
   ["教科","本人平均","受験者平均","差","件数"].forEach((v,i)=>drawText(page,v,subjectCols[i],tableY+5,6.3,C.ink,[118,65,72,54,32][i]));
   const subjectRows=summary.slice(0,10);
   if(!subjectRows.length)drawText(page,"採点済みの教科データがありません。",leftX+8,tableY-22,7,C.muted,350);
   subjectRows.forEach((item,k)=>{
    const y=tableY-18-k*rowH;
    if(k%2===1)rect(page,leftX,y-4,leftW,13,L.rgb(.975,.982,.988));
    const diff=item.cohortRate===null?null:item.studentRate-item.cohortRate;
    const vals=[item.name,item.studentRate.toFixed(1)+"%",item.cohortRate===null?"—":item.cohortRate.toFixed(1)+"%",diff===null?"—":(diff>=0?"+":"")+diff.toFixed(1)+"pt",String(item.count)];
    vals.forEach((v,i)=>drawText(page,v,subjectCols[i],y,6.5,i===3&&diff!==null?(diff>=0?C.teal:C.red):C.ink,[118,65,72,54,32][i]));
    rule(page,leftX,y-5,leftX+leftW,y-5,C.grid,.35);
   });
   const rightX=430,rightW=384;
   rect(page,rightX,tableY,rightW,16,C.pale);
   const historyCols=[rightX+5,rightX+63,rightX+218,rightX+278,rightX+330];
   ["実施日","テスト名","教科","得点","得点率"].forEach((v,i)=>drawText(page,v,historyCols[i],tableY+5,6.3,C.ink,[54,150,57,48,48][i]));
   const history=rows.slice().sort((a,b)=>String(b.test.test_date||"").localeCompare(String(a.test.test_date||""))).slice(0,8);
   if(!history.length)drawText(page,"採点済みの成績記録がありません。",rightX+8,tableY-22,7,C.muted,350);
   history.forEach((row,k)=>{
    const y=tableY-18-k*rowH;
    if(k%2===1)rect(page,rightX,y-4,rightW,13,L.rgb(.975,.982,.988));
    const vals=[String(row.test.test_date||"").slice(5),row.test.name,row.subject,fmt(row.score)+"/"+fmt(row.max),row.rate===null?"—":row.rate.toFixed(1)+"%"];
    vals.forEach((v,i)=>drawText(page,v,historyCols[i],y,6.2,i===4?C.blue:C.ink,[54,150,57,48,48][i]));
    rule(page,rightX,y-5,rightX+rightW,y-5,C.grid,.35);
   });
   const academicGroups=new Map();
   rows.forEach(row=>{
    const key=(row.test.academic_year_id||"__none__")+"|"+(row.test.grade||student.grade||"学年未設定");
    if(!academicGroups.has(key))academicGroups.set(key,{year:academicYears.find(y=>y.id===row.test.academic_year_id)?.name||"年度未設定",grade:row.test.grade||student.grade||"学年未設定",tests:new Set()});
    academicGroups.get(key).tests.add(row.test.id);
   });
   const academicLabel=[...academicGroups.values()].map(x=>x.year+" "+x.grade+"（"+x.tests.size+"テスト）").join("　／　");
   drawText(page,"年度・学年："+(academicLabel||"対象データなし"),M,69,6.3,C.muted,785);
   rule(page,M,48,W-M,48,C.grid,.6);
   drawText(page,"採点・公開済みの成績データに基づく資料です。　一覧は直近8件、グラフは対象期間内の全記録を表示しています。",M,34,6.2,C.muted,720);
   drawText(page,student.name+"　1 / 1",W-105,34,6.2,C.muted,100);
  }
  const bytes=await doc.save();
  const blob=new Blob([bytes],{type:"application/pdf"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="面談資料_"+new Date().toISOString().slice(0,10)+".pdf";
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(error){console.error(error);alert(error.message||"PDF出力に失敗しました。");}
 finally{button.textContent=old;button.disabled=selectedStudentIds.size===0;}
}
