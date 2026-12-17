"use strict";
const http=require("node:http");
const fs=require("node:fs");
const crypto=require("node:crypto");
const path=require("node:path");
const ROOT=__dirname;
const PORT=Number(process.env.PORT||3000);
const NODE_ORIGIN="https://test-score-system-node.onrender.com";
const APP_ORIGIN="https://test-score-system.onrender.com";
const SESSION_ALLOWED_ORIGINS=new Set([NODE_ORIGIN,APP_ORIGIN]);
const CONFIG=fs.readFileSync(path.join(ROOT,"js/config.js"),"utf8");
const SUPABASE_URL=(process.env.SUPABASE_URL||CONFIG.match(/const SUPABASE_URL\s*=\s*["']([^"']+)/)?.[1]||"").replace(/\/$/,"");
const SUPABASE_KEY=process.env.SUPABASE_PUBLISHABLE_KEY||CONFIG.match(/const SUPABASE_PUBLISHABLE_KEY\s*=\s*["']([^"']+)/)?.[1]||"";
if(!SUPABASE_URL||!SUPABASE_KEY)throw new Error("Supabase URL / Publishable Key is not configured.");
const GOOGLE_CLIENT_ID=process.env.GOOGLE_CLIENT_ID||"";
const GOOGLE_CLIENT_SECRET=process.env.GOOGLE_CLIENT_SECRET||"";
const GOOGLE_REDIRECT_URI=process.env.GOOGLE_REDIRECT_URI||"";
const GOOGLE_TOKEN_ENCRYPTION_KEY=process.env.GOOGLE_TOKEN_ENCRYPTION_KEY||"";
const SUPABASE_SERVICE_ROLE_KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||"";
const GOOGLE_OAUTH_STATES=new Map();
function encryptGoogleToken(value){
 const key=Buffer.from(GOOGLE_TOKEN_ENCRYPTION_KEY,"hex");
 if(key.length!==32)throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must be 64 hex characters");
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv("aes-256-gcm",key,iv);
 const encrypted=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
 return [iv.toString("hex"),cipher.getAuthTag().toString("hex"),encrypted.toString("hex")].join(".");
}
async function saveGoogleConnection(refreshToken,folderId){
 if(!SUPABASE_SERVICE_ROLE_KEY)throw new Error("SUPABASE_SERVICE_ROLE_KEY is missing");
 const encrypted=encryptGoogleToken(refreshToken);
 const response=await fetch(SUPABASE_URL+"/rest/v1/google_drive_connection?on_conflict=id",{
  method:"POST",headers:{"apikey":SUPABASE_SERVICE_ROLE_KEY,"Authorization":"Bearer "+SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"application/json","Prefer":"resolution=merge-duplicates,return=minimal"},
  body:JSON.stringify({id:true,refresh_token_encrypted:encrypted,drive_folder_id:folderId,updated_at:new Date().toISOString()})
 });
 if(!response.ok)throw new Error("Google Drive token storage failed ("+response.status+")");
}

const PUBLIC_PATHS=new Set(["/","/login","/login.html","/admin/login","/admin/login/","/admin/login.html","/403","/403.html","/health","/auth/session"]);
const PUBLIC_ASSETS=new Set(["/404-logo.svg","/css/common.css","/css/login.css","/js/config.js","/js/auth.js","/js/login.js","/js/admin-login.js"]);
const ADMIN_DENY_PREFIXES=["/admin/answers","/admin/marking","/admin/results"];
const LEGACY_ADMIN_TEST_REDIRECTS={"/admin/tests":"/teacher/tests","/admin/tests/":"/teacher/tests","/admin/tests/new":"/teacher/tests/new","/admin/tests/edit":"/teacher/tests/edit","/admin/tests/layout":"/teacher/tests/layout","/admin/tests/pages":"/teacher/tests/pages","/admin/tests/points":"/teacher/tests/points","/admin/tests/model-answer":"/teacher/tests/model-answer","/admin/tests/preview":"/teacher/tests/preview","/admin/tests/publish":"/teacher/tests/publish"};
const ALIASES={
 "/admin":"/admin/index.html","/admin/":"/admin/index.html","/admin/accounts":"/admin/accounts/index.html","/admin/students":"/admin/students/index.html","/admin/classes":"/admin/classes/index.html","/admin/data-management":"/admin/data-management/index.html",
 "/admin/login":"/admin/login.html","/admin/login/":"/admin/login.html","/403":"/403.html",
 "/admin/students/new":"/admin/students/new.html","/admin/students/edit":"/teacher/students/edit.html","/admin/students/import":"/admin/students/import.html","/admin/students/qr":"/teacher/students/qr.html",
 "/admin/classes/new":"/admin/classes/new.html","/admin/classes/students":"/teacher/classes/students.html",
 "/teacher":"/teacher/index.html","/teacher/":"/teacher/index.html","/teacher/students":"/teacher/students/index.html","/teacher/classes":"/teacher/classes/index.html","/teacher/tests":"/teacher/tests/index.html","/teacher/marking":"/teacher/marking/index.html",
 "/student":"/student/index.html","/student/":"/student/index.html","/student/tests":"/student/tests/index.html","/student/settings":"/student/settings.html","/student/tests/answer":"/student/tests/answer.html","/student/tests/result":"/student/tests/result.html",
 "/teacher/dashboard":"/teacher/index.html","/teacher/account-management":"/teacher/account-management.html","/teacher/reset-data":"/teacher/reset-data.html"
};
const MIME={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp",".ico":"image/x-icon",".pdf":"application/pdf",".woff":"font/woff",".woff2":"font/woff2"};
function parseCookies(header=""){return Object.fromEntries(header.split(";").map(x=>x.trim()).filter(Boolean).map(x=>{const i=x.indexOf("=");return [x.slice(0,i),decodeURIComponent(x.slice(i+1))]}));}
function cookieHeaders(access,refresh,expires=3600,secure=true){const suffix="; Path=/; HttpOnly; SameSite=Lax"+(secure?"; Secure":"");return ["app_access="+encodeURIComponent(access)+"; Max-Age="+Math.max(60,Math.min(Number(expires)||3600,3600))+suffix,"app_refresh="+encodeURIComponent(refresh)+"; Max-Age=5184000"+suffix];}
function clearCookies(secure=true){const suffix="; Max-Age=0; Path=/; HttpOnly; SameSite=Lax"+(secure?"; Secure":"");return ["app_access=;"+suffix,"app_refresh=;"+suffix];}
function secureRequest(req){return req.headers["x-forwarded-proto"]==="https"||process.env.NODE_ENV==="production";}
async function supa(pathname,token,method="GET",body){const response=await fetch(SUPABASE_URL+pathname,{method,headers:{"apikey":SUPABASE_KEY,"Authorization":"Bearer "+token,"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});const data=await response.json().catch(()=>null);return {response,data};}
async function readBody(req){let raw="";for await(const chunk of req){raw+=chunk;if(raw.length>16384)throw new Error("Request body too large");}return raw?JSON.parse(raw):{};}
function send(res,status,body,headers={}){res.writeHead(status,{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"strict-origin-when-cross-origin","X-Frame-Options":"DENY",...headers});res.end(body);}
const ASSET_CACHE = new Map();
const SESSION_CACHE = new Map();
const SESSION_CACHE_TTL_MS = 5000;
function readCachedAsset(file) {
 const stat=fs.statSync(file);
 const cached=ASSET_CACHE.get(file);
 if(cached&&cached.mtimeMs===stat.mtimeMs&&cached.size===stat.size)return cached.body;
 const body=fs.readFileSync(file);
 ASSET_CACHE.set(file,{mtimeMs:stat.mtimeMs,size:stat.size,body});
 return body;
}
function serveCachedAsset(res,pathname) {
 const file=resolveFile(pathname);
 if(!file)return notFound(res);
 const ext=path.extname(file).toLowerCase();
 return send(res,200,readCachedAsset(file),{
  "Content-Type":MIME[ext]||"application/octet-stream",
  "Cache-Control":"public, max-age=3600, stale-while-revalidate=86400"
 });
}
function forbidden(res,reason="このページを利用するには、ログインと適切な権限が必要です。"){const file=path.join(ROOT,"403.html");let html=fs.existsSync(file)?fs.readFileSync(file,"utf8"):"<!doctype html><html lang=ja><meta charset=utf-8><title>403 Forbidden</title><h1>403 アクセスが拒否されました</h1><p>ログインまたは権限を確認してください。</p><a href=/login>ログイン</a>";html=html.replace(/<body([^>]*)>/i,'<body$1><script>document.addEventListener("DOMContentLoaded",()=>{const p=document.querySelector("[data-server-forbidden-message]");if(p)p.textContent='+JSON.stringify(reason)+';});</script>');send(res,403,html,{"Content-Type":"text/html; charset=utf-8"});}
function notFound(res){const file=path.join(ROOT,"404.html");const html=fs.existsSync(file)?fs.readFileSync(file,"utf8"):"<!doctype html><html lang=ja><meta charset=utf-8><title>404</title><h1>ページが見つかりません。</h1><p>URLを確認してください。</p>";return send(res,404,html,{"Content-Type":"text/html; charset=utf-8"});}
async function validateSession(req,res){const cookies=parseCookies(req.headers.cookie);let access=cookies.app_access,refresh=cookies.app_refresh;if(!access&&!refresh)return null;if(access){const cached=SESSION_CACHE.get(access);if(cached&&cached.expiresAt>Date.now())return cached.session;if(cached)SESSION_CACHE.delete(access);}let userResult=access?await supa("/auth/v1/user",access):null;
 if((!userResult||!userResult.response.ok)&&refresh){const r=await fetch(SUPABASE_URL+"/auth/v1/token?grant_type=refresh_token",{method:"POST",headers:{"apikey":SUPABASE_KEY,"Content-Type":"application/json"},body:JSON.stringify({refresh_token:refresh})});const next=await r.json().catch(()=>null);if(r.ok&&next?.access_token&&next?.refresh_token){access=next.access_token;refresh=next.refresh_token;userResult=await supa("/auth/v1/user",access);res.setHeader("Set-Cookie",cookieHeaders(access,refresh,next.expires_in,secureRequest(req)));}else return null;}
 if(!userResult?.response.ok||!userResult.data?.id)return null;
 const profile=await supa("/rest/v1/profiles?select=id,role&id=eq."+encodeURIComponent(userResult.data.id),access);if(!profile.response.ok||!Array.isArray(profile.data)||!profile.data[0])return null;
 const role=profile.data[0].role==="admin"?"teacher":profile.data[0].role;
 if(role==="student"){const student=await supa("/rest/v1/students?select=id&auth_user_id=eq."+encodeURIComponent(userResult.data.id)+"&active=eq.true",access);if(!student.response.ok||!Array.isArray(student.data)||!student.data.length)return null;}
 const session={user:userResult.data,role,access};
 if(access){SESSION_CACHE.set(access,{session,expiresAt:Date.now()+SESSION_CACHE_TTL_MS});if(SESSION_CACHE.size>500){const now=Date.now();for(const [token,item] of SESSION_CACHE)if(item.expiresAt<=now)SESSION_CACHE.delete(token);if(SESSION_CACHE.size>500)SESSION_CACHE.delete(SESSION_CACHE.keys().next().value);}}
 return session;
}
function roleAllowed(urlPath,role){if(role==="student"&&(urlPath==="/student/tests/answer"||urlPath==="/student/tests/answer/"||urlPath==="/student/tests/answer.html"))return false;if(urlPath==="/security-probe"||urlPath.startsWith("/security-probe/"))return role==="teacher"||role==="student";if(urlPath.startsWith("/js/teacher/")||urlPath.startsWith("/js/admin-")||urlPath.startsWith("/admin")||urlPath.startsWith("/teacher"))return role==="teacher";if(urlPath.startsWith("/js/student/")||urlPath.startsWith("/student"))return role==="student";if(urlPath.startsWith("/css/teacher/")||urlPath.startsWith("/css/admin-"))return role==="teacher";if(urlPath.startsWith("/css/student/"))return role==="student";return role==="teacher"||role==="student";}
function resolveFile(urlPath){if(Object.hasOwn(ALIASES,urlPath))return path.join(ROOT,ALIASES[urlPath]);let clean=decodeURIComponent(urlPath.split("?")[0]);if(clean==="/")return path.join(ROOT,"index.html");let target=path.resolve(ROOT,"."+clean);if(!target.startsWith(ROOT+path.sep)&&target!==ROOT)return null;if(fs.existsSync(target)&&fs.statSync(target).isFile())return target;if(!path.extname(target)){for(const candidate of [target+".html",path.join(target,"index.html")])if(fs.existsSync(candidate)&&fs.statSync(candidate).isFile())return candidate;}return null;}
const server=http.createServer(async(req,res)=>{try{
 const parsed=new URL(req.url,"http://localhost"),pathname=decodeURIComponent(parsed.pathname);
 if((req.method==="GET"||req.method==="HEAD")&&pathname==="/health"){return send(res,200,JSON.stringify({ok:true,service:"test-score-system-node"}),{"Content-Type":"application/json; charset=utf-8","Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, HEAD, OPTIONS","Access-Control-Allow-Headers":"content-type","Access-Control-Max-Age":"600"});}
 if(pathname==="/health"&&req.method==="OPTIONS"){return send(res,204,"",{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, HEAD, OPTIONS","Access-Control-Allow-Headers":"content-type","Access-Control-Max-Age":"600"});}
 if(pathname==="/drive/status"&&(req.method==="GET"||req.method==="OPTIONS")){
  const origin=req.headers.origin||"";
  console.info("[drive-status] request",JSON.stringify({method:req.method,origin,host:req.headers.host,hasAuthorization:Boolean(req.headers.authorization)}));
  // This endpoint uses an explicit Bearer token and credentials: omit.
  // CORS is not an authorization boundary; the token and teacher-role checks below are.
  const cors={"Access-Control-Allow-Origin":"*","Vary":"Origin"};
  if(req.method==="OPTIONS"){console.info("[drive-status] preflight accepted",origin);return send(res,204,"",{...cors,"Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Max-Age":"600"});}
  try{
  const bearer=(req.headers.authorization||"").match(/^Bearer\s+(.+)$/i)?.[1];
  if(!bearer)return send(res,401,JSON.stringify({error:"authentication_required"}),{"Content-Type":"application/json",...cors});
  const userResult=await supa("/auth/v1/user",bearer);
  if(!userResult.response.ok||!userResult.data?.id)return send(res,401,JSON.stringify({error:"invalid_session"}),{"Content-Type":"application/json",...cors});
  const profile=await supa("/rest/v1/profiles?select=id,role&id=eq."+encodeURIComponent(userResult.data.id),bearer);
  if(!profile.response.ok||!Array.isArray(profile.data)||!profile.data[0])return send(res,403,JSON.stringify({error:"profile_required"}),{"Content-Type":"application/json",...cors});
  const role=profile.data[0].role==="admin"?"teacher":profile.data[0].role;
  if(role!=="teacher")return send(res,403,JSON.stringify({error:"forbidden"}),{"Content-Type":"application/json",...cors});
  if(!SUPABASE_SERVICE_ROLE_KEY)return send(res,503,JSON.stringify({error:"status_unavailable"}),{"Content-Type":"application/json",...cors});
  const response=await fetch(SUPABASE_URL+"/rest/v1/google_drive_connection?select=drive_folder_id,connected_at&id=eq.true&limit=1",{headers:{"apikey":SUPABASE_SERVICE_ROLE_KEY,"Authorization":"Bearer "+SUPABASE_SERVICE_ROLE_KEY}});
  if(!response.ok)return send(res,503,JSON.stringify({error:"status_unavailable"}),{"Content-Type":"application/json",...cors});
  const rows=await response.json().catch(()=>[]);
  return send(res,200,JSON.stringify({connected:Array.isArray(rows)&&rows.length>0,folderId:rows?.[0]?.drive_folder_id||null,connectedAt:rows?.[0]?.connected_at||null}),{"Content-Type":"application/json",...cors});
  }catch(error){console.error("[drive-status] upstream failure",error?.name||"Error",error?.message||"");return send(res,503,JSON.stringify({error:"status_unavailable"}),{"Content-Type":"application/json",...cors});}
 }


 if(pathname==="/drive/sync"&&(req.method==="POST"||req.method==="OPTIONS")){
  const cors={"Access-Control-Allow-Origin":req.headers.origin===APP_ORIGIN?APP_ORIGIN:NODE_ORIGIN,"Vary":"Origin"};
  if(req.method==="OPTIONS")return send(res,204,"",{...cors,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Max-Age":"600"});
  try{
   const bearer=(req.headers.authorization||"").match(/^Bearer\\s+(.+)$/i)?.[1];
   if(!bearer)return send(res,401,JSON.stringify({error:"authentication_required"}),{"Content-Type":"application/json",...cors});
   const user=await supa("/auth/v1/user",bearer);
   if(!user.response.ok||!user.data?.id)return send(res,401,JSON.stringify({error:"invalid_session"}),{"Content-Type":"application/json",...cors});
   const profile=await supa("/rest/v1/profiles?select=role&id=eq."+encodeURIComponent(user.data.id),bearer);
   const role=profile.data?.[0]?.role==="admin"?"teacher":profile.data?.[0]?.role;
   if(role!=="teacher")return send(res,403,JSON.stringify({error:"forbidden"}),{"Content-Type":"application/json",...cors});
   const body=await readBody(req),bucket=String(body.bucket||""),storagePath=String(body.path||"");
   if(!["test-files","student-answers"].includes(bucket)||!storagePath||storagePath.startsWith("/")||storagePath.split("/").includes(".."))return send(res,400,JSON.stringify({error:"invalid_file_reference"}),{"Content-Type":"application/json",...cors});
   if(!SUPABASE_SERVICE_ROLE_KEY)return send(res,503,JSON.stringify({error:"storage_unavailable"}),{"Content-Type":"application/json",...cors});
   const q=await fetch(SUPABASE_URL+"/rest/v1/google_drive_connection?select=refresh_token_encrypted,drive_folder_id&id=eq.true&limit=1",{headers:{"apikey":SUPABASE_SERVICE_ROLE_KEY,"Authorization":"Bearer "+SUPABASE_SERVICE_ROLE_KEY}});
   const rows=await q.json().catch(()=>[]),conn=rows?.[0];
   if(!q.ok||!conn?.refresh_token_encrypted||!conn?.drive_folder_id)return send(res,409,JSON.stringify({error:"google_drive_not_connected"}),{"Content-Type":"application/json",...cors});
   const [iv,tag,ciphertext]=conn.refresh_token_encrypted.split(".");
   const decipher=crypto.createDecipheriv("aes-256-gcm",Buffer.from(GOOGLE_TOKEN_ENCRYPTION_KEY,"hex"),Buffer.from(iv,"hex"));
   decipher.setAuthTag(Buffer.from(tag,"hex"));
   const refresh=Buffer.concat([decipher.update(Buffer.from(ciphertext,"hex")),decipher.final()]).toString("utf8");
   const tr=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:GOOGLE_CLIENT_ID,client_secret:GOOGLE_CLIENT_SECRET,refresh_token:refresh,grant_type:"refresh_token"})});
   const tk=await tr.json().catch(()=>null);
   if(!tr.ok||!tk?.access_token)return send(res,502,JSON.stringify({error:"google_token_refresh_failed"}),{"Content-Type":"application/json",...cors});
   const src=await fetch(SUPABASE_URL+"/storage/v1/object/"+encodeURIComponent(bucket)+"/"+storagePath.split("/").map(encodeURIComponent).join("/"),{headers:{"apikey":SUPABASE_SERVICE_ROLE_KEY,"Authorization":"Bearer "+SUPABASE_SERVICE_ROLE_KEY}});
   if(!src.ok)return send(res,502,JSON.stringify({error:"source_file_unavailable"}),{"Content-Type":"application/json",...cors});
   const bytes=Buffer.from(await src.arrayBuffer());
   if(bytes.length>25*1024*1024)return send(res,413,JSON.stringify({error:"file_too_large_for_drive_sync"}),{"Content-Type":"application/json",...cors});
   const mime=src.headers.get("content-type")||"application/octet-stream",name=storagePath.split("/").pop()||"file";
   const old=await fetch(SUPABASE_URL+"/rest/v1/google_drive_files?select=drive_file_id&storage_bucket=eq."+encodeURIComponent(bucket)+"&storage_path=eq."+encodeURIComponent(storagePath)+"&limit=1",{headers:{"apikey":SUPABASE_SERVICE_ROLE_KEY,"Authorization":"Bearer "+SUPABASE_SERVICE_ROLE_KEY}});
   const oldRows=await old.json().catch(()=>[]),oldId=oldRows?.[0]?.drive_file_id;
   const boundary="----DriveSync"+crypto.randomBytes(12).toString("hex");
   const meta={name,...(oldId?{}:{parents:[conn.drive_folder_id]})};
   const pre=Buffer.from("--"+boundary+"\\r\\nContent-Type: application/json; charset=UTF-8\\r\\n\\r\\n"+JSON.stringify(meta)+"\\r\\n--"+boundary+"\\r\\nContent-Type: "+mime+"\\r\\n\\r\\n");
   const post=Buffer.from("\\r\\n--"+boundary+"--");
   const url=oldId?"https://www.googleapis.com/upload/drive/v3/files/"+encodeURIComponent(oldId)+"?uploadType=multipart&fields=id,name":"https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name";
   const up=await fetch(url,{method:oldId?"PATCH":"POST",headers:{"Authorization":"Bearer "+tk.access_token,"Content-Type":"multipart/related; boundary="+boundary},body:Buffer.concat([pre,bytes,post])});
   const df=await up.json().catch(()=>null);
   if(!up.ok||!df?.id)return send(res,502,JSON.stringify({error:"google_drive_upload_failed",status:up.status}),{"Content-Type":"application/json",...cors});
   const ix=await fetch(SUPABASE_URL+"/rest/v1/google_drive_files?on_conflict=storage_bucket,storage_path",{method:"POST",headers:{"apikey":SUPABASE_SERVICE_ROLE_KEY,"Authorization":"Bearer "+SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"application/json","Prefer":"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({storage_bucket:bucket,storage_path:storagePath,drive_file_id:df.id,file_name:name,mime_type:mime,file_size:bytes.length,updated_at:new Date().toISOString()})});
   if(!ix.ok)return send(res,502,JSON.stringify({error:"drive_index_save_failed"}),{"Content-Type":"application/json",...cors});
   return send(res,200,JSON.stringify({ok:true,driveFileId:df.id,size:bytes.length}),{"Content-Type":"application/json",...cors});
  }catch(error){console.error("[drive-sync]",error?.message||error);return send(res,500,JSON.stringify({error:"drive_sync_failed"}),{"Content-Type":"application/json",...cors});}
 }
 if(pathname==="/auth/google/start"&&(req.method==="POST"||req.method==="OPTIONS")){
  const origin=req.headers.origin||"";
  console.info("[google-oauth-start] request",JSON.stringify({method:req.method,origin,host:req.headers.host,hasAuthorization:Boolean(req.headers.authorization)}));
  if(!SESSION_ALLOWED_ORIGINS.has(origin)||req.headers.host!==new URL(NODE_ORIGIN).host){console.warn("[google-oauth-start] rejected origin/host",JSON.stringify({origin,host:req.headers.host}));return send(res,403,JSON.stringify({error:"origin_forbidden"}),{"Content-Type":"application/json"});}
  const cors={"Access-Control-Allow-Origin":origin,"Vary":"Origin"};
  if(req.method==="OPTIONS"){console.info("[google-oauth-start] preflight accepted",origin);return send(res,204,"",{...cors,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Max-Age":"600"});}
  try{
  const bearer=(req.headers.authorization||"").match(/^Bearer\s+(.+)$/i)?.[1];
  if(!bearer)return send(res,401,JSON.stringify({error:"authentication_required"}),{"Content-Type":"application/json",...cors});
  const userResult=await supa("/auth/v1/user",bearer);
  if(!userResult.response.ok||!userResult.data?.id)return send(res,401,JSON.stringify({error:"invalid_session"}),{"Content-Type":"application/json",...cors});
  const profile=await supa("/rest/v1/profiles?select=id,role&id=eq."+encodeURIComponent(userResult.data.id),bearer);
  if(!profile.response.ok||!Array.isArray(profile.data)||!profile.data[0])return send(res,403,JSON.stringify({error:"profile_required"}),{"Content-Type":"application/json",...cors});
  const role=profile.data[0].role==="admin"?"teacher":profile.data[0].role;
  if(role!=="teacher")return send(res,403,JSON.stringify({error:"forbidden"}),{"Content-Type":"application/json",...cors});
  if(!GOOGLE_CLIENT_ID||!GOOGLE_CLIENT_SECRET||!GOOGLE_REDIRECT_URI||!GOOGLE_TOKEN_ENCRYPTION_KEY||!SUPABASE_SERVICE_ROLE_KEY)return send(res,503,JSON.stringify({error:"google_drive_not_configured"}),{"Content-Type":"application/json",...cors});
  const state=crypto.randomBytes(32).toString("hex");
  GOOGLE_OAUTH_STATES.set(state,{createdAt:Date.now(),userId:userResult.data.id});
  for(const [key,item] of GOOGLE_OAUTH_STATES)if(Date.now()-item.createdAt>10*60*1000)GOOGLE_OAUTH_STATES.delete(key);
  const u=new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id",GOOGLE_CLIENT_ID);u.searchParams.set("redirect_uri",GOOGLE_REDIRECT_URI);
  u.searchParams.set("response_type","code");u.searchParams.set("scope","https://www.googleapis.com/auth/drive.file");
  u.searchParams.set("access_type","offline");u.searchParams.set("prompt","consent");u.searchParams.set("state",state);
  return send(res,200,JSON.stringify({authorizationUrl:u.toString()}),{"Content-Type":"application/json",...cors});
  }catch(error){console.error("[google-oauth-start] upstream failure",error?.name||"Error",error?.message||"");return send(res,503,JSON.stringify({error:"oauth_start_unavailable"}),{"Content-Type":"application/json",...cors});}
 }
 if(req.method==="GET"&&pathname==="/auth/google/callback"){
  const state=parsed.searchParams.get("state"),pending=state&&GOOGLE_OAUTH_STATES.get(state);
  GOOGLE_OAUTH_STATES.delete(state);
  if(!pending||Date.now()-pending.createdAt>10*60*1000)return send(res,400,"Google認証を確認できませんでした。最初からやり直してください。",{"Content-Type":"text/plain; charset=utf-8"});
  if(parsed.searchParams.get("error"))return send(res,400,"Google Driveへの接続がキャンセルされました。",{"Content-Type":"text/plain; charset=utf-8"});
  const code=parsed.searchParams.get("code");if(!code)return send(res,400,"Google authorization code is missing.");
  const tokenResponse=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:GOOGLE_CLIENT_ID,client_secret:GOOGLE_CLIENT_SECRET,redirect_uri:GOOGLE_REDIRECT_URI,grant_type:"authorization_code"})});
  const tokens=await tokenResponse.json().catch(()=>null);
  if(!tokenResponse.ok||!tokens?.access_token)return send(res,502,"Google認証トークンを取得できませんでした。",{"Content-Type":"text/plain; charset=utf-8"});
  if(!tokens.refresh_token)return send(res,502,"更新トークンが返されませんでした。Google側の同意設定を確認してください。",{"Content-Type":"text/plain; charset=utf-8"});
  const folderResponse=await fetch("https://www.googleapis.com/drive/v3/files?fields=id,name",{method:"POST",headers:{"Authorization":"Bearer "+tokens.access_token,"Content-Type":"application/json"},body:JSON.stringify({name:"答案採点システム",mimeType:"application/vnd.google-apps.folder"})});
  const folder=await folderResponse.json().catch(()=>null);
  if(!folderResponse.ok||!folder?.id)return send(res,502,"Google Drive専用フォルダを作成できませんでした。",{"Content-Type":"text/plain; charset=utf-8"});
  await saveGoogleConnection(tokens.refresh_token,folder.id);
  res.writeHead(302,{"Location":APP_ORIGIN+"/teacher/?google_drive=connected","Cache-Control":"no-store"});return res.end();
 }

 if(pathname==="/auth/session"&&(req.method==="DELETE"||req.method==="POST")){
  const origin=req.headers.origin||"";
  if(!SESSION_ALLOWED_ORIGINS.has(origin)||req.headers.host!==new URL(NODE_ORIGIN).host)return send(res,403,JSON.stringify({error:"origin_forbidden"}),{"Content-Type":"application/json"});
  const corsOrigin=origin===APP_ORIGIN?APP_ORIGIN:NODE_ORIGIN;
  const cors={"Access-Control-Allow-Origin":corsOrigin,"Access-Control-Allow-Credentials":"true","Vary":"Origin"};
  if(req.method==="DELETE"){const cookies=parseCookies(req.headers.cookie);if(cookies.app_access)SESSION_CACHE.delete(cookies.app_access);return send(res,204,"",{"Set-Cookie":clearCookies(secureRequest(req)),...cors});}
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(res,415,JSON.stringify({error:"json_required"}),{"Content-Type":"application/json",...cors});
  const body=await readBody(req);if(typeof body.access_token!=="string"||typeof body.refresh_token!=="string")return send(res,400,JSON.stringify({error:"invalid_session"}),{"Content-Type":"application/json",...cors});
  const verified=await supa("/auth/v1/user",body.access_token);if(!verified.response.ok||!verified.data?.id)return send(res,401,JSON.stringify({error:"invalid_session"}),{"Content-Type":"application/json",...cors});
  const p=await supa("/rest/v1/profiles?select=id,role&id=eq."+encodeURIComponent(verified.data.id),body.access_token);if(!p.response.ok||!Array.isArray(p.data)||!p.data[0])return send(res,403,JSON.stringify({error:"profile_required"}),{"Content-Type":"application/json",...cors});
  const cookies=cookieHeaders(body.access_token,body.refresh_token,body.expires_in,secureRequest(req));return send(res,204,"",{"Set-Cookie":cookies,...cors});
 }
 if(pathname==="/auth/session"&&req.method==="OPTIONS"){
  const origin=req.headers.origin||"";
  if(!SESSION_ALLOWED_ORIGINS.has(origin)||req.headers.host!==new URL(NODE_ORIGIN).host)return send(res,403,"",{});
  const corsOrigin=origin===APP_ORIGIN?APP_ORIGIN:NODE_ORIGIN;
  return send(res,204,"",{"Access-Control-Allow-Origin":corsOrigin,"Access-Control-Allow-Credentials":"true","Access-Control-Allow-Methods":"POST, DELETE, OPTIONS","Access-Control-Allow-Headers":"content-type","Access-Control-Max-Age":"600","Vary":"Origin"});
 }
 if(pathname==="/server.js"||pathname==="/package.json"||pathname.startsWith("/supabase/")||pathname.startsWith("/.git/"))return notFound(res);
  if(Object.hasOwn(LEGACY_ADMIN_TEST_REDIRECTS,pathname)){res.writeHead(302,{Location:LEGACY_ADMIN_TEST_REDIRECTS[pathname]+parsed.search, "Cache-Control":"no-store"});return res.end();}
 if(PUBLIC_ASSETS.has(pathname))return serveCachedAsset(res,pathname);
 if(PUBLIC_PATHS.has(pathname)){
  const file=resolveFile(pathname);if(!file)return notFound(res);
  return send(res,200,fs.readFileSync(file),{"Content-Type":MIME[path.extname(file).toLowerCase()]||"application/octet-stream"});
 }
 if(/\.(?:css|js|mjs|woff2?)$/i.test(pathname)){
  // CSS/JavaScript/font files contain no student records or credentials.
  // Keep page and database authorization separate; cache public static assets.
  return serveCachedAsset(res,pathname);
 }
 if(/\.(?:svg|png|jpe?g|webp|ico|pdf)$/i.test(pathname)){
  const file=resolveFile(pathname);if(!file)return notFound(res);
  const assetSession=await validateSession(req,res);if(!assetSession||!roleAllowed(pathname,assetSession.role))return forbidden(res,"この機能ファイルを取得する権限がありません。ログイン状態と利用権限を確認してください。");
  return send(res,200,readCachedAsset(file),{"Content-Type":MIME[path.extname(file).toLowerCase()]||"application/octet-stream","Cache-Control":"private, max-age=300"});
 }
 if(ADMIN_DENY_PREFIXES.some(prefix=>pathname===prefix||pathname.startsWith(prefix+"/")))return forbidden(res,"この管理コンソールには採点・答案処理機能を設置していません。");
 if(!resolveFile(pathname)&&!(/\.(?:css|js|mjs|woff2?|svg|png|jpe?g|webp|ico|pdf)$/i.test(pathname)))return notFound(res);
 const session=await validateSession(req,res);if(!session)return forbidden(res,"ログイン状態を確認できません。通常ログインまたは管理コンソールログインから再度ログインしてください。");
 if(!roleAllowed(pathname,session.role))return forbidden(res,"このアカウントには、この画面を利用する権限がありません。");
 if(pathname==="/teacher/dashboard"){res.writeHead(302,{Location:"/teacher/"});return res.end();}
 const file=resolveFile(pathname);if(!file)return send(res,404,"Not Found",{"Content-Type":"text/plain; charset=utf-8"});
 const stat=fs.statSync(file);if(!stat.isFile())return send(res,404,"Not Found");
 return send(res,200,fs.readFileSync(file),{"Content-Type":MIME[path.extname(file).toLowerCase()]||"application/octet-stream"});
 }catch(error){console.error("HTTP request failed:",error);return send(res,500,"Internal Server Error",{"Content-Type":"text/plain; charset=utf-8"});}});
server.listen(PORT,"0.0.0.0",()=>console.log("test-score-system server listening on "+PORT));
