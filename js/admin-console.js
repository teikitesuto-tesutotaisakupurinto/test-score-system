"use strict";
document.addEventListener("DOMContentLoaded",initAdminConsole);
async function initAdminConsole(){
 const status=document.getElementById("adminStatus");
 try{
  const auth=await requireRole("teacher");
  if(!auth)return;
  document.getElementById("teacherName").textContent=auth.profile?.name||"先生";
  const db=window.__APP_SUPABASE_CLIENT__||window.supabaseClient||window.SB;
  const count=table=>db.from(table).select("id",{count:"exact",head:true});
  const [students,tests,answers,events]=await Promise.all([
   count("students"),count("tests"),count("answer_sheets"),
   db.from("student_account_password_events").select("id,student_id,action,created_at").order("created_at",{ascending:false}).limit(8)
  ]);
  for(const result of [students,tests,answers])if(result.error)throw result.error;
  document.getElementById("studentCount").textContent=Number(students.count||0).toLocaleString("ja-JP");
  document.getElementById("testCount").textContent=Number(tests.count||0).toLocaleString("ja-JP");
  document.getElementById("answerCount").textContent=Number(answers.count||0).toLocaleString("ja-JP");
  const body=document.getElementById("recentEvents");
  if(events.error){body.innerHTML='<tr><td colspan="3">履歴を取得できませんでした。</td></tr>';}
  else{
   const ids=[...new Set((events.data||[]).map(x=>x.student_id).filter(Boolean))];
   let names=new Map();
   if(ids.length){const result=await db.from("students").select("id,name,student_no").in("id",ids);if(!result.error)names=new Map((result.data||[]).map(x=>[x.id,[x.name,x.student_no].filter(Boolean).join(" / ")]));}
   body.innerHTML=(events.data||[]).length?(events.data||[]).map(x=>'<tr><td>'+adminEscape(new Date(x.created_at).toLocaleString("ja-JP"))+'</td><td>'+adminEscape(names.get(x.student_id)||"対象生徒")+'</td><td>'+adminEscape(x.action==="created"?"アカウント作成":x.action==="password_reset"?"パスワード再設定":x.action||"アカウント操作")+'</td></tr>').join(""):'<tr><td colspan="3">記録はありません。</td></tr>';
  }
  status.textContent="管理情報を読み込みました。";
 }catch(error){console.error("Admin console:",error);status.textContent=error?.message||"管理情報の読み込みに失敗しました。";}
}
function adminEscape(value){return String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");}