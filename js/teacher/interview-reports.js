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
 const button=$("printReports");if(!selectedStudentIds.size)return;
 const old=button.textContent;button.disabled=true;button.textContent="PDFを作成中…";
 try{
  if(!window.PDFLib||!window.fontkit)throw new Error("PDF生成ライブラリを読み込めません。");
  const PDFLib=window.PDFLib,doc=await PDFLib.PDFDocument.create();
  doc.setTitle("生徒別面談資料");doc.setAuthor("テスト成績システム");doc.registerFontkit(window.fontkit);
  const fontResponse=await fetch("https://raw.githubusercontent.com/google/fonts/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf",{mode:"cors",cache:"force-cache"});
  if(!fontResponse.ok)throw new Error("日本語フォントを取得できません。通信を確認してください。");
  const font=await doc.embedFont(new Uint8Array(await fontResponse.arrayBuffer()),{subset:true});
  const rgb=PDFLib.rgb,W=842,H=595,ink=rgb(.09,.15,.21),muted=rgb(.38,.45,.53),blue=rgb(.09,.35,.58),teal=rgb(.05,.46,.43),grid=rgb(.82,.87,.91),pale=rgb(.94,.96,.98);
  const txt=(p,s,x,y,z,c)=>{if(s!==null&&s!==undefined&&String(s)!=="")p.drawText(String(s),{x,y,size:z||9,font,color:c||ink,maxWidth:W-x-28,lineHeight:(z||9)*1.25});};
  const line=(p,x1,y1,x2,y2,c,t)=>p.drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},color:c||grid,thickness:t||1});
  const circle=(p,x,y,r,c)=>p.drawCircle({x,y,size:r,color:c});
  const polygon=(p,pts,c,t)=>{for(let k=0;k<pts.length;k++)line(p,pts[k][0],pts[k][1],pts[(k+1)%pts.length][0],pts[(k+1)%pts.length][1],c,t);};
  const selected=students.filter(s=>selectedStudentIds.has(s.id)),from=$("dateFrom").value,to=$("dateTo").value;
  for(const student of selected){
   const rows=getStudentData(student,from,to),summary=subjectSummary(rows).filter(x=>x.studentRate!==null),p=doc.addPage([W,H]);
   txt(p,"保護者面談用 成績レポート",32,558,10,blue);txt(p,"学習状況・成績推移",32,529,22,ink);txt(p,"作成日 "+new Date().toLocaleDateString("ja-JP"),690,558,8,muted);line(p,32,516,810,516,blue,2);
   p.drawRectangle({x:32,y:477,width:778,height:27,color:pale});txt(p,student.name,44,486,14,ink);txt(p,(student.grade||"学年未設定")+"　"+(student.class_name||"クラス未設定")+"　生徒番号 "+(student.student_no||"—"),180,487,9,muted);
   txt(p,"教科別バランス（得点率）",42,451,11,blue);
   const cx=218,cy=344,r=92,n=summary.length,ang=k=>-Math.PI/2+2*Math.PI*k/n;
   if(n>=3){
    for(let lv=20;lv<=100;lv+=20){const rr=r*lv/100;polygon(p,summary.map((_,k)=>[cx+Math.cos(ang(k))*rr,cy+Math.sin(ang(k))*rr]),grid,.7);}
    summary.forEach((it,k)=>{const a=ang(k),x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;line(p,cx,cy,x,y,grid,.7);txt(p,it.name,x+Math.cos(a)*14-10,y+Math.sin(a)*14-3,7,muted);});
    [{key:"studentRate",color:blue},{key:"cohortRate",color:teal}].forEach(s=>{const pts=summary.map((it,k)=>{const v=Math.max(0,Math.min(100,Number(it[s.key]||0))),a=ang(k);return [cx+Math.cos(a)*r*v/100,cy+Math.sin(a)*r*v/100];});polygon(p,pts,s.color,2);pts.forEach(q=>circle(p,q[0],q[1],2.8,s.color));});
    txt(p,"● 本人",132,228,8,blue);txt(p,"● 受験者平均",224,228,8,teal);
   }else txt(p,"3教科以上の採点済みデータが必要です。",75,340,9,muted);
   txt(p,"成績推移（得点率）",410,451,11,blue);const trend=rows.slice(-12),tx=418,ty=264,tw=370,th=164;
   for(let v=0;v<=100;v+=20){const yy=ty+th*v/100;line(p,tx,yy,tx+tw,yy,grid,.6);txt(p,v+"%",tx-28,yy-3,7,muted);}
   const point=(k,v)=>[tx+(trend.length<=1?tw/2:tw*k/(trend.length-1)),ty+th*Math.max(0,Math.min(100,v))/100];
   trend.forEach((row,k)=>{if(row.rate!==null){const q=point(k,row.rate);circle(p,q[0],q[1],2.5,blue);if(k>0&&trend[k-1].rate!==null){const prev=point(k-1,trend[k-1].rate);line(p,prev[0],prev[1],q[0],q[1],blue,1.8);}}});
   txt(p,"学年・年度比較",42,207,10,blue);
   const groups=new Map();rows.forEach(row=>{const key=row.test.academic_year_id||"none";if(!groups.has(key))groups.set(key,{name:academicYears.find(y=>y.id===key)?.name||"年度未設定",grade:row.test.grade||student.grade||"",rates:new Map()});const g=groups.get(key);if(row.rate!==null){if(!g.rates.has(row.subject))g.rates.set(row.subject,[]);g.rates.get(row.subject).push(row.rate);}});
   const yearText=[...groups.values()].map(g=>g.name+"（"+g.grade+"） "+[...g.rates.entries()].map(e=>e[0]+" "+(e[1].reduce((a,b)=>a+b,0)/e[1].length).toFixed(1)+"%").join(" / ")).join(" → ")||"比較できる成績データがありません。";
   txt(p,yearText.slice(0,155),42,190,8,ink);
   const best=summary.slice().sort((a,b)=>b.studentRate-a.studentRate)[0],focus=summary.slice().sort((a,b)=>a.studentRate-b.studentRate)[0],latest=rows.slice(-1)[0],prev=rows.slice(-2,-1)[0];
   p.drawRectangle({x:32,y:150,width:778,height:28,color:pale});txt(p,"得意 "+(best?best.name+" "+best.studentRate.toFixed(1)+"%":"データ不足"),42,160,8,blue);txt(p,"重点 "+(focus?focus.name+" "+focus.studentRate.toFixed(1)+"%":"データ不足"),240,160,8,blue);txt(p,"直近 "+(latest?(prev?(latest.rate>=prev.rate?"前回より上昇":"前回より低下"):"比較対象なし"):"データなし"),480,160,8,blue);
   txt(p,"成績記録（直近8件）",42,132,10,blue);const heads=["実施日","テスト","教科","得点","満点","得点率"],xs=[42,125,390,510,590,670];
   p.drawRectangle({x:32,y:110,width:778,height:18,color:pale});heads.forEach((v,k)=>txt(p,v,xs[k],116,7,ink));
   rows.slice(-8).reverse().forEach((row,k)=>{const yy=96-k*13;line(p,32,yy-4,810,yy-4,grid,.45);[row.test.test_date||"",row.test.name,row.subject,fmt(row.score),fmt(row.max),row.rate===null?"—":row.rate.toFixed(1)+"%"].forEach((v,i)=>txt(p,String(v).slice(0,i===1?42:18),xs[i],yy,7,i>=3?ink:muted));});
   txt(p,"採点・公開済みの成績データをもとに作成しています。",32,22,7,muted);txt(p,"テスト成績システム",700,22,7,muted);
  }
  const blob=new Blob([await doc.save()],{type:"application/pdf"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="面談資料_"+new Date().toISOString().slice(0,10)+".pdf";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){console.error(e);alert(e.message||"PDF出力に失敗しました。");}
 finally{button.textContent=old;button.disabled=selectedStudentIds.size===0;}
}
