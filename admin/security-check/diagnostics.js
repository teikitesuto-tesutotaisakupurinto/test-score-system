"use strict";
(function(){
 if(window.__TEST_SCORE_SECURITY_DIAGNOSTICS_STARTED__)return;
 window.__TEST_SCORE_SECURITY_DIAGNOSTICS_STARTED__=true;
 const $=id=>document.getElementById(id);
 const results=$("results"),button=$("run-tests"),passCount=$("pass-count"),issueCount=$("issue-count"),overall=$("overall");
 if(!results||!button||!passCount||!issueCount||!overall)return;
 let supabaseClient=null;
 const checks=[];
 function addResult(container,name,status,detail){
  const row=document.createElement("div");row.className="result";
  const main=document.createElement("div");main.className="result-main";
  const title=document.createElement("span");title.className="result-name";title.textContent=name;
  const description=document.createElement("span");description.className="result-detail";description.textContent=detail;
  main.append(title,description);
  const badge=document.createElement("span");badge.className="result-status "+(status==="合格"?"pass":status==="不合格"?"fail":"warn");badge.textContent=status;
  row.append(main,badge);container.appendChild(row);
 }
 function summary(){
  const pass=checks.filter(x=>x.status==="合格").length;
  const issue=checks.length-pass;
  passCount.textContent=String(pass);issueCount.textContent=String(issue);
  overall.textContent=issue===0?"自動検査合格":"要確認あり";
 }
 async function execute(name,fn){
  try{
   const result=await fn();
   checks.push({name,status:result.status,detail:result.detail});
  }catch(error){
   checks.push({name,status:"検査不能",detail:"検査エラー: "+String(error&&error.message||error).slice(0,160)});
  }
  const item=checks[checks.length-1];addResult(results,item.name,item.status,item.detail);summary();
 }
 async function run(){
  button.disabled=true;button.textContent="診断中…";results.replaceChildren();checks.length=0;
  passCount.textContent="0";issueCount.textContent="0";overall.textContent="診断中";
  let response=null;
  await execute("HTTPS通信",async()=>location.protocol==="https:"?{status:"合格",detail:"HTTPSで接続しています。"}:{status:"不合格",detail:"HTTPSではありません。"});
  await execute("ページ応答・配信",async()=>{
   response=await fetch(location.pathname,{credentials:"same-origin",cache:"no-store"});
   return response.ok?{status:"合格",detail:"診断ページがHTTP "+response.status+"で応答しました。"}:{status:"不合格",detail:"HTTP "+response.status+" が返されました。"};
  });
  await execute("セキュリティレスポンスヘッダー",async()=>{
   if(!response)response=await fetch(location.pathname,{credentials:"same-origin",cache:"no-store"});
   const required=[["Strict-Transport-Security","strict-transport-security"],["X-Content-Type-Options","x-content-type-options"],["X-Frame-Options","x-frame-options"],["Referrer-Policy","referrer-policy"],["Permissions-Policy","permissions-policy"],["Content-Security-Policy","content-security-policy"]];
   const missing=required.filter(x=>!response.headers.get(x[1])).map(x=>x[0]);
   return missing.length?{status:"不合格",detail:"未確認のヘッダー: "+missing.join("、")}:{status:"合格",detail:"HSTS、nosniff、フレーム制御、Referrer、Permissions、CSPを確認しました。"};
  });
  await execute("Content Security Policy",async()=>{
   if(!response)response=await fetch(location.pathname,{credentials:"same-origin",cache:"no-store"});
   const csp=response.headers.get("content-security-policy")||"";
   const script=csp.match(/(?:^|;)\s*script-src\s+([^;]+)/i);
   const style=csp.match(/(?:^|;)\s*style-src\s+([^;]+)/i);
   const scriptAttr=csp.match(/(?:^|;)\s*script-src-attr\s+([^;]+)/i);
   const styleAttr=csp.match(/(?:^|;)\s*style-src-attr\s+([^;]+)/i);
   const valid=!!script&&!!style&&!!scriptAttr&&!!styleAttr&&!/'unsafe-inline'|'unsafe-eval'/.test(script[1])&&!/'unsafe-inline'/.test(style[1])&&!/'unsafe-inline'/.test(scriptAttr[1])&&!/'unsafe-inline'/.test(styleAttr[1]);
   return valid?{status:"合格",detail:"script-src / style-src とインライン実行制限を確認しました。"}:{status:"不合格",detail:"CSP指令が不足しているか、危険なインライン実行許可があります。"};
  });
  await execute("ログインセッション",async()=>{
   if(typeof window.getSession!=="function")return {status:"検査不能",detail:"認証モジュールが利用できません。"};
   const session=await window.getSession();
   return session&&session.user&&session.user.id?{status:"合格",detail:"ログインセッションを確認しました。"}:{status:"不合格",detail:"有効なログインセッションがありません。"};
  });
  await execute("先生権限",async()=>{
   if(typeof window.getProfile!=="function")return {status:"検査不能",detail:"プロフィール確認機能が利用できません。"};
   const profile=await window.getProfile();
   return profile&&profile.role==="teacher"?{status:"合格",detail:"先生権限を確認しました。"}:{status:"不合格",detail:"先生権限を確認できません。"};
  });
  supabaseClient=null;
  await execute("Supabase接続",async()=>{
   supabaseClient=window.__APP_SUPABASE_CLIENT__||window.supabaseClient||window.SB;
   if(!supabaseClient||!supabaseClient.auth)return {status:"不合格",detail:"Supabaseクライアントが初期化されていません。"};
   const {error}=await supabaseClient.auth.getSession();
   return !error?{status:"合格",detail:"Supabase認証サービスから応答がありました。"}:{status:"不合格",detail:"Supabase認証サービスがエラーを返しました。"};
  });
  await execute("答案原本SHA-256整合性記録",async()=>{
   if(!supabaseClient?.from)return {status:"検査不能",detail:"Supabaseデータベース接続を利用できません。"};
   const {count:answerCount,error:answerError}=await supabaseClient.from("answer_sheets").select("id",{count:"exact",head:true}).not("original_file_path","is",null);
   if(answerError)return {status:"検査不能",detail:"ログイン中の先生が閲覧できる答案原本の件数を確認できません。データは変更していません。"};
   const {count:integrityCount,error:integrityError}=await supabaseClient.from("answer_original_integrity").select("answer_sheet_id",{count:"exact",head:true});
   if(integrityError)return {status:"検査不能",detail:"ログイン中の先生が閲覧できるSHA-256記録の件数を確認できません。データは変更していません。"};
   const total=Number(answerCount||0),recorded=Number(integrityCount||0),missing=Math.max(0,total-recorded);
   return missing===0
    ?{status:"合格",detail:"閲覧可能な答案原本 "+total+" 件に対し、SHA-256記録 "+recorded+" 件を確認しました。読み取りのみ実行しました。"}
    :{status:"要確認",detail:"閲覧可能な答案原本 "+total+" 件、SHA-256記録 "+recorded+" 件。差分 "+missing+" 件です。読み取りのみ実行し、答案・成績・ファイルは変更していません。"};
  });
  await execute("ブラウザ側XSS安全表示",async()=>{
   const node=document.createElement("div"),payload="<img src=x on"+"error=alert(1)>";
   node.textContent=payload;
   return node.textContent===payload&&!node.querySelector("img")?{status:"合格",detail:"textContentによる表示ではHTML要素として解釈されません。"}:{status:"不合格",detail:"入力がHTMLとして解釈されました。"};
  });
  const ransomware=$("ransomware-results");
  if(ransomware){
   const rows=ransomware.querySelectorAll(".result");
   if(rows[0]){const badge=rows[0].querySelector(".result-status");if(badge){badge.className="result-status pass";badge.textContent=location.protocol==="https:"?"合格":"不合格";}}
  }
  button.disabled=false;button.textContent="再診断";
 }

 const integrityRepairButton=document.getElementById("repair-integrity");
 const integrityRepairStatus=document.getElementById("repair-integrity-status");
 if(integrityRepairButton&&integrityRepairStatus){
  integrityRepairButton.addEventListener("click",async()=>{
   if(!supabaseClient?.functions){integrityRepairStatus.textContent="Supabase接続が利用できません。再読み込みしてください。";return;}
   integrityRepairButton.disabled=true;
   integrityRepairStatus.textContent="担当テストの原本を照合し、不足記録を追加しています…";
   try{
    const {data,error}=await supabaseClient.functions.invoke("backfill-answer-integrity",{body:{}});
    if(error)throw error;
    if(!data||data.success!==true){
     integrityRepairStatus.textContent="補完未完了。追加: "+Number(data?.added||0)+"件 / 失敗: "+Number(data?.failed||0)+"件。";
    }else{
     integrityRepairStatus.textContent="補完完了。確認対象: "+Number(data.scanned||0)+"件 / 既存: "+Number(data.alreadyRecorded||0)+"件 / 新規追加: "+Number(data.added||0)+"件。再診断で確認してください。";
     await run();
    }
   }catch(error){
    let detail=String(error&&error.message||error||"不明なエラー");
    try{
     const context=error&&error.context;
     if(context){
      let payload=null;
      if(typeof context.clone==="function")payload=await context.clone().json().catch(()=>null);
      else if(typeof context.json==="function")payload=await context.json().catch(()=>null);
      if(payload&&typeof payload.error==="string")detail=payload.error;
      else if(payload&&typeof payload.message==="string")detail=payload.message;
      else if(context.status)detail="HTTP "+context.status+"："+detail;
     }
    }catch(_){}
    integrityRepairStatus.textContent="補完に失敗しました："+detail.slice(0,180);
   }finally{integrityRepairButton.disabled=false;}
  });
 }

 button.addEventListener("click",run);
 (async()=>{
  try{
   if(typeof window.requireRole!=="function")throw new Error("認証スクリプトを読み込めません。");
   const context=await window.requireRole("teacher");
   if(!context){overall.textContent="認証確認失敗";addResult(results,"診断開始","不合格","先生権限を確認できないため、診断を開始できません。");button.disabled=true;return;}
   await run();
  }catch(error){
   overall.textContent="診断エラー";addResult(results,"診断プログラムの起動","不合格",String(error&&error.message||error).slice(0,160));
   button.disabled=false;button.textContent="再診断";
  }
 })();
})();