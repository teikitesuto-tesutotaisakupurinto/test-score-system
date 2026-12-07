"use strict";

/* Shared authentication state: deduplicate user/profile/student reads per page. */
const APP_AUTH_CACHE = { userPromise:null, profilePromise:null, studentPromises:new Map(), context:null };
function clearAuthCache(){
  APP_AUTH_CACHE.userPromise=null; APP_AUTH_CACHE.profilePromise=null;
  APP_AUTH_CACHE.studentPromises.clear(); APP_AUTH_CACHE.context=null;
  window.__APP_AUTH_CONTEXT__=null;
}
function getSupabaseClient(){
  const client=window.__APP_SUPABASE_CLIENT__||window.supabaseClient||window.SB||null;
  if(!client||!client.auth||typeof client.from!=="function") throw new Error("共通Supabase Clientがありません。Supabase SDKと /js/config.js を auth.js より先に読み込んでください。");
  window.__APP_SUPABASE_CLIENT__=client;window.supabaseClient=client;window.SB=client;return client;
}
async function getSession(){const {data,error}=await getSupabaseClient().auth.getSession();if(error)throw error;return data?.session||null;}
async function getCurrentUser(){
  if(!APP_AUTH_CACHE.userPromise) APP_AUTH_CACHE.userPromise=(async()=>{const {data,error}=await getSupabaseClient().auth.getUser();if(error)throw error;return data?.user||null;})().catch(e=>{APP_AUTH_CACHE.userPromise=null;throw e;});
  return APP_AUTH_CACHE.userPromise;
}
async function getProfile(){
  if(!APP_AUTH_CACHE.profilePromise) APP_AUTH_CACHE.profilePromise=(async()=>{
    const user=await getCurrentUser();if(!user)return null;
    const {data,error}=await getSupabaseClient().from("profiles").select("id,name,role").eq("id",user.id).maybeSingle();
    if(error)throw new Error(`プロフィール取得エラー: ${error.message}`);
    const profile={id:user.id,name:data?.name||user.email||"ユーザー",role:data?.role||null,user};
    APP_AUTH_CACHE.context={user,profile};window.__APP_AUTH_CONTEXT__=APP_AUTH_CACHE.context;return profile;
  })().catch(e=>{APP_AUTH_CACHE.profilePromise=null;throw e;});
  return APP_AUTH_CACHE.profilePromise;
}
async function getStudentForUser(userId){
  if(!userId)return null;
  if(!APP_AUTH_CACHE.studentPromises.has(userId)){
    const promise=(async()=>{const {data,error}=await getSupabaseClient().from("students").select("id,student_no,name,grade,class_name,active,auth_user_id").eq("auth_user_id",userId).eq("active",true).maybeSingle();if(error)throw new Error(`生徒情報取得エラー: ${error.message}`);return data||null;})().catch(e=>{APP_AUTH_CACHE.studentPromises.delete(userId);throw e;});
    APP_AUTH_CACHE.studentPromises.set(userId,promise);
  }
  return APP_AUTH_CACHE.studentPromises.get(userId);
}
async function requireStudent(){
  const [user,profile]=await Promise.all([getCurrentUser(),getProfile()]);
  if(!user||!profile){location.replace("/login");return null;}
  if(profile.role!=="student"){redirectByRole(profile.role);return null;}
  const student=await getStudentForUser(user.id);if(!student)throw new Error("ログイン中の生徒情報が登録されていません。");
  const context={user,profile,student};APP_AUTH_CACHE.context=context;window.__APP_AUTH_CONTEXT__=context;return context;
}
function redirectByRole(role){
  if(role==="student"){location.replace("/student/");return;}
  if(role==="admin"){location.replace("/admin");return;}
  if(role==="teacher"){location.replace("/teacher/index.html");return;}
  location.replace("/login");
}
async function redirectAfterLogin(){clearAuthCache();const profile=await getProfile();if(!profile)throw new Error("プロフィールを取得できませんでした。");redirectByRole(profile.role);}
async function goByRole(){return redirectAfterLogin();}
async function requireRole(requiredRole){
  const [user,profile]=await Promise.all([getCurrentUser(),getProfile()]);
  if(!user||!profile){location.replace("/login");return null;}
  const roleMatches=!requiredRole||profile.role===requiredRole||(requiredRole==="teacher"&&profile.role==="admin");
  if(!roleMatches){redirectByRole(profile.role);return null;}
  const context={user,profile};APP_AUTH_CACHE.context=context;window.__APP_AUTH_CONTEXT__=context;return context;
}
async function login(email,password){
  clearAuthCache();
  const {data,error}=await getSupabaseClient().auth.signInWithPassword({email:String(email||"").trim(),password:String(password||"")});
  if(error)throw error;if(data?.user)APP_AUTH_CACHE.userPromise=Promise.resolve(data.user);return data;
}
let logoutInProgress=false;
async function signOut(){
  if(logoutInProgress)return;logoutInProgress=true;const client=getSupabaseClient();
  try{
    const {error}=await client.auth.signOut({scope:"global"});
    if(error){console.warn("Global sign out failed; clearing this device session.",error);const local=await client.auth.signOut({scope:"local"});if(local.error)console.error("Local sign out failed:",local.error);}
  }catch(error){console.error("signOut:",error);try{await client.auth.signOut({scope:"local"});}catch(localError){console.error("Local sign out failed:",localError);}}
  finally{clearAuthCache();location.replace("/login?logged_out=1");}
}
async function logout(){return signOut();}
window.getSession=getSession;window.getCurrentUser=getCurrentUser;window.getProfile=getProfile;window.getStudentForUser=getStudentForUser;window.requireStudent=requireStudent;window.requireRole=requireRole;window.login=login;window.goByRole=goByRole;window.redirectAfterLogin=redirectAfterLogin;window.signOut=signOut;window.logout=logout;window.clearAuthCache=clearAuthCache;
