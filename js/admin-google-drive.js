"use strict";
document.addEventListener("DOMContentLoaded",async()=>{
 const status=document.getElementById("driveStatus");
 const button=document.getElementById("connectDriveButton");
 const setStatus=(message)=>{status.textContent=message;};
 document.getElementById("logoutButton")?.addEventListener("click",()=>logout());
 try{
  const auth=await requireRole("teacher");
  if(!auth)return;
  const session=await getSession();
  if(!session)throw new Error("管理コンソールのログイン状態を確認できません。管理コンソールへログインし直してください。");
  setStatus("Nodeサーバーの稼働を確認しています…");
  const nodeBase="https://test-score-system-node.onrender.com";
  let health;
  try{
   const healthResponse=await fetch(nodeBase+"/health",{method:"GET",mode:"cors",credentials:"omit",cache:"no-store"});
   if(!healthResponse.ok)throw new Error("Nodeサーバーの稼働確認に失敗しました（HTTP "+healthResponse.status+"）。");
   health=await healthResponse.json();
   if(!health?.ok)throw new Error("Nodeサーバーのヘルスチェック応答が不正です。");
  }catch(healthError){
   if(healthError instanceof TypeError)throw new Error("Nodeサーバーの /health に接続できません。Nodeサービスの起動状態・DNS・CORSを確認してください。");
   throw healthError;
  }
  setStatus("接続状態を確認しています…");
  let response;
  try{
   response=await fetch(nodeBase+"/drive/status",{method:"GET",mode:"cors",credentials:"omit",cache:"no-store",headers:{Authorization:"Bearer "+session.access_token}});
  }catch(statusError){
   if(statusError instanceof TypeError)throw new Error("Nodeサーバーは応答していますが、/drive/status の通信に失敗しました。認証ヘッダー付きリクエストのCORS設定を確認してください。");
   throw statusError;
  }
  if(!response.ok){
   if(response.status===403)throw new Error("先生アカウントの権限を確認できません（HTTP 403）。");
   if(response.status===503)throw new Error("NodeサーバーからSupabaseへの接続に失敗しました。サーバーログを確認してください（HTTP 503）。");
   throw new Error("Google Driveの接続状態を取得できませんでした（HTTP "+response.status+"）。");
  }
  const data=await response.json();
  setStatus(data.connected?"接続済み：Google Driveの専用フォルダが登録されています。":"未接続：Google Driveを接続してください。");
  button.disabled=false;
  button.addEventListener("click",async()=>{
   button.disabled=true;
   setStatus("Googleアカウントへの接続を開始しています…");
   try{
    const start=await fetch("https://test-score-system-node.onrender.com/auth/google/start",{method:"POST",mode:"cors",credentials:"omit",cache:"no-store",headers:{Authorization:"Bearer "+session.access_token}});
    const result=await start.json().catch(()=>({}));
    if(!start.ok||!result.authorizationUrl)throw new Error(result.error==="google_drive_not_configured"?"Google Drive連携のサーバー設定が不足しています。":start.status===503?"Google認証の開始処理でサーバー接続エラーが発生しました（HTTP 503）。":"Google認証を開始できませんでした（HTTP "+start.status+"）。");
    location.assign(result.authorizationUrl);
   }catch(startError){
    console.error("Google Drive OAuth start:",startError);
    setStatus(startError?.message||"Google認証を開始できませんでした。");
    button.disabled=false;
   }
  },{once:true});
 }catch(error){
  console.error("Admin Google Drive:",error);
  const message=error instanceof TypeError
   ?"Nodeサーバーとの通信に失敗しました。CORS・接続先・サーバー応答を確認する必要があります。"
   :(error?.message||"Google Driveの接続状態を確認できませんでした。");
  setStatus(message);
  button.disabled=true;
 }
});