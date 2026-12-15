"use strict";
document.addEventListener("DOMContentLoaded", async () => {
  try {
    const auth = await requireStudent();
    if (!auth) return;
    const student = auth.student || {};
    document.getElementById("studentName").textContent = student.name || auth.profile?.name || "生徒";
    document.getElementById("logoutButton")?.addEventListener("click", () => logout());
    document.getElementById("passwordForm")?.addEventListener("submit", async event => {
      event.preventDefault();
      const password = document.getElementById("newPassword").value;
      const confirm = document.getElementById("confirmPassword").value;
      const message = document.getElementById("passwordMessage");
      const button = document.getElementById("savePassword");
      const passwordPolicyError =
        password.length < 12 || password.length > 72 ? "パスワードは12〜72文字で入力してください。" :
        /\s/.test(password) ? "パスワードに空白は使用できません。" :
        !/[a-z]/.test(password) ? "小文字を1文字以上含めてください。" :
        !/[A-Z]/.test(password) ? "大文字を1文字以上含めてください。" :
        !/[0-9]/.test(password) ? "数字を1文字以上含めてください。" :
        !/[^A-Za-z0-9\s]/.test(password) ? "記号を1文字以上含めてください。" : "";
      if (passwordPolicyError) {
        message.textContent = passwordPolicyError;
        message.className = "error";
        return;
      }
      if (password !== confirm) {
        message.textContent = "確認用パスワードが一致しません。";
        message.className = "error";
        return;
      }
      button.disabled = true;
      button.textContent = "変更中...";
      message.textContent = "";
      try {
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) throw error;
        message.textContent = "パスワードを変更しました。次回ログインから新しいパスワードを使用してください。";
        message.className = "success";
        document.getElementById("passwordForm").reset();
      } catch (error) {
        message.textContent = error.message || "パスワードを変更できませんでした。";
        message.className = "error";
      } finally {
        button.disabled = false;
        button.textContent = "パスワードを変更";
      }
    });
  } catch (error) {
    console.error("student settings:", error);
    const message = document.getElementById("passwordMessage");
    if (message) {
      message.textContent = error.message || "設定を読み込めませんでした。";
      message.className = "error";
    }
  }
});