"use strict";
let trDb=null,trTests=[],trCharts={};
const tr$=id=>document.getElementById(id);
document.addEventListener("DOMContentLoaded",trInit);
async function trInit(){
 try{
  trDb=window.supabaseClient||window.SB;
  const auth=await requireRole("teacher");if(!auth)return;
  tr$("teacherName").textContent=auth.profile?.name||"先生";
  tr$("logoutButton").addEventListener("click",async()=>logout());
  tr$("trendTab").addEventListener("click",()=>trSetMode("trend"));
  tr$("compareTab").addEventListener("click",()=>trSetMode("compare"));
  tr$("trendStart").addEventListener("change",trLoadTrendSubjects);
  tr$("compareTestA").addEventListener("change",trLoadCompareSubjects);
  tr$("compareTestB").addEventListener("change",trLoadCompareSubjects);
  tr$("trendStart").addEventListener("change",trLoadTrendStudents);
  tr$("trendEnd").addEventListener("change",trLoadTrendSubjects);tr$("trendEnd").addEventListener("change",trLoadTrendStudents);
  tr$("runTrend").addEventListener("click",trRunTrend);
  tr$("runCompare").addEventListener("click",trRunCompare);
  const {data,error}=await trDb.from("tests").select("id,name,test_date,grade,class_name,max_score").is("deleted_at",null).order("test_date",{ascending:true,nullsFirst:false});
  if(error)throw error;
  trTests=data||[];
  ["trendStart","trendEnd","compareTestA","compareTestB"].forEach(id=>{
   const el=tr$(id),placeholder=id==="trendStart"?"開始テストを選択":id==="trendEnd"?"終了テストを選択":"テストを選択";
   el.replaceChildren(new Option(placeholder,""));
   trTests.forEach(t=>el.add(new Option(trTestLabel(t),t.id)));
  });
  if(trTests.length){tr$("trendStart").value=trTests[0].id;tr$("trendEnd").value=trTests[trTests.length-1].id;tr$("compareTestA").value=trTests[0].id;tr$("compareTestB").value=trTests[trTests.length-1].id;await trLoadTrendSubjects();await trLoadCompareSubjects();await trLoadTrendStudents();}
  trSetMode(document.body.dataset.analysisMode==="compare"?"compare":"trend");
 }catch(e){trMessage(e.message,true);}
}
function trTestLabel(t){return [t.test_date,t.name].filter(Boolean).join(" / ")||"名称未設定";}
function trSetMode(mode){
 const trend=mode==="trend";
 tr$("trendTab").setAttribute("aria-selected",String(trend));tr$("compareTab").setAttribute("aria-selected",String(!trend));
 tr$("trendPanel").hidden=!trend;tr$("comparePanel").hidden=trend;tr$("trendResults").hidden=true;tr$("compareResults").hidden=true;
 trMessage(trend?"開始テストと終了テストを指定してください。":"比較する2つのテストを指定してください。");
}
async function trSubjectsFor(testId){
 if(!testId)return [];
 const {data,error}=await trDb.from("test_subjects").select("id,subject_name,sort_order").eq("test_id",testId).order("sort_order");
 if(error)throw error;return data||[];
}
async function trLoadTrendSubjects(){
 const start=tr$("trendStart").value,rows=await trSubjectsFor(start),endId=tr$("trendEnd").value,endRows=endId?await trSubjectsFor(endId):rows;
 const endNames=new Set(endRows.map(x=>x.subject_name));
 const list=rows.filter(x=>endNames.has(x.subject_name));
 const el=tr$("trendSubject"),prev=el.value;el.replaceChildren(new Option("教科を選択",""));
 list.forEach(s=>el.add(new Option(s.subject_name,s.subject_name)));if(list.some(s=>s.subject_name===prev))el.value=prev;
}
async function trLoadCompareSubjects(){
 const a=tr$("compareTestA").value,b=tr$("compareTestB").value;
 const [aa,bb]=await Promise.all([trSubjectsFor(a),trSubjectsFor(b)]);
 const names=new Set(bb.map(x=>x.subject_name)),list=aa.filter(x=>names.has(x.subject_name));
 const el=tr$("compareSubject"),prev=el.value;el.replaceChildren(new Option("教科を選択",""));
 list.forEach(s=>el.add(new Option(s.subject_name,s.subject_name)));if(list.some(s=>s.subject_name===prev))el.value=prev;
}
async function trLoadTrendStudents(){
 const start=tr$("trendStart").value,end=tr$("trendEnd").value;if(!start||!end)return;
 const ordered=trTests.filter(t=>{const a=trTests.findIndex(x=>x.id===start),b=trTests.findIndex(x=>x.id===end),i=trTests.findIndex(x=>x.id===t.id);return i>=Math.min(a,b)&&i<=Math.max(a,b);});
 const ids=ordered.map(t=>t.id);if(!ids.length)return;
 const {data,error}=await trDb.from("answer_sheets").select("student_id").in("test_id",ids).not("student_id","is",null);
 if(error)throw error;
 const studentIds=[...new Set((data||[]).map(x=>x.student_id))],el=tr$("trendStudent"),prev=el.value;
 el.replaceChildren(new Option("生徒を選択",""));
 if(studentIds.length){for(let i=0;i<studentIds.length;i+=150){const {data:students,error:se}=await trDb.from("students").select("id,student_no,name").in("id",studentIds.slice(i,i+150)).order("student_no");if(se)throw se;(students||[]).forEach(s=>el.add(new Option([s.student_no,s.name].filter(Boolean).join(" / "),s.id)));}}
 if(studentIds.includes(prev))el.value=prev;
}
async function trGetStats(testId,subjectName){
 const test=trTests.find(t=>t.id===testId);if(!test)throw new Error("テストが見つかりません。");
 const subjects=await trSubjectsFor(testId),subject=subjects.find(s=>s.subject_name===subjectName);
 if(!subject)return {test,subject:null,values:[],avg:0,sd:0,max:0,count:0,rate:null,students:new Map()};
 const {data:answers,error:ae}=await trDb.from("answer_sheets").select("id,test_id,student_id,subject_id,status,created_at").eq("test_id",testId).eq("subject_id",subject.id).not("student_id","is",null).in("status",["marked","published"]);
 if(ae)throw ae;
 const latest=new Map();
 (answers||[]).sort((a,b)=>String(a.created_at||"").localeCompare(String(b.created_at||""))).forEach(a=>latest.set(a.student_id,a));
 const selected=[...latest.values()],answerIds=selected.map(a=>a.id);let scores=[];
 for(let i=0;i<answerIds.length;i+=150){const {data,error}=await trDb.from("scores").select("answer_sheet_id,score,status").in("answer_sheet_id",answerIds.slice(i,i+150));if(error)throw error;scores.push(...(data||[]));}
 const {data:boxes,error:be}=await trDb.from("layout_boxes").select("points,box_role,box_type,label,subject_id").eq("test_id",testId).eq("subject_id",subject.id).eq("box_type","answer");
 if(be)throw be;
 const max=(boxes||[]).filter(b=>(b.box_role||"answer")==="answer"&&!["QR","氏名","生徒番号","小計","合計"].includes(b.label||"")).reduce((n,b)=>n+Number(b.points||0),0)||Number(test.max_score||0);
 const values=selected.map(a=>({studentId:a.student_id,score:scores.filter(s=>s.answer_sheet_id===a.id&&s.status!=="unmarked").reduce((n,s)=>n+Number(s.score||0),0)}));
 const raw=values.map(x=>x.score),avg=raw.length?raw.reduce((a,b)=>a+b,0)/raw.length:0,sd=raw.length?Math.sqrt(raw.reduce((n,v)=>n+(v-avg)**2,0)/raw.length):0;
 let studentRows=[];
 if(values.length){const ids=values.map(x=>x.studentId);for(let i=0;i<ids.length;i+=150){const {data,error}=await trDb.from("students").select("id,grade,class_name").in("id",ids.slice(i,i+150));if(error)throw error;studentRows.push(...(data||[]));}}
 const studentInfo=new Map(studentRows.map(s=>[s.id,s]));
 const classRates=new Map();
 values.forEach(v=>{const s=studentInfo.get(v.studentId)||{},key=(s.grade||"学年未設定")+" / "+(s.class_name||"クラス未設定");if(!classRates.has(key))classRates.set(key,[]);classRates.get(key).push(max?v.score/max*100:0);});
 return {test,subject,values,avg,sd,max,count:values.length,rate:max?avg/max*100:0,students:new Map(values.map(x=>[x.studentId,x.score])),classRates};
}
async function trRunTrend(){
 const start=tr$("trendStart").value,end=tr$("trendEnd").value,subject=tr$("trendSubject").value,student=tr$("trendStudent").value;
 if(!start||!end||!subject||!student){trMessage("開始・終了テスト、教科、生徒をすべて選択してください。",true);return;}
 tr$("runTrend").disabled=true;trMessage("指定期間の成績を集計しています...");
 try{
  const a=trTests.findIndex(t=>t.id===start),b=trTests.findIndex(t=>t.id===end);if(a<0||b<0)throw new Error("テストを選択してください。");if(a>b)throw new Error("開始テストは終了テストより前に指定してください。");
  const tests=trTests.slice(a,b+1),points=[];
  for(const test of tests){const stats=await trGetStats(test.id,subject);points.push({test,stats,score:stats.students.has(student)?stats.students.get(student):null,rate:stats.students.has(student)&&stats.max?stats.students.get(student)/stats.max*100:null});}
  const valid=points.filter(p=>p.rate!==null),first=valid[0]?.rate,last=valid[valid.length-1]?.rate,change=first==null||last==null?null:last-first;
  tr$("trendTestCount").textContent=String(valid.length)+" / "+tests.length;
  tr$("trendAverage").textContent=valid.length?(valid.reduce((n,p)=>n+p.rate,0)/valid.length).toFixed(1)+"%":"—";
  tr$("trendChange").textContent=change==null?"—":(change>0?"+":"")+change.toFixed(1)+" pt";
  tr$("trendChartTitle").textContent=(tr$("trendStudent").selectedOptions[0]?.textContent||"生徒")+" の"+subject+"成績推移";
  trDraw("trendChart","line",points.map(p=>trTestLabel(p.test)),[
   {label:"選択した生徒",data:points.map(p=>p.rate),borderWidth:3,tension:.25,spanGaps:true},
   {label:"受験者平均",data:points.map(p=>p.stats.rate),borderWidth:2,borderDash:[6,4],tension:.25,spanGaps:true}
  ],true);
  tr$("trendResults").hidden=false;tr$("compareResults").hidden=true;trMessage("指定した期間の成績推移を表示しました。");
 }catch(e){trMessage(e.message,true);}finally{tr$("runTrend").disabled=false;}
}
async function trRunCompare(){
 const a=tr$("compareTestA").value,b=tr$("compareTestB").value,subject=tr$("compareSubject").value;
 if(!a||!b||!subject){trMessage("比較する2つのテストと教科を選択してください。",true);return;}
 if(a===b){trMessage("異なる2つのテストを選択してください。",true);return;}
 tr$("runCompare").disabled=true;trMessage("2つのテストを比較しています...");
 try{
  const [x,y]=await Promise.all([trGetStats(a,subject),trGetStats(b,subject)]);
  tr$("compareAverageA").textContent=x.count?x.avg.toFixed(1)+" / "+x.max:"—";
  tr$("compareAverageB").textContent=y.count?y.avg.toFixed(1)+" / "+y.max:"—";
  const rateDiff=y.rate-x.rate;tr$("compareDifference").textContent=(rateDiff>0?"+":"")+rateDiff.toFixed(1)+" pt";
  const rows=[
   ["受験者数",x.count,y.count,y.count-x.count,"人"],
   ["平均点",x.avg,y.avg,y.avg-x.avg,"点"],
   ["平均得点率",x.rate,y.rate,rateDiff,"%"],
   ["標準偏差",x.sd,y.sd,y.sd-x.sd,"点"]
  ];
  tr$("compareRows").replaceChildren();
  rows.forEach(row=>{const tr=document.createElement("tr");const label=document.createElement("td");label.textContent=row[0];tr.append(label);for(let i=1;i<=3;i++){const td=document.createElement("td");td.className="num";td.textContent=Number(row[i]).toFixed(row[4]==="人"?0:1)+row[4];tr.append(td);}tr$("compareRows").append(tr);});
  trDraw("compareChart","bar",[trTestLabel(x.test),trTestLabel(y.test)],[{label:"平均得点率",data:[x.rate,y.rate],borderWidth:1}],true);
  const bands=["0–9","10–19","20–29","30–39","40–49","50–59","60–69","70–79","80–89","90–100"];
  const distribution=stats=>bands.map((_,i)=>stats.values.filter(v=>{const p=stats.max?v.score/stats.max*100:0;return p>=i*10&&(i===9?p<=100:p<(i+1)*10);}).length);
  trDraw("compareDistribution","bar",bands,[{label:x.test.name,data:distribution(x)},{label:y.test.name,data:distribution(y)}],false);
  const classKeys=[...new Set([...x.classRates.keys(),...y.classRates.keys()])];
  const classAvg=stats=>classKeys.map(k=>{const a=stats.classRates.get(k)||[];return a.length?a.reduce((m,v)=>m+v,0)/a.length:null;});
  trDraw("compareClass","bar",classKeys,[{label:x.test.name,data:classAvg(x)},{label:y.test.name,data:classAvg(y)}],true);
  const [qa,qb]=await Promise.all([trQuestionAccuracy(x),trQuestionAccuracy(y)]);
  const qkeys=[...new Set([...qa.map(r=>r.key),...qb.map(r=>r.key)])];
  const qdata=rows=>qkeys.map(k=>{const r=rows.find(v=>v.key===k);return r? r.rate:null;});
  trDraw("compareQuestions","bar",qkeys,[{label:x.test.name,data:qdata(qa)},{label:y.test.name,data:qdata(qb)}],true);
  tr$("compareResults").hidden=false;tr$("trendResults").hidden=true;trMessage("選択した2つのテストの比較が完了しました。");
 }catch(e){trMessage(e.message,true);}finally{tr$("runCompare").disabled=false;}
}
async function trQuestionAccuracy(stats){
 const {data,error}=await trDb.rpc("get_test_question_accuracy",{p_test_id:stats.test.id,p_subject_id:stats.subject.id});
 if(error)throw error;
 return (data||[]).map(r=>({key:String(r.question_label||r.question_no||"問題"),rate:r.correct_rate==null?null:Number(r.correct_rate)}));
}
function trDraw(id,type,labels,datasets,percent){
 const canvas=tr$(id);if(!canvas||!window.Chart)return;
 if(trCharts[id])trCharts[id].destroy();
 trCharts[id]=new Chart(canvas,{type,data:{labels,datasets},options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},scales:{y:{beginAtZero:true,...(percent?{max:100,ticks:{callback:v=>v+"%"}}:{})}},plugins:{legend:{display:true,position:"bottom"}}}});
}
function trMessage(message,error=false){const el=tr$("analysisMessage");el.textContent=message;el.classList.toggle("error",error);}
