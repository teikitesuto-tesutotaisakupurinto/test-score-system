"use strict";
let accountDB=null, accountStudents=[], currentAction="reset";
document.addEventListener("DOMContentLoaded",initAccountManagement);
async function initAccountManagement(){
 try{
  accountDB=window.supabaseClient||window.SB;
  if(!accountDB)throw new Error("Supabase Clientを初期化できません。");
  const auth=await requireRole("teacher");if(!auth)return;
  document.getElementById("teacherName").textContent=auth.profile?.name||"先生";
  document.getElementById("refreshAccounts").addEventListener("click",loadAccountData);
  document.getElementById("accountSearch").addEventListener("input",renderAccountRows);
  document.getElementById("accountRows").addEventListener("click",handleAccountAction);
  document.getElementById("accountForm").addEventListener("submit",submitAccountAction);
  document.getElementById("generatePassword").addEventListener("click",generateAccountPassword);
  document.getElementById("togglePasswordVisibility").addEventListener("change",e=>{const t=e.target.checked?"text":"password";document.getElementById("accountPassword").type=t;document.getElementById("accountPasswordConfirm").type=t;});
  for(const id of ["closeAccountDialog","cancelAccountDialog"])document.getElementById(id).addEventListener("click",()=>document.getElementById("accountDialog").close());
  document.getElementById("logoutButton").addEventListener("click",()=>logout());
  await loadAccountData();
 }catch(error){setAccountMessage(error.message||"アカウント情報を読み込めませんでした。",true);}
}
async function loadAccountData(){
 setAccountMessage("アカウント情報を読み込んでいます。");
 const [studentsResult,eventsResult]=await Promise.all([
  accountDB.from("students").select("id,student_no,name,grade,class_name,active,auth_user_id").order("student_no",{ascending:true}),
  accountDB.from("student_account_password_events").select("id,student_id,actor_user_id,action,created_at").order("created_at",{ascending:false}).limit(100)
 ]);
 if(studentsResult.error)throw studentsResult.error;
 accountStudents=studentsResult.data||[];
 const linked=accountStudents.filter(s=>s.auth_user_id).length;
 document.getElementById("totalCount").textContent=accountStudents.length.toLocaleString("ja-JP");
 document.getElementById("linkedCount").textContent=linked.toLocaleString("ja-JP");
 document.getElementById("unlinkedCount").textContent=(accountStudents.length-linked).toLocaleString("ja-JP");
 renderAccountRows();
 renderAccountEvents(eventsResult.error?[]:eventsResult.data||[]);
 setAccountMessage(eventsResult.error?"アカウント一覧を読み込みました。操作履歴は取得できませんでした。":"最新のアカウント情報を読み込みました。");
}
function renderAccountRows(){
 const q=(document.getElementById("accountSearch").value||"").trim().toLowerCase();
 const rows=accountStudents.filter(s=>[s.student_no,s.name,s.grade,s.class_name].join(" ").toLowerCase().includes(q));
 document.getElementById("accountRows").innerHTML=rows.length?rows.map(s=>`<tr><td><strong>${esc(s.student_no||"-")}</strong></td><td>${esc(s.name||"-")}</td><td>${esc([s.grade,s.class_name].filter(Boolean).join(" / ")||"-")}</td><td><span class="account-status ${s.auth_user_id?"linked":"unlinked"}">${s.auth_user_id?"設定済み":"未設定"}</span></td><td><div class="row-actions">${s.auth_user_id?`<button class="account-button secondary" data-action="reset" data-id="${s.id}">パスワード再設定</button>`:`<button class="account-button primary" data-action="create" data-id="${s.id}">アカウント作成</button>`}</div></td></tr>`).join(""):'<tr><td colspan="5" class="empty">該当する生徒はいません。</td></tr>';
}
function renderAccountEvents(events){
 const names=new Map(accountStudents.map(s=>[s.id,s.name+"（"+(s.student_no||"-")+"）"]));
 document.getElementById("eventRows").innerHTML=events.length?events.map(e=>`<tr><td>${esc(new Date(e.created_at).toLocaleString("ja-JP"))}</td><td>${esc(names.get(e.student_id)||"削除済み生徒")}</td><td>${e.action==="created"?"アカウント作成":"パスワード再設定"}</td><td>${esc(e.actor_user_id===window.__APP_AUTH_CONTEXT__?.user?.id?"自分":"教師・管理者")}</td></tr>`).join(""):'<tr><td colspan="4" class="empty">操作履歴はありません。</td></tr>';
}
function handleAccountAction(event){
 const button=event.target.closest("button[data-action]");if(!button)return;
 const student=accountStudents.find(s=>s.id===button.dataset.id);if(!student)return;
 currentAction=button.dataset.action;
 document.getElementById("dialogStudentId").value=student.id;
 document.getElementById("dialogStudentName").textContent=student.name||"";
 document.getElementById("dialogStudentNo").textContent="生徒番号："+(student.student_no||"-");
 document.getElementById("dialogTitle").textContent=currentAction==="create"?"ログインアカウント作成":"ログイン情報の再設定";
 document.getElementById("createEmailField").hidden=currentAction!=="create";
 document.getElementById("accountEmail").required=currentAction==="create";
 document.getElementById("submitAccount").textContent=currentAction==="create"?"アカウントを作成":"この内容で再設定";
 document.getElementById("accountPassword").value="";
 document.getElementById("accountPasswordConfirm").value="";
 document.getElementById("accountEmail").value="";
 document.getElementById("dialogMessage").textContent="";
 document.getElementById("dialogMessage").className="account-message";
 document.getElementById("togglePasswordVisibility").checked=false;
 document.getElementById("accountPassword").type="password";document.getElementById("accountPasswordConfirm").type="password";
 document.getElementById("accountDialog").showModal();
}
function generateAccountPassword(){
 const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%_-";
 const bytes=crypto.getRandomValues(new Uint32Array(20));
 const password=Array.from(bytes,n=>alphabet[n%alphabet.length]).join("");
 document.getElementById("accountPassword").value=password;
 document.getElementById("accountPasswordConfirm").value=password;
 document.getElementById("togglePasswordVisibility").checked=true;
 document.getElementById("accountPassword").type="text";document.getElementById("accountPasswordConfirm").type="text";
}
async function submitAccountAction(event){
 event.preventDefault();
 const studentId=document.getElementById("dialogStudentId").value,password=document.getElementById("accountPassword").value,confirm=document.getElementById("accountPasswordConfirm").value;
 const message=document.getElementById("dialogMessage"),button=document.getElementById("submitAccount");
 if(password.length<8||password.length>72){setDialogMessage("パスワードは8〜72文字で入力してください。",true);return;}
 if(password!==confirm){setDialogMessage("確認用パスワードが一致しません。",true);return;}
 if(!window.confirm(currentAction==="create"?"この生徒のログインアカウントを作成しますか？":"この生徒のパスワードを再設定しますか？"))return;
 button.disabled=true;button.textContent="処理中...";
 try{
  const functionName=currentAction==="create"?"create-student-account":"reset-student-password";
  const body=currentAction==="create"?{student_id:studentId,email:document.getElementById("accountEmail").value.trim(),password}:{student_id:studentId,new_password:password};
  const {data,error}=await accountDB.functions.invoke(functionName,{body});
  if(error){let detail=null;try{detail=await error.context?.json?.();}catch(_){}throw new Error(detail?.error||error.message);}
  if(!data?.success)throw new Error(data?.error||"処理に失敗しました。");
  setDialogMessage(data.message||"処理が完了しました。",false);
  document.getElementById("accountPassword").value="";document.getElementById("accountPasswordConfirm").value="";
  await loadAccountData();
  setTimeout(()=>document.getElementById("accountDialog").close(),1200);
 }catch(error){setDialogMessage(error.message||"処理に失敗しました。",true);}
 finally{button.disabled=false;button.textContent=currentAction==="create"?"アカウントを作成":"この内容で再設定";}
}
function setDialogMessage(message,error){const el=document.getElementById("dialogMessage");el.textContent=message;el.className="account-message "+(error?"error":"success");}
function setAccountMessage(message,error=false){const el=document.getElementById("accountMessage");if(el){el.textContent=message;el.className="account-message "+(error?"error":"");}}
function esc(value){return String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");}
