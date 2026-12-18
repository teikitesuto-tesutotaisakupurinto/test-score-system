"use strict";
const SHELL_CACHE="test-score-app-shell-v2";
const RUNTIME_CACHE="test-score-app-runtime-v2";
const SHELL=[
  "/teacher/marking/mark",
  "/teacher/marking/mark.html",
  "/student/tests/result",
  "/student/tests/result.html",
  "/css/student-result.css",
  "/js/student/result.js",
  "/js/auth.js",
  "/js/common-sidebar.js",
  "/vendor/supabase-js-2.120.0.js",
  "/css/common.css",
  "/js/config.js",
  "/js/auth.js",
  "/js/teacher/marking.js",
  "/js/common-sidebar.js"
];
self.addEventListener("install",event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(SHELL_CACHE);
    for(const path of SHELL){
      try{const response=await fetch(path,{cache:"reload"});if(response.ok)await cache.put(path,response.clone());}catch(_){}
    }
    const externalAssets=[
      "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js",
      "https://cdn.jsdelivr.net/gh/open-webui/open-webui@main/backend/open_webui/static/fonts/NotoSansJP-Regular.ttf",
      "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0"
    ];
    for(const asset of externalAssets){
      try{const response=await fetch(asset,{mode:"cors",cache:"reload",credentials:"omit"});if(response.ok)await cache.put(asset,response.clone());}catch(_){}
    }
    await self.skipWaiting();
  })());
});
self.addEventListener("activate",event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>key.startsWith("test-score-marking-")&&!([SHELL_CACHE,RUNTIME_CACHE].includes(key))).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch",event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=="GET")return;
  if(request.mode==="navigate"&&url.origin===self.location.origin){
    event.respondWith((async()=>{
      const cache=await caches.open(SHELL_CACHE);
      try{
        const response=await fetch(request);
        if(response.ok){
          const key=new URL(url.pathname,self.location.origin).href;
          await cache.put(key,response.clone());
        }
        return response;
      }catch(_){
        const key=new URL(url.pathname,self.location.origin).href;
        return (await cache.match(key,{ignoreSearch:true}))||(await cache.match("/teacher/marking/mark"))||Response.error();
      }
    })());
    return;
  }
  const sameOrigin=url.origin===self.location.origin;
  const externalAsset=["cdnjs.cloudflare.com","cdn.jsdelivr.net","raw.githubusercontent.com","huggingface.co"].includes(url.hostname);
  const supabaseSdk=url.hostname==="cdn.jsdelivr.net"&&url.pathname.includes("/npm/@supabase/supabase-js@");
  if(!sameOrigin&&!supabaseSdk&&!externalAsset)return;
  event.respondWith((async()=>{
    const cache=await caches.open(sameOrigin||externalAsset?SHELL_CACHE:RUNTIME_CACHE);
    const cached=await cache.match(request,{ignoreSearch:true});
    if(cached)return cached;
    try{
      const response=await fetch(request);
      if(response.ok)await cache.put(request,response.clone());
      return response;
    }catch(_){return Response.error();}
  })());
});
