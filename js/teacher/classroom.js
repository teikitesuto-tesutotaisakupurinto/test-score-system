"use strict";
(()=> {
 const $=id=>document.getElementById(id);
 const endpoint=()=>window.SUPABASE_URL+"/functions/v1/classroom-integration";
 const call=async(action)=>{
  const {data,error}=await window.SB.functions.invoke("classroom-integration",{body:{action}});
  if(error)throw new Error(error.message||"連携処理に失敗しました。");
  if(data?.error)throw new Error(data.error);
  return data;
 };
 const message=(value,error=false)=>{$("connectionMessage").textContent=value||"";$("connectionMessage").classList.toggle("classroom-error",error);};
 const busy=(button,value)=>{button.disabled=value;};
 async function loadStatus(){
  const status=$("connectionStatus"),dot=status.querySelector(".classroom-dot"),label=status.querySelector("span:last-child");
  try{
   const data=await call("status");
   const connected=!!data.connected;
   dot.classList.toggle("connected",connected);
   label.textContent=connected?"Google Classroomに接続済み":"未接続";
   $("connectionEmail").textContent=connected?(data.connection.google_email||"Googleアカウント接続済み"):"";
   $("connectButton").hidden=connected;
   $("disconnectButton").hidden=!connected;
   $("refreshCoursesButton").hidden=!connected;
   if(connected)await loadCourses();
  }catch(error){label.textContent="接続状態を取得できません";message(error.message,true);}
 }
 async function loadCourses(){
  const button=$("refreshCoursesButton");busy(button,true);
  try{
   const data=await call("courses"),rows=$("courseRows");
   rows.replaceChildren();
   for(const course of data.courses||[]){
    const tr=document.createElement("tr");
    for(const value of [course.name||"（名称なし）",course.section||"—",course.enrollmentCode||"—",course.courseState||"—"]){
     const td=document.createElement("td");td.textContent=value;tr.appendChild(td);
    }
    rows.appendChild(tr);
   }
   $("coursesCard").hidden=false;
   if(!data.courses?.length)message("利用できるクラスがありません。");
   else message(data.courses.length+"件のクラスを取得しました。");
  }catch(error){message(error.message,true);}
  finally{busy(button,false);}
 }
 document.addEventListener("DOMContentLoaded",async()=>{
  try{
   const auth=await requireRole("teacher");if(!auth)return;
   $("teacherName").textContent=auth.profile?.name||"先生";
   if(new URLSearchParams(location.search).get("connected")==="1"){history.replaceState(null,"",location.pathname);message("Google Classroomに接続しました。");}
   await loadStatus();
  }catch(error){message(error.message,true);}
 });
 $("connectButton").addEventListener("click",async()=>{
  const button=$("connectButton");busy(button,true);message("Googleの認証画面を開いています...");
  try{const data=await call("connect");if(!data.url)throw new Error("認証URLを取得できませんでした。");location.href=data.url;}
  catch(error){message(error.message,true);busy(button,false);}
 });
 $("disconnectButton").addEventListener("click",async()=>{
  if(!confirm("Google Classroomとの接続を解除しますか？"))return;
  const button=$("disconnectButton");busy(button,true);
  try{await call("disconnect");$("coursesCard").hidden=true;message("接続を解除しました。");await loadStatus();}
  catch(error){message(error.message,true);}
  finally{busy(button,false);}
 });
 $("refreshCoursesButton").addEventListener("click",loadCourses);
 $("logoutButton")?.addEventListener("click",async()=>await logout());
})();
