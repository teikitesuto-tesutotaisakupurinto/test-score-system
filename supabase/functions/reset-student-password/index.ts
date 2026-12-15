import "jsr:@supabase/functions-js@2.120.0/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const APP_ORIGIN = "https://test-score-system.onrender.com";
const corsHeaders = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin"
};

function validateStrongPassword(password: string): string | null {
  if (password.length < 12 || password.length > 72) return "パスワードは12〜72文字で入力してください。";
  if (/\\s/.test(password)) return "パスワードに空白は使用できません。";
  if (!/[a-z]/.test(password)) return "小文字を1文字以上含めてください。";
  if (!/[A-Z]/.test(password)) return "大文字を1文字以上含めてください。";
  if (!/[0-9]/.test(password)) return "数字を1文字以上含めてください。";
  if (!/[^A-Za-z0-9\\s]/.test(password)) return "記号を1文字以上含めてください。";
  return null;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });

Deno.serve(async (req: Request) => {
  const requestOrigin = req.headers.get("Origin");
  if (requestOrigin && requestOrigin !== APP_ORIGIN) return json({ error: "Origin not allowed" }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json({ error: "ログイン状態を確認できません。再ログインしてください。" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ error: "サーバー側の認証設定が不足しています。" }, 500);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: "Bearer " + token } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: callerData, error: callerError } = await callerClient.auth.getUser(token);
  if (callerError || !callerData.user) return json({ error: "ログイン状態を確認できません。" }, 401);

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: callerProfile, error: profileError } = await adminClient
    .from("profiles").select("role").eq("id", callerData.user.id).maybeSingle();
  if (profileError) return json({ error: "操作権限を確認できません。" }, 500);
  if (!callerProfile || !["teacher", "admin"].includes(callerProfile.role)) {
    return json({ error: "生徒パスワードを変更する権限がありません。" }, 403);
  }

  let body: { student_id?: string; new_password?: string };
  try { body = await req.json(); }
  catch { return json({ error: "リクエスト内容が正しくありません。" }, 400); }

  const studentId = String(body.student_id || "").trim();
  const newPassword = String(body.new_password || "");
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(studentId)) {
    return json({ error: "生徒の指定が正しくありません。" }, 400);
  }
  const passwordError = validateStrongPassword(newPassword);
  if (passwordError) return json({ error: passwordError }, 400);

  const { data: student, error: studentError } = await adminClient
    .from("students").select("id,name,student_no,auth_user_id").eq("id", studentId).maybeSingle();
  if (studentError) return json({ error: "生徒情報を取得できませんでした。" }, 500);
  if (!student) return json({ error: "指定された生徒が見つかりません。" }, 404);
  if (!student.auth_user_id) {
    return json({ error: "この生徒にはログインアカウントがまだ紐付いていません。先に生徒アカウントを作成・連携してください。" }, 409);
  }

  const { error: updateError } = await adminClient.auth.admin.updateUserById(
    student.auth_user_id,
    { password: newPassword }
  );
  if (updateError) return json({ error: updateError.message || "パスワードを更新できませんでした。" }, 400);

  const { error: auditError } = await adminClient.from("student_account_password_events").insert({
    student_id: student.id, actor_user_id: callerData.user.id, action: "reset"
  });
  if (auditError) {
    console.error("password reset audit insert failed", auditError);
    return json({ success: true, audit_warning: true, student: { id: student.id, name: student.name, student_no: student.student_no }, message: "パスワードは再設定されましたが、操作履歴の保存に失敗しました。" }, 200);
  }
  return json({
    success: true,
    student: { id: student.id, name: student.name, student_no: student.student_no },
    message: "生徒のパスワードを再設定しました。"
  });
});
