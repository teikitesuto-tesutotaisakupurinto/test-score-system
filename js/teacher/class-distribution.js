"use strict";
let cdDb=null,cdTests=[],cdRows=[];
document.addEventListener("DOMContentLoaded",initializeClassDistribution);
async function initializeClassDistribution(){
 try{
  cdDb=window.supabaseClient||window.SB;if(!cdDb)throw new Error("Supabase Clientが初期化されていません。");
  const auth=await requireRole("teacher");if(!auth)return;
  const name=document.getElementById("teacherName");if(name)name.textContent=auth.profile?.name||"先生";
  document.getElementById("logoutButton")?.addEventListener("click",async()=>logout());
  document.getElementById("reloadButton")?.addEventListener("click",loadClassDistribution);
  await loadClassDistributionTests();
 }catch(error){console.error("クラス成績分布:",error);setCdMessage(error.message||"集計画面を読み込めませんでした。",true);}
}
async function loadClassDistributionTests(){
 setCdMessage("テスト一覧を取得しています...");
 const {data,error}=await cdDb.from("tests").select("id,name,test_date,grade,class_name").is("deleted_at",null).order("test_date",{ascending:false,nullsFirst:false}).order("created_at",{ascending:false});
 if(error)throw error;cdTests=data||[];
 const select=document.getElementById("testSelect");select.replaceChildren(new Option("テストを選択してください",""));
 cdTests.forEach(test=>select.add(new Option([test.name,test.grade,test.class_name].filter(Boolean).join(" / "),test.id)));
 document.getElementById("reloadButton").disabled=!cdTests.length;
 setCdMessage(cdTests.length?"テストを選択して「集計する」を押してください。":"登録されているテストがありません。");
}
async function loadClassDistribution(){
 const testId=document.getElementById("testSelect").value;
 if(!testId){setCdMessage("テストを選択してください。",true);return;}
 const button=document.getElementById("reloadButton");button.disabled=true;setCdMessage("クラス別成績を集計しています...");
 try{
  const {data,error}=await cdDb.rpc("get_test_class_score_distribution",{p_test_id:testId});
  if(error)throw error;cdRows=data||[];renderClassDistribution();
  setCdMessage(cdRows.length?cdRows.length+"クラスの成績分布を集計しました。":"このテストには集計可能な成績データがありません。");
 }catch(error){console.error("クラス成績分布取得:",error);cdRows=[];renderClassDistribution();setCdMessage(error.message||"クラス成績分布を取得できませんでした。",true);}
 finally{button.disabled=false;}
}
function renderClassDistribution(){
 const total=cdRows.reduce((sum,row)=>sum+Number(row.student_count||0),0);
 const averageRate=total?cdRows.reduce((sum,row)=>sum+Number(row.average_rate||0)*Number(row.student_count||0),0)/total:null;
 document.getElementById("classCount").textContent=cdRows.length?cdRows.length.toLocaleString("ja-JP"):"—";
 document.getElementById("studentCount").textContent=total?total.toLocaleString("ja-JP"):"—";
 document.getElementById("overallRate").textContent=averageRate===null?"—":averageRate.toFixed(1)+"%";
 renderDistributionBands();renderClassRows();
}
function renderDistributionBands(){
 const el=document.getElementById("distributionChart");el.replaceChildren();
 const keys=[["0_19","0–19%"],["20_39","20–39%"],["40_59","40–59%"],["60_79","60–79%"],["80_100","80–100%"]];
 const totals=Object.fromEntries(keys.map(([key])=>[key,cdRows.reduce((sum,row)=>sum+Number(row.score_bands?.[key]||0),0)]));
 const max=Math.max(1,...Object.values(totals));
 keys.forEach(([key,label])=>{
  const wrap=document.createElement("div");wrap.className="cd-band";
  const value=document.createElement("div");value.className="cd-band-value";value.textContent=totals[key].toLocaleString("ja-JP")+"人";
  const bar=document.createElement("div");bar.className="cd-band-bar";bar.style.height=(totals[key]/max*95)+"px";
  const caption=document.createElement("div");caption.className="cd-band-label";caption.textContent=label;
  wrap.append(value,bar,caption);el.appendChild(wrap);
 });
}
function renderClassRows(){
 const body=document.getElementById("classRows");body.replaceChildren();
 if(!cdRows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=8;td.className="cd-empty";td.textContent="集計データがありません。";tr.appendChild(td);body.appendChild(tr);return;}
 cdRows.forEach(row=>{
  const tr=document.createElement("tr");addCdCell(tr,row.grade||"—");const cls=document.createElement("td");cls.className="cd-class";cls.textContent=row.class_name||"クラス未設定";tr.appendChild(cls);
  addCdCell(tr,Number(row.student_count||0).toLocaleString("ja-JP")+"人","cd-num");
  addCdCell(tr,formatCdScore(row.average_score,row.max_score),"cd-num");addCdCell(tr,formatCdScore(row.median_score,row.max_score),"cd-num");
  addCdCell(tr,formatCdScore(row.highest_score,row.max_score),"cd-num");addCdCell(tr,formatCdScore(row.lowest_score,row.max_score),"cd-num");
  const rate=document.createElement("td");rate.className="cd-rate";
  const value=document.createElement("strong");value.textContent=Number(row.average_rate||0).toFixed(1)+"%";
  const track=document.createElement("div");track.className="cd-track";const fill=document.createElement("div");fill.className="cd-fill";fill.style.width=Math.max(0,Math.min(100,Number(row.average_rate)||0))+"%";track.appendChild(fill);rate.append(value,track);tr.appendChild(rate);body.appendChild(tr);
 });
}
function addCdCell(tr,value,className=""){const td=document.createElement("td");td.textContent=value;if(className)td.className=className;tr.appendChild(td);}
function formatCdScore(score,max){if(score===null||score===undefined)return"—";const n=Number(score),m=Number(max);return(Number.isFinite(n)?n.toLocaleString("ja-JP",{maximumFractionDigits:1}):"—")+(Number.isFinite(m)?" / "+m.toLocaleString("ja-JP",{maximumFractionDigits:1}):"");}
function setCdMessage(value,isError=false){const el=document.getElementById("message");el.textContent=value;el.classList.toggle("error",isError);}
