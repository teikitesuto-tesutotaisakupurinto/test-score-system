"use strict";
(async function(){
  const $=id=>document.getElementById(id);
  const rows=[];
  const violations=[];
  let running=false;
  document.addEventListener("securitypolicyviolation",event=>{
    violations.push({directive:event.effectiveDirective||event.violatedDirective||"unknown",blocked:event.blockedURI||"inline",disposition:event.disposition||"enforce"});
  });
  function add(name,status,detail){
    rows.push({name,status,detail});
    render();
  }
  function render(){
    $("testResults").innerHTML=rows.map(row=>'<div class="test-row"><div><div class="test-name"></div><div class="test-detail"></div></div><span class="test-status '+row.status+'">'+(row.status==="pass"?"合格":row.status==="fail"?"要確認":"情報")+'</span></div>').join("");
    [...$("testResults").querySelectorAll(".test-row")].forEach((node,index)=>{
      node.querySelector(".test-name").textContent=rows[index].name;
      node.querySelector(".test-detail").textContent=rows[index].detail;
    });
    const failed=rows.filter(x=>x.status==="fail").length;
    const pending=rows.length===0;
    $("overallStatus").textContent=pending?"検証中":failed?"要確認 ("+failed+"件)":"検証完了";
    $("overallStatus").className=failed?"status-fail":"status-pass";
  }
  async function run(){
    if(running)return;
    running=true;$("runAgain").disabled=true;rows.length=0;violations.length=0;render();
    try{
      const response=await fetch(location.pathname+location.search,{method:"GET",cache:"no-store",credentials:"same-origin"});
      const csp=response.headers.get("content-security-policy")||"";
      const meta=document.querySelector('meta[http-equiv="Content-Security-Policy" i]');
      const metaCsp=meta?.content||"";
      $("policyOutput").textContent=csp||"HTTPレスポンスにContent-Security-Policyヘッダーがありません。";
      add("本番ページの取得",response.ok?"pass":"fail","HTTP "+response.status);
      add("HTTPレスポンスのCSPヘッダー",csp?"pass":"fail",csp?"Content-Security-Policyを取得しました。":"CSPヘッダーがありません。");
      const directive=(name,value)=>value.match(new RegExp("(?:^|;)\\s*"+name+"\\s+([^;]+)","i"))?.[1]||"";
      const script=directive("script-src",csp),scriptAttr=directive("script-src-attr",csp);
      const style=directive("style-src",csp),styleAttr=directive("style-src-attr",csp);
      const unsafe=/"unsafe-inline"/i;
      add("JavaScriptのインライン実行制限",!!script&&!unsafe.test(script)&&!unsafe.test(scriptAttr)?"pass":"fail",script?"script-src / script-src-attr に unsafe-inline がありません。":"script-src の設定を確認できません。");
      add("CSSのインライン指定制限",!!style&&!unsafe.test(style)&&!unsafe.test(styleAttr)?"pass":"fail",style?"style-src / style-src-attr に unsafe-inline がありません。":"style-src の設定を確認できません。");
      add("CSSハッシュ設定",/'sha256-[A-Za-z0-9+/=]+'/.test(style)?"pass":"fail",style?"style-src のSHA-256ハッシュを確認しました。":"style-src のSHA-256ハッシュが見つかりません。");
      add("インラインCSS属性の制御",/'unsafe-hashes'/.test(styleAttr)||/^'none'$/i.test(styleAttr)?"pass":"fail",styleAttr||"style-src-attr がありません。");
      add("HTML内CSPメタタグ",meta&&metaCsp?"pass":"info",meta?"HTML内のCSPメタタグも検出しました。":"HTML内メタタグなし（HTTPヘッダーを使用）。");
      const css=document.createElement("link");css.rel="stylesheet";css.href="/css/admin-security-check.css";
      const cssLoaded=await new Promise(resolve=>{css.onload=()=>resolve(true);css.onerror=()=>resolve(false);document.head.appendChild(css);});
      add("同一サイトCSSの読み込み",cssLoaded?"pass":"fail",cssLoaded?"検証用CSSを読み込めました。":"検証用CSSを読み込めませんでした。");
      const probe=document.createElement("div");probe.setAttribute("style","color:rgb(1,2,3)");probe.hidden=true;document.body.appendChild(probe);
      const inlineScript=document.createElement("script");inlineScript.textContent="window.__cspInlineProbeExecuted=true;";document.body.appendChild(inlineScript);
      await new Promise(resolve=>setTimeout(resolve,350));
      const blocked=violations.filter(v=>v.disposition!=="report");
      const scriptBlocked=blocked.some(v=>v.directive.startsWith("script-src"));
      const styleBlocked=blocked.some(v=>v.directive.startsWith("style-src"));
      add("インラインJavaScriptの実行ブロック",scriptBlocked&&!window.__cspInlineProbeExecuted?"pass":unsafe.test(script)?"fail":"info",scriptBlocked?"テスト用インラインスクリプトがCSPでブロックされました。":window.__cspInlineProbeExecuted?"インラインスクリプトが実行されました。":"ブラウザからブロックイベントを確認できませんでした。");
      add("未許可インラインCSSのブロック",styleBlocked?"pass":unsafe.test(style)?"fail":"info",styleBlocked?"テスト用style属性がCSPでブロックされました。":"CSSブロックイベントを確認できませんでした。");
      add("検証中のCSP違反",blocked.length===0?"pass":"info",blocked.length?"ブラウザが検出した違反: "+blocked.map(v=>v.directive).join(", "):"この検証中に強制モードの違反イベントはありませんでした。");
      probe.remove();inlineScript.remove();
      $("checkedAt").textContent="検証日時: "+new Date().toLocaleString("ja-JP");
    }catch(error){
      add("検証処理", "fail",error?.message||String(error));
    }finally{
      running=false;$("runAgain").disabled=false;
    }
  }
  $("runAgain").addEventListener("click",run);
  const auth=await requireRole("teacher");
  if(!auth)return;
  await run();
})();