"use strict";

// Apply the supplied SVG favicon across authenticated and public app pages.
(function(){const link=document.createElement("link");link.rel="icon";link.type="image/svg+xml";link.href="/favicon.svg?v=20261214";document.head.appendChild(link);})();

/* Shared authentication state and pre-render access gate. */
const APP_AUTH_CACHE={userPromise:null,profilePromise:null,studentPromises:new Map(),context:null};
const APP_IS_ADMIN_PATH=/^\/admin(?:\/|$)/.test(location.pathname);
const APP_PUBLIC_PATH=["/login","/login.html","/admin/login","/admin/login/","/admin/login.html","/403","/403.html"].includes(location.pathname);
if(!APP_PUBLIC_PATH){
  document.documentElement.classList.add("app-auth-pending");
  const gateStyle=document.createElement("style");
  gateStyle.textContent="html.app-auth-pending body{visibility:hidden!important}.app-forbidden{visibility:visible!important;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f3f5f7;font-family:Arial,'Noto Sans JP',sans-serif;color:#182b3a}.app-forbidden-card{width:min(560px,100%);padding:36px;background:#fff;border:1px solid #d8e0e7;border-radius:10px;box-shadow:0 14px 40px rgba(20,40,60,.08)}.app-forbidden-code{font-size:12px;font-weight:800;letter-spacing:.16em;color:#a33b3b}.app-forbidden h1{margin:12px 0;font-size:25px}.app-forbidden p{color:#536474;line-height:1.8;font-size:14px}.app-forbidden-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:24px}.app-forbidden a{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 16px;border-radius:5px;border:1px solid #cbd5df;color:#2d4c63;text-decoration:none;font-size:13px}.app-forbidden a.primary{background:#254d6b;border-color:#254d6b;color:#fff}";
  (document.head||document.documentElement).appendChild(gateStyle);
  if(APP_IS_ADMIN_PATH){
    const applyAdminShell=()=>document.body.classList.add("admin-console-page");
    if(document.body)applyAdminShell();else document.addEventListener("DOMContentLoaded",applyAdminShell,{once:true});
    if(!document.querySelector('link[data-admin-console-css]')){
      const link=document.createElement("link");link.rel="stylesheet";link.href="/css/admin-console.css?v=20261207-admin";link.dataset.adminConsoleCss="1";document.head.appendChild(link);
    }
  }
}
function clearAuthCache(){APP_AUTH_CACHE.userPromise=null;APP_AUTH_CACHE.profilePromise=null;APP_AUTH_CACHE.studentPromises.clear();APP_AUTH_CACHE.context=null;window.__APP_AUTH_CONTEXT__=null;}
function normalizeRole(role){return role==="admin"?"teacher":role;}
function getSupabaseClient(){
 const client=window.__APP_SUPABASE_CLIENT__||window.supabaseClient||window.SB||null;
 if(!client||!client.auth||typeof client.from!=="function")throw new Error("共通Supabase Clientがありません。Supabase SDKと /js/config.js を auth.js より先に読み込んでください。");
 window.__APP_SUPABASE_CLIENT__=client;window.supabaseClient=client;window.SB=client;return client;
}
async function getSession(){const {data,error}=await getSupabaseClient().auth.getSession();if(error)throw error;return data?.session||null;}

async function syncGoogleDriveFile(bucket,storagePath){
 const session=await getSession();
 if(!session?.access_token)throw new Error("Google Drive同期には再ログインが必要です。");
 const response=await fetch("https://test-score-system-node.onrender.com/drive/sync",{method:"POST",headers:{"Authorization":"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify({bucket,path:storagePath})});
 const result=await response.json().catch(()=>({}));
 if(!response.ok||!result.ok){
  const messages={google_drive_not_connected:"Google Driveが未接続です。管理コンソールで接続してください。",google_token_refresh_failed:"Google Driveの認証期限が切れています。再接続してください。",source_file_unavailable:"Supabaseに保存したファイルを読み込めませんでした。",file_too_large_for_drive_sync:"25MBを超えるファイルはDrive同期に対応していません。"};
  throw new Error(messages[result.error]||"Google Driveへの保存に失敗しました（"+(result.error||response.status)+"）。");
 }
 return result;
}
async function getCurrentUser(){
 if(!APP_AUTH_CACHE.userPromise)APP_AUTH_CACHE.userPromise=(async()=>{const session=await getSession();return session?.user||null;})().catch(e=>{APP_AUTH_CACHE.userPromise=null;throw e;});
 return APP_AUTH_CACHE.userPromise;
}
async function getProfile(){
 if(!APP_AUTH_CACHE.profilePromise)APP_AUTH_CACHE.profilePromise=(async()=>{
  const user=await getCurrentUser();if(!user)return null;
  const {data,error}=await getSupabaseClient().from("profiles").select("id,name,role").eq("id",user.id).maybeSingle();
  if(error)throw new Error("プロフィールを確認できませんでした。");
  const profile={id:user.id,name:data?.name||user.email||"ユーザー",role:normalizeRole(data?.role||null),user};
  APP_AUTH_CACHE.context={user,profile};window.__APP_AUTH_CONTEXT__=APP_AUTH_CACHE.context;return profile;
 })().catch(e=>{APP_AUTH_CACHE.profilePromise=null;throw e;});
 return APP_AUTH_CACHE.profilePromise;
}
function releaseAuthGate(){document.documentElement.classList.remove("app-auth-pending");}
function renderAccessDenied(title="アクセスが拒否されました",message="この画面を利用する権限がありません。"){
 document.documentElement.classList.remove("app-auth-pending");
 if(!document.body)return;
 document.body.innerHTML='<main class="app-forbidden"><section class="app-forbidden-card"><div class="app-forbidden-code">403 · FORBIDDEN</div><h1>'+title+'</h1><p>'+message+'</p><div class="app-forbidden-actions"><a class="primary" href="/admin/login">管理コンソールのログイン</a><a href="/login">ログイン画面へ</a><a href="/">トップへ戻る</a></div></section></main>';
}
async function getStudentForUser(userId){
 if(!userId)return null;
 if(!APP_AUTH_CACHE.studentPromises.has(userId)){
  const promise=(async()=>{const {data,error}=await getSupabaseClient().from("students").select("id,student_no,name,grade,class_name,school_name,municipality,active,auth_user_id").eq("auth_user_id",userId).eq("active",true).maybeSingle();if(error)throw new Error("生徒情報を確認できませんでした。");return data||null;})().catch(e=>{APP_AUTH_CACHE.studentPromises.delete(userId);throw e;});
  APP_AUTH_CACHE.studentPromises.set(userId,promise);
 }
 return APP_AUTH_CACHE.studentPromises.get(userId);
}
async function requireStudent(){
 try{
  const user=await getCurrentUser();if(!user){location.replace("/login");return null;}
  const profile=await getProfile();if(!profile){renderAccessDenied("403 · 利用者情報を確認できません","アカウント情報が登録されていません。管理者に確認してください。");return null;}
  if(profile.role!=="student"){redirectByRole(profile.role);return null;}
  const student=await getStudentForUser(user.id);if(!student){renderAccessDenied("403 · 生徒情報がありません","このアカウントに対応する生徒情報が登録されていません。");return null;}
  const context={user,profile,student};APP_AUTH_CACHE.context=context;window.__APP_AUTH_CONTEXT__=context;releaseAuthGate();return context;
 }catch(error){console.error("Student access check:",error);renderAccessDenied("認証を確認できませんでした","安全のため、この画面へのアクセスを停止しました。もう一度ログインしてください。");return null;}
}
function redirectByRole(role){role=normalizeRole(role);if(role==="student"){location.replace("/student/");return;}if(role==="teacher"){location.replace("/teacher/");return;}location.replace("/login");}
const APP_NODE_SESSION_URL="https://test-score-system-node.onrender.com/auth/session";
async function syncNodeSession(session){
 if(!session?.access_token||!session?.refresh_token)return false;
 const response=await fetch(APP_NODE_SESSION_URL,{method:"POST",mode:"cors",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({access_token:session.access_token,refresh_token:session.refresh_token,expires_in:session.expires_in||3600})});
 if(!response.ok)throw new Error("Node session bridge failed ("+response.status+")");
 return true;
}
async function clearNodeSession(){
 const response=await fetch(APP_NODE_SESSION_URL,{method:"DELETE",mode:"cors",credentials:"include"});
 if(!response.ok&&response.status!==204)throw new Error("Node session clear failed ("+response.status+")");
}
const APP_NODE_AUTH_CLIENT=getSupabaseClient();
APP_NODE_AUTH_CLIENT.auth.onAuthStateChange((event,session)=>{
 Promise.resolve().then(async()=>{
  if(session)await syncNodeSession(session);
  else if(event==="SIGNED_OUT")await clearNodeSession();
 }).catch(error=>console.warn("Node service session synchronization failed:",error));
});
async function redirectAfterLogin(){
 clearAuthCache();
 const session=await getSession();
 if(session)try{await syncNodeSession(session);}catch(error){console.warn("Node service session synchronization failed:",error);}
 const profile=await getProfile();
 if(!profile)throw new Error("プロフィールを取得できませんでした。");
 redirectByRole(profile.role);
}
async function goByRole(){return redirectAfterLogin();}
async function requireRole(requiredRole){
 try{
  const user=await getCurrentUser();
  if(!user){
   if(APP_IS_ADMIN_PATH){const next=encodeURIComponent(location.pathname+location.search+location.hash);location.replace("/admin/login?next="+next);}
   else location.replace("/login");
   return null;
  }
  const profile=await getProfile();
  if(!profile||!profile.role){
   renderAccessDenied("403 · 利用者情報がありません","プロフィールが登録されていないため、アクセスを許可できません。");
   return null;
  }
  const normalizedRequired=normalizeRole(requiredRole);
  const roleMatches=!normalizedRequired||profile.role===normalizedRequired;
  if(!roleMatches){
   if(APP_IS_ADMIN_PATH){renderAccessDenied("403 · 管理コンソールへのアクセスは禁止されています","管理コンソールを利用できるのは先生アカウントのみです。現在のアカウントには管理権限がありません。");}
   else redirectByRole(profile.role);
   return null;
  }
  const context={user,profile};APP_AUTH_CACHE.context=context;window.__APP_AUTH_CONTEXT__=context;releaseAuthGate();return context;
 }catch(error){
  console.error("Access verification failed:",error);
  if(APP_IS_ADMIN_PATH){const next=encodeURIComponent(location.pathname+location.search+location.hash);location.replace("/admin/login?next="+next);}
  else renderAccessDenied("認証を確認できませんでした","認証サーバーへの接続を確認できません。安全のため画面を表示していません。");
  return null;
 }
}
async function login(email,password){
 clearAuthCache();
 const {data,error}=await getSupabaseClient().auth.signInWithPassword({email:String(email||"").trim(),password:String(password||"")});
 if(error)throw error;if(data?.user)APP_AUTH_CACHE.userPromise=Promise.resolve(data.user);if(data?.session)try{await syncNodeSession(data.session);}catch(syncError){console.warn("Node service session synchronization failed:",syncError);}return data;
}
let logoutInProgress=false;
async function signOut(){
 if(logoutInProgress)return;logoutInProgress=true;const client=getSupabaseClient();
 try{const {error}=await client.auth.signOut({scope:"global"});if(error){console.warn("Global sign out failed; clearing this device session.",error);const local=await client.auth.signOut({scope:"local"});if(local.error)console.error("Local sign out failed:",local.error);}}
 catch(error){console.error("signOut:",error);try{await client.auth.signOut({scope:"local"});}catch(localError){console.error("Local sign out failed:",localError);}}
 finally{clearAuthCache();location.replace("/login?logged_out=1");}
}
async function logout(){return signOut();}

window.syncGoogleDriveFile=syncGoogleDriveFile;window.getSession=getSession;window.getCurrentUser=getCurrentUser;window.getProfile=getProfile;window.getStudentForUser=getStudentForUser;window.requireStudent=requireStudent;window.requireRole=requireRole;window.login=login;window.goByRole=goByRole;window.redirectAfterLogin=redirectAfterLogin;window.signOut=signOut;window.logout=logout;window.clearAuthCache=clearAuthCache;window.renderAccessDenied=renderAccessDenied;
