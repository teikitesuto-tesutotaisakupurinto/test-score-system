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
 const setOpen=value=>{root.classList.toggle("is-open",value);document.body.classList.toggle("app-sidebar-collapsed",!value);toggle.setAttribute("aria-expanded",String(value));toggle.setAttribute("aria-label",value?"メニューを閉じる":"メニューを開く");drawer.setAttribute("aria-hidden",String(!value));};
 const close=()=>setOpen(false),open=()=>setOpen(true);
 toggle.addEventListener("click",()=>root.classList.contains("is-open")?close():open());backdrop.addEventListener("click",close);
 document.addEventListener("keydown",e=>{if(e.key==="Escape")close();});
 const current=location.pathname.replace(/\/$/,"")||"/";
 const isManagementConsole=current==="/admin"||current.startsWith("/admin/");
 const menus={
  teacher:[["採点ホーム","/teacher"],["答案登録・照合","/teacher/answers/upload"],["答案処理・枠設定","/teacher/answers/processing"],["デジタル採点","/teacher/marking"],["結果総括表","/teacher/results/summary"],["答案返却","/teacher/results/return"]],
  management:[
   ["生徒アカウント管理","/admin/accounts/index.html"],
   ["アカウント操作履歴","/admin/accounts/index.html#events"],
   ["生徒情報管理","/admin/students/index.html"],
   ["生徒登録","/admin/students/new.html"],
   ["生徒CSV一括登録","/admin/students/import.html"],
   ["クラス管理","/admin/classes/index.html"],
   ["クラス新規登録","/admin/classes/new.html"],
   ["データ管理・削除","/admin/data-management/index.html"],
   ["選択テストデータ削除","/admin/data-management/index.html#single"],
   ["全テストデータ削除","/admin/data-management/index.html#all"]
  ],
  student:[["ホーム","/student/"],["成績閲覧","/student/tests"],["パスワード設定","/student/settings"]]
 };
 const render=role=>{
  role=role==="admin"?"teacher":role;
  if(role==="student"&&isManagementConsole){window.renderAccessDenied?.("403 · 管理コンソールへのアクセスは禁止されています","生徒アカウントでは管理機能を利用できません。");return;}
  if(role!=="teacher"&&role!=="student")return;
  const managementMode=role==="teacher"&&isManagementConsole;
  const items=menus[managementMode?"management":role]||[];
  nav.innerHTML=items.map(([label,url])=>{const target=url.split("#")[0].replace(/\/$/,"");const active=current===target||current.startsWith(target+"/");return '<a class="app-sidebar-link '+(active?"active":"")+'" href="'+url+'">'+label+'</a>';}).join("");
  if(role==="teacher"&&!managementMode)nav.insertAdjacentHTML("beforeend",'<button class="app-sidebar-link app-sidebar-admin-entry" type="button" data-open-admin-console>管理コンソール</button>');
  if(managementMode)nav.insertAdjacentHTML("beforeend",'<a class="app-sidebar-link app-sidebar-return" href="/teacher">採点画面へ戻る</a>');
  nav.insertAdjacentHTML("beforeend",'<button class="app-sidebar-link app-sidebar-logout" type="button" data-app-logout>ログアウト</button>');
 };
 root.addEventListener("click",async event=>{
  const adminButton=event.target.closest("[data-open-admin-console]");
  if(adminButton){
   const ok=window.confirm("管理コンソールを別のタブで開きます。現在の採点画面はこのタブに残ります。よろしいですか？");
   if(ok)window.open("/admin","_blank","noopener,noreferrer");
   return;
  }
  const button=event.target.closest("[data-app-logout]");if(!button)return;
  button.disabled=true;button.textContent="ログアウト中...";
  if(typeof window.logout==="function")await window.logout();else location.replace("/login");
 });
 const start=async()=>{
  try{
   if(typeof window.getProfile!=="function")return;
   const profile=window.__APP_AUTH_CONTEXT__?.profile||await window.getProfile();
   if(profile)render(profile.role);
  }catch(error){console.warn("共通サイドバーの権限取得に失敗しました。",error);}
 };
 setOpen(desktop());start();
 window.addEventListener("resize",()=>{if(desktop()&&!root.classList.contains("is-open")&&!document.body.classList.contains("app-sidebar-collapsed"))open();});
 window.addEventListener("popstate",close);
})();
