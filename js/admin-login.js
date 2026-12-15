"use strict";
document.addEventListener("DOMContentLoaded",initAdminLogin);
async function initAdminLogin(){
 const form=document.getElementById("adminLoginForm"),button=document.getElementById("adminLoginButton"),message=document.getElementById("adminLoginMessage");
 const requested=new URLSearchParams(location.search).get("next")||"/admin/accounts";
 const next=requested.startsWith("/admin/")&&!requested.startsWith("/admin/login")?requested:"/admin/accounts";
 try{const user=await getCurrentUser();if(user){const profile=await getProfile();if(profile?.role==="teacher"){location.replace(next);return;}message.textContent="このアカウントには管理コンソールの利用権限がありません。";}}catch(_){clearAuthCache();}
 form.addEventListener("submit",async event=>{event.preventDefault();message.textContent="";button.disabled=true;button.textContent="認証中...";
  try{await login(document.getElementById("email").value,document.getElementById("password").value);const profile=await getProfile();if(profile?.role!=="teacher"){message.textContent="このアカウントには管理コンソールの利用権限がありません。先生アカウントでログインしてください。";await getSupabaseClient().auth.signOut({scope:"local"});clearAuthCache();return;}location.replace(next);}
  catch(error){message.textContent=error?.message==="Invalid login credentials"?"メールアドレスまたはパスワードが正しくありません。":error?.message||"ログインできませんでした。";}
  finally{button.disabled=false;button.textContent="ログイン";}
 });
}
