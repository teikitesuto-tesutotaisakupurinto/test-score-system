"use strict";
(()=>{
 if(document.getElementById("appSidebarRoot"))return;

 // Ensure the shared sidebar stylesheet is present even on legacy pages with cached or missing common.css imports.
 if(!document.querySelector('link[data-app-sidebar-style]')){
  const style=document.createElement("link");style.rel="stylesheet";style.href="/css/sidebar.css?v=20261214-grouped-teacher-menu";style.dataset.appSidebarStyle="true";document.head.appendChild(style);
 }
 // Google Material Symbols Rounded
 if(!document.querySelector('link[data-material-symbols="sidebar"]')){
  const font=document.createElement("link");
  font.rel="stylesheet";
  font.href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,400,0,0&display=block";
  font.dataset.materialSymbols="sidebar";
  document.head.appendChild(font);
 }
 const icon=(name)=>'<span class="material-symbols-rounded app-sidebar-icon" aria-hidden="true">'+name+'</span>';
 const root=document.createElement("div");root.id="appSidebarRoot";root.classList.add("is-open");
 root.innerHTML=`
  <button class="app-menu-toggle" id="appMenuToggle" type="button" aria-label="メニューを閉じる" aria-expanded="true"><span></span><span></span><span></span></button>
  <div class="app-sidebar-backdrop" id="appSidebarBackdrop"></div>
  <aside class="app-sidebar-drawer" id="appSidebarDrawer" aria-hidden="false">
   <div class="app-sidebar-brand"><span class="app-sidebar-brand-name">テスト成績システム</span></div>
   <nav id="appSidebarLinks" aria-label="メインメニュー"></nav>
  </aside>`;
 document.body.appendChild(root);document.body.classList.add("has-app-sidebar");
 // Remove an accidental leading standalone ">" text node left by legacy page markup.
 for(const node of Array.from(document.body.childNodes)){
  if(node.nodeType===Node.TEXT_NODE&&!node.textContent.trim())continue;
  if(node.nodeType===Node.TEXT_NODE&&node.textContent.trim().startsWith(">")){
   node.textContent=node.textContent.replace(/^\s*>\s?/,"");
   if(!node.textContent.trim())node.remove();
  }
  break;
 }

 const toggle=root.querySelector("#appMenuToggle"),drawer=root.querySelector("#appSidebarDrawer"),backdrop=root.querySelector("#appSidebarBackdrop"),nav=root.querySelector("#appSidebarLinks");
 const desktop=()=>window.matchMedia("(min-width:701px)").matches;
 const setOpen=value=>{root.classList.toggle("is-open",value);document.body.classList.toggle("app-sidebar-collapsed",!value);toggle.setAttribute("aria-expanded",String(value));toggle.setAttribute("aria-label",value?"メニューを閉じる":"メニューを開く");drawer.setAttribute("aria-hidden",String(!value));};
 const close=()=>setOpen(false),open=()=>setOpen(true);
 toggle.addEventListener("click",()=>root.classList.contains("is-open")?close():open());backdrop.addEventListener("click",close);
 document.addEventListener("keydown",e=>{if(e.key==="Escape")close();});
 const current=location.pathname.replace(/\/$/,"")||"/";
 const isManagementConsole=current==="/admin"||current.startsWith("/admin/");
 const menus={
  teacher:[
   ["ホーム","/teacher","dashboard"],
   ["Google Drive接続","https://test-score-system-node.onrender.com/teacher/google-drive","cloud_upload"],
   {group:"テスト管理",icon:"assignment",items:[
    ["テスト登録","/teacher/tests/new"],
    ["テスト一覧","/teacher/tests","list_alt"]
   ]},
   {group:"採点業務",icon:"grading",items:[
    ["デジタル採点","/teacher/marking","grading"],
    ["答案を登録","/teacher/answers/upload","upload_file"],
    ["答案確認・検索","/teacher/answers/processing","fact_check"],
    ["採点進捗","/teacher/operations/progress","monitoring"],
   ]},
   {group:"成績・返却",icon:"school",items:[
    ["成績一覧","/teacher/results/summary","assessment"],
    ["成績公開","/teacher/tests/publish","publish"],
    ["答案返却","/teacher/results/return","assignment_return"],
    ["生徒別面談資料","/teacher/students/interview","description"]
   ]},
   {group:"分析・履歴",icon:"analytics",items:[
    ["問題別正答率","/teacher/analysis/question-accuracy",""],
    ["クラス成績分布","/teacher/analysis/class-distribution",""],
    ["成績推移","/teacher/analysis/trend/",""],
    ["比較分析","/teacher/analysis/compare/",""],
   ]}
  ],
  management:[
   {group:"生徒管理",icon:"groups",items:[["生徒アカウント管理","/admin/accounts","manage_accounts"],["生徒情報管理","/admin/students","person"],["生徒登録","/admin/students/new","person_add"],["生徒CSV一括登録","/admin/students/import","drive_folder_upload"],["生徒QR管理","/admin/students/qr","qr_code_2"]]},
   {group:"クラス管理",icon:"class",items:[["クラス一覧","/admin/classes","groups"],["クラス新規登録","/admin/classes/new","group_add"]]},
   {group:"データ管理",icon:"database",items:[["個別テストデータ管理","/admin/data-management/test","manage_search"],["全テストデータ管理","/admin/data-management/all","database"],["データ削除・初期化","/admin/data-management","delete_sweep"],["採点変更履歴","/admin/score-history","history"]]},
   {group:"システム設定",icon:"settings",items:[["Google Drive接続","/admin/google-drive","cloud_upload"]]}
  ],
  student:[
   ["ホーム","/student/","home"],
   ["成績閲覧","/student/tests","school"],
   ["パスワード設定","/student/settings","password"]
  ]
 };
 const render=role=>{
  role=role==="admin"?"teacher":role;
  if(role==="student"&&isManagementConsole){window.renderAccessDenied?.("403 · 管理コンソールへのアクセスは禁止されています","生徒アカウントでは管理機能を利用できません。");return;}
  if(role!=="teacher"&&role!=="student")return;
  const managementMode=role==="teacher"&&isManagementConsole;
  const items=menus[managementMode?"management":role]||[];
  const linkHtml=(label,url,symbol)=>{const target=url.split("#")[0].replace(/\/$/,"");const active=current===target||current.startsWith(target+"/");return '<a class="app-sidebar-link '+(active?"active":"")+'" href="'+url+'">'+icon(symbol)+'<span class="app-sidebar-link-label">'+label+'</span></a>';};
  const groupHtml=item=>{
   const active=item.items.some(([label,url])=>{const target=url.split("#")[0].replace(/\/$/,"");return current===target||current.startsWith(target+"/");});
   const links=item.items.map(([label,url,symbol])=>{
    const target=url.split("#")[0].replace(/\/$/,"");
    const linkActive=current===target||current.startsWith(target+"/");
    return '<a class="app-sidebar-sub-link '+(linkActive?"active":"")+'" href="'+url+'">'+(symbol?icon(symbol):'<span class="app-sidebar-sub-arrow" aria-hidden="true"></span>')+'<span>'+label+'</span></a>';
   }).join("");
   return '<section class="app-sidebar-group '+(active?"is-expanded":"")+'"><button class="app-sidebar-group-title" type="button" aria-expanded="'+String(active)+'" data-sidebar-group>'+icon(item.icon)+'<span>'+item.group+'</span><span class="app-sidebar-group-caret" aria-hidden="true"></span></button><div class="app-sidebar-group-items" '+(active?'':'hidden')+'>'+links+'</div></section>';
  };
  nav.innerHTML=items.map(item=>{
   if(item.group)return groupHtml(item);
   if(Array.isArray(item))return linkHtml(item[0],item[1],item[2]);
   return linkHtml(item.label,item.url,item.icon);
  }).join("");
  if(role==="teacher"&&!managementMode)nav.insertAdjacentHTML("beforeend",'<button class="app-sidebar-link app-sidebar-admin-entry" type="button" data-open-admin-console>'+icon("admin_panel_settings")+'<span class="app-sidebar-link-label">管理コンソール</span></button>');
  if(managementMode)nav.insertAdjacentHTML("beforeend",'<button class="app-sidebar-link app-sidebar-return" type="button" data-return-marking>'+icon("arrow_back")+'<span class="app-sidebar-link-label">採点画面へ戻る</span></button>');
  nav.insertAdjacentHTML("beforeend",'<button class="app-sidebar-link app-sidebar-logout" type="button" data-app-logout>'+icon("logout")+'<span class="app-sidebar-link-label">ログアウト</span></button>');
 };
 root.addEventListener("click",async event=>{
  const groupButton=event.target.closest("[data-sidebar-group]");
  if(groupButton){const group=groupButton.closest(".app-sidebar-group");const panel=group?.querySelector(".app-sidebar-group-items");const expanded=groupButton.getAttribute("aria-expanded")==="true";groupButton.setAttribute("aria-expanded",String(!expanded));group?.classList.toggle("is-expanded",!expanded);if(panel)panel.hidden=expanded;return;}
  const adminButton=event.target.closest("[data-open-admin-console]");
  if(adminButton){
   const ok=window.confirm("管理コンソールを別のタブで開きます。現在の採点画面はこのタブに残ります。よろしいですか？");
   if(ok)window.open("/admin","_blank");
   return;
  }
  const returnButton=event.target.closest("[data-return-marking]");
  if(returnButton){
   try{if(window.opener&&!window.opener.closed){window.opener.focus();window.close();return;}}catch(error){}
   window.open("/teacher","_blank");
   return;
  }
  const button=event.target.closest("[data-app-logout]");if(!button)return;
  button.disabled=true;button.querySelector(".app-sidebar-link-label").textContent="ログアウト中...";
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