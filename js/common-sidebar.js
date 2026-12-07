"use strict";
(()=>{
  if(document.getElementById("appSidebarRoot"))return;
  const root=document.createElement("div");root.id="appSidebarRoot";
  root.innerHTML=`
    <button class="app-menu-toggle" id="appMenuToggle" type="button" aria-label="メニューを閉じる" aria-expanded="true"><span></span><span></span><span></span></button>
    <div class="app-sidebar-backdrop" id="appSidebarBackdrop"></div>
    <aside class="app-sidebar-drawer" id="appSidebarDrawer" aria-hidden="false">
      <div class="app-sidebar-brand">テスト成績システム</div>
      <nav id="appSidebarLinks" aria-label="メインメニュー"></nav>
    </aside>`;
  document.body.appendChild(root);document.body.classList.add("has-app-sidebar");
  const toggle=root.querySelector("#appMenuToggle"),drawer=root.querySelector("#appSidebarDrawer"),backdrop=root.querySelector("#appSidebarBackdrop"),nav=root.querySelector("#appSidebarLinks");
  const desktop=()=>window.matchMedia("(min-width:701px)").matches;
  const setOpen=open=>{root.classList.toggle("is-open",open);document.body.classList.toggle("app-sidebar-collapsed",!open);toggle.setAttribute("aria-expanded",String(open));toggle.setAttribute("aria-label",open?"メニューを閉じる":"メニューを開く");drawer.setAttribute("aria-hidden",String(!open));};
  const close=()=>setOpen(false),open=()=>setOpen(true);
  toggle.addEventListener("click",()=>root.classList.contains("is-open")?close():open());
  backdrop.addEventListener("click",close);
  document.addEventListener("keydown",e=>{if(e.key==="Escape")close();});
  const current=location.pathname.replace(/\/$/,"")||"/";
  const menus={
    teacher:[
      ["ホーム","/teacher"],["生徒管理","/teacher/students"],["アカウント管理","/teacher/account-management"],
      ["クラス管理","/teacher/classes"],["テスト管理","/teacher/tests"],["答案登録・照合","/teacher/answers/upload"],
      ["答案処理・枠設定","/teacher/answers/processing"],["デジタル採点","/teacher/marking"],
      ["結果総括・返却","/teacher/results/summary"],["成績公開","/teacher/tests/publish"]
    ],
    student:[["ホーム","/student/"],["成績閲覧","/student/tests"],["パスワード設定","/student/settings"]],
    admin:[["システム管理","/admin"]]
  };
  const render=role=>{
    if(role==="admin"){nav.innerHTML='<p class="app-sidebar-note">管理者はシステム管理・メンテナンス専用です。</p><a class="app-sidebar-link '+(current==="/admin"?"active":"")+'" href="/admin">システム管理</a>';return;}
    const items=(menus[role]||[]).filter(([label])=>!(role==="teacher"&&current==="/teacher/tests/publish"&&label==="結果総括・返却"));
    nav.innerHTML=items.map(([label,url])=>'<a class="app-sidebar-link '+(current===url||current.startsWith(url+"/")?"active":"")+'" href="'+url+'">'+label+'</a>').join("")+'<button class="app-sidebar-link app-sidebar-logout" type="button" data-app-logout>ログアウト</button>';
  };
  root.addEventListener("click",async event=>{
    const button=event.target.closest("[data-app-logout]");if(!button)return;
    button.disabled=true;button.textContent="ログアウト中...";
    if(typeof window.logout==="function")await window.logout();else location.replace("/login");
  });
  const start=async()=>{
    try{if(typeof window.getProfile!=="function")return;const profile=window.__APP_AUTH_CONTEXT__?.profile||await window.getProfile();if(profile)render(profile.role);}
    catch(error){console.warn("共通サイドバーの権限取得に失敗しました。",error);}
  };
  setOpen(desktop());start();
  window.addEventListener("resize",()=>{if(desktop()&&!root.classList.contains("is-open")&&!document.body.classList.contains("app-sidebar-collapsed"))open();});
  window.addEventListener("popstate",close);
})();
