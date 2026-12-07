"use strict";
document.addEventListener("DOMContentLoaded",async()=>{
  try{
    const auth=await requireStudent();if(!auth)return;
    const name=auth.student?.name||auth.profile?.name||"生徒";
    document.getElementById("studentName").textContent=name;
    document.getElementById("welcomeName").textContent=name;
    document.getElementById("logoutButton")?.addEventListener("click",()=>logout());
    const panel=document.getElementById("settingsPanel");
    document.getElementById("openSettings")?.addEventListener("click",()=>{panel.hidden=false;panel.scrollIntoView({behavior:"smooth",block:"start"});});
    document.getElementById("closeSettings")?.addEventListener("click",()=>{panel.hidden=true;});
    document.getElementById("passwordForm")?.addEventListener("submit",async event=>{
      event.preventDefault();
      const password=document.getElementById("newPassword").value;
      const confirm=document.getElementById("confirmPassword").value;
      const message=document.getElementById("passwordMessage");
      const button=document.getElementById("savePassword");
      if(password.length<8){message.textContent="パスワードは8文字以上で入力してください。";message.className="";return;}
      if(password!==confirm){message.textContent="確認用パスワードが一致しません。";message.className="";return;}
      button.disabled=true;button.textContent="変更中...";message.textContent="";
      try{
        const {error}=await supabaseClient.auth.updateUser({password});
        if(error)throw error;
        message.textContent="パスワードを変更しました。次回ログインから新しいパスワードを使用してください。";
        message.className="success";
        document.getElementById("passwordForm").reset();
      }catch(error){message.textContent=error.message||"パスワードを変更できませんでした。";message.className="";}
      finally{button.disabled=false;button.textContent="パスワードを変更";}
    });
  }catch(error){console.error("student home:",error);const message=document.getElementById("homeMessage");if(message){message.hidden=false;message.textContent=error.message||"生徒情報を読み込めませんでした。";}}
});