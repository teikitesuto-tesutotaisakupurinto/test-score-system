"use strict";
document.addEventListener("DOMContentLoaded",async()=>{
  try{
    const auth=await requireStudent();if(!auth)return;
    const name=auth.student?.name||auth.profile?.name||"生徒";
    document.getElementById("studentName").textContent=name;
    const welcomeName=document.getElementById("welcomeName");if(welcomeName)welcomeName.textContent=name;
    document.getElementById("logoutButton")?.addEventListener("click",()=>logout());
  }catch(error){
    console.error("student home:",error);
    const message=document.getElementById("homeMessage");
    if(message){message.hidden=false;message.textContent=error.message||"生徒情報を読み込めませんでした。";}
  }
});