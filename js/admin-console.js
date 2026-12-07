"use strict";
document.addEventListener("DOMContentLoaded",initAdminConsole);
async function initAdminConsole(){
 const status=document.getElementById("adminStatus");
 try{
  const auth=await requireRole("teacher");
  if(!auth)return;
  document.getElementById("teacherName").textContent=auth.profile?.name||"先生";
  document.getElementById("logoutButton").addEventListener("click",()=>logout());
  const db=window.supabaseClient||window.SB;
  const count=(table,role)=>{let q=db.from(table).select("id",{count:"exact",head:true});if(role)q=q.eq("role",role);return q;};
  const [teachers,students,tests,answers,events]=await Promise.all([
   count("profiles","teacher"),count("students"),count("tests"),count("answer_sheets"),
   db.from("student_account_password_events").select("id,student_id,action,created_at").order("created_at",{ascending:false}).limit(8)
  ]);
  for(const r of [teachers,students,tests,answers])if(r.error)throw r.error;
  document.getElementById("teacherCount").textContent=Number(teachers.count||0).toLocaleString("ja-JP");
  document.getElementById("studentCount").textContent=Number(students.count||0).toLocaleString("ja-JP");
  document.getElementById("testCount").textContent=Number(tests.count||0).toLocaleString("ja-JP");
  document.getElementById("answerCount").textContent=Number(answers.count||0).toLocaleString("ja-JP");
  const body=document.getElementById("recentEvents");
  if(events.error){body.innerHTML='<tr><td colspan="3">履歴を取得できませんでした。</td></tr>';}
  else{
   const ids=[...new Set((events.data||[]).map(x=>x.student_id).filter(Boolean))];
   let names=new Map();
   if(ids.length){const s=await db.from("students").select("id,name,student_no").in("id",ids);if(!s.error)names=new Map((s.data||[]).map(x=>[x.id,(x.name||"")+"（"+(x.student_no||"-")+"）"]));}
   body.innerHTML=(events.data||[]).length?(events.data||[]).map(x=>'<tr><td>'+adminEsc(new Date(x.created_at).toLocaleString("ja-JP"))+'</td><td>'+adminEsc(names.get(x.student_id)||"対象生徒")+'</td><td>'+(x.action==="created"?"アカウント作成":"パスワード再設定")+'</td></tr>').join(""):'<tr><td colspan="3">記録はありません。</td></tr>';
  }
  status.textContent="管理情報を読み込みました。";
 }catch(error){console.error(error);status.textContent=error.message||"管理情報の読み込みに失敗しました。";}
}
function adminEsc(value){return String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");}