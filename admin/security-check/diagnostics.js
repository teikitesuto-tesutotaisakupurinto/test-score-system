"use strict";
(async function(){
 const results=document.getElementById("results");
 const button=document.getElementById("run-tests");
 const passCount=document.getElementById("pass-count");
 const issueCount=document.getElementById("issue-count");
 const overall=document.getElementById("overall");
 if(!results||!button||!passCount||!issueCount||!overall)return;
 function add(name,status,detail){
  const row=document.createElement("div");row.className="security-result";
  const left=document.createElement("div");left.textContent=name;
  const small=document.createElement("small");small.textContent=detail;left.appendChild(small);
  const right=document.createElement("span");right.className="security-status "+(status==="合格"?"pass":status==="不合格"?"fail":"warn");right.textContent=status;
  row.append(left,right);results.appendChild(row);
 }
 function setSummary(items){
  const passed=items.filter(x=>x.status==="合格").length;
  const issues=items.length-passed;
  passCount.textContent=String(passed);issueCount.textContent=String(issues);
  overall.textContent=issues===0?"自動検査合格":"要確認あり";
 }
 async function run(){
  button.disabled=true;button.textContent="診断中…";results.replaceChildren();
  passCount.textContent="0";issueCount.textContent="0";overall.textContent="診断中";
  const items=[];
  const check=async(name,fn)=>{
   try{const r=await fn();items.push({name,status:r.status,detail:r.detail});}
   catch(e){items.push({name,status:"検査不能",detail:"検査中にエラーが発生しました: "+String(e&&e.message||e).slice(0,180)});}
   const last=items[items.length-1];add(last.name,last.status,last.detail);setSummary(items);
  };
  await check("ログインセッション",async()=>{
   if(typeof window.getSession!=="function")return {status:"検査不能",detail:"認証スクリプトが読み込まれていません。"};
   const session=await window.getSession();
   return session&&session.user&&session.user.id?{status:"合格",detail:"有効なログインセッションを確認しました。"}:{status:"不合格",detail:"有効なログインセッションがありません。"};
  });
  await check("アカウント権限",async()=>{
   if(typeof window.getProfile!=="function")return {status:"検査不能",detail:"プロフィール確認機能がありません。"};
   const profile=await window.getProfile();
   return profile&&profile.role==="teacher"?{status:"合格",detail:"先生権限を確認しました。"}:{status:"不合格",detail:"先生権限を確認できません。"};
  });
  await check("Supabase接続",async()=>{
   const client=window.__APP_SUPABASE_CLIENT__;
   if(!client||!client.auth)return {status:"不合格",detail:"Supabaseクライアントが初期化されていません。"};
   const {error}=await client.auth.getSession();
   return !error?{status:"合格",detail:"Supabaseクライアントから応答がありました。"}:{status:"不合格",detail:"Supabase認証APIがエラーを返しました。"};
  });
  await check("HTTPS",async()=>location.protocol==="https:"?{status:"合格",detail:"HTTPSでページを開いています。"}:{status:"不合格",detail:"HTTPSではありません。"});
  await check("診断ページ応答",async()=>{
   const response=await fetch(location.pathname,{credentials:"same-origin",cache:"no-store"});
   return response.ok?{status:"合格",detail:"診断ページがHTTP "+response.status+"で応答しました。"}:{status:"不合格",detail:"HTTP "+response.status+" が返されました。"};
  });
  await check("Content Security Policy",async()=>{
   const response=await fetch(location.pathname,{credentials:"same-origin",cache:"no-store"});
   const meta=document.querySelector('meta[http-equiv="Content-Security-Policy"]');
   const csp=(meta&&meta.content)||response.headers.get("content-security-policy")||"";
   const script=csp.match(/(?:^|;)\s*script-src\s+([^;]+)/i);
   const style=csp.match(/(?:^|;)\s*style-src\s+([^;]+)/i);
   const safe=!!csp&&!!script&&!!style&&!/'unsafe-inline'/.test(script[1])&&!/'unsafe-eval'/.test(script[1])&&!/'unsafe-inline'/.test(style[1]);
   return safe?{status:"合格",detail:"CSPにscript-src/style-srcがあり、unsafe-inline・unsafe-evalは許可されていません。"}:{status:"不合格",detail:"CSPがないか、危険な許可設定または必要な指令の欠落があります。"};
  });
  await check("サーバー側セッションAPI",async()=>{
   const response=await fetch("/auth/session",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:"{}"});
   return response.status===400?{status:"合格",detail:"サーバーが不正な空セッションを拒否しました（HTTP 400）。"}:{status:"検査不能",detail:"期待したサーバーAPI応答ではありません（HTTP "+response.status+"）。サーバーAPIが稼働していない可能性があります。"};
  });
  await check("XSS安全表示（ブラウザ）",async()=>{
   const probe=document.createElement("div");const payload="<img src=x on"+"error=alert(1)>";
   probe.textContent=payload;
   return probe.textContent===payload&&probe.querySelector("img")===null?{status:"合格",detail:"テキスト表示で入力がHTML要素として実行されないことを確認しました。"}:{status:"不合格",detail:"入力がHTML要素として解釈されました。"};
  });
  button.disabled=false;button.textContent="再診断";
 }
 window.addEventListener("error",event=>{
  if(overall.textContent==="診断中"){add("診断プログラムの実行エラー","不合格",String(event.message||"JavaScriptエラー").slice(0,180));overall.textContent="診断エラー";}
 });
 window.addEventListener("unhandledrejection",event=>{
  if(overall.textContent==="診断中"){add("非同期処理エラー","不合格",String(event.reason&&event.reason.message||event.reason||"非同期処理エラー").slice(0,180));overall.textContent="診断エラー";}
 });
 button.addEventListener("click",run);
 try{
  if(typeof window.requireRole!=="function")throw new Error("認証スクリプトを読み込めません。");
  const context=await window.requireRole("teacher");
  if(!context){overall.textContent="認証確認失敗";add("診断開始","不合格","先生権限を確認できないため診断を開始できません。");return;}
  await run();
 }catch(error){
  overall.textContent="診断エラー";add("診断プログラムの起動","不合格",String(error&&error.message||error).slice(0,180));
  button.disabled=false;button.textContent="再診断";
 }
})();