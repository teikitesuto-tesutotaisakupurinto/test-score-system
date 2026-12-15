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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" }
});

Deno.serve(async (req: Request) => {
  const requestOrigin = req.headers.get("Origin");
  if (requestOrigin && requestOrigin !== APP_ORIGIN) return json({ error: "Origin not allowed" }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "ログイン状態を確認できません。再ログインしてください。" }, 401);
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "サーバー側の認証設定が不足しています。" }, 500);

  const caller = createClient(url, anon, { global: { headers: { Authorization: "Bearer " + token } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: callerData, error: authError } = await caller.auth.getUser(token);
  if (authError || !callerData.user) return json({ error: "ログイン状態を確認できません。" }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("profiles").select("role").eq("id", callerData.user.id).maybeSingle();
  if (profileError) return json({ error: "操作権限を確認できません。" }, 500);
  if (!profile || profile.role !== "teacher") return json({ error: "生徒アカウントを作成する権限がありません。" }, 403);

  let body: { student_id?: string; email?: string; password?: string };
  try { body = await req.json(); } catch { return json({ error: "入力内容が正しくありません。" }, 400); }
  const studentId = String(body.student_id || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(studentId)) return json({ error: "生徒の指定が正しくありません。" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "有効なメールアドレスを入力してください。" }, 400);
  const passwordError = validateStrongPassword(password);
  if (passwordError) return json({ error: passwordError }, 400);

  const { data: student, error: studentError } = await admin.from("students")
    .select("id,name,student_no,auth_user_id").eq("id", studentId).maybeSingle();
  if (studentError) return json({ error: "生徒情報を取得できませんでした。" }, 500);
  if (!student) return json({ error: "指定された生徒が見つかりません。" }, 404);
  if (student.auth_user_id) return json({ error: "この生徒には既にログインアカウントが紐付いています。パスワード再設定を使用してください。" }, 409);

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { role: "student", student_id: student.id }
  });
  if (createError || !created.user) return json({ error: createError?.message || "ログインアカウントを作成できませんでした。" }, 400);

  const userId = created.user.id;
  const { error: linkError } = await admin.from("students").update({ auth_user_id: userId }).eq("id", student.id).is("auth_user_id", null);
  if (linkError) {
    await admin.auth.admin.deleteUser(userId);
    return json({ error: "生徒情報への紐付けに失敗しました。作成したログインアカウントは取り消しました。" }, 500);
  }
  const { error: upsertError } = await admin.from("profiles").upsert({
    id: userId, role: "student", name: student.name, email
  }, { onConflict: "id" });
  if (upsertError) {
    await admin.from("students").update({ auth_user_id: null }).eq("id", student.id).eq("auth_user_id", userId);
    await admin.auth.admin.deleteUser(userId);
    return json({ error: "プロフィール登録に失敗しました。アカウント作成を取り消しました。" }, 500);
  }

  const { error: auditError } = await admin.from("student_account_password_events").insert({
    student_id: student.id, actor_user_id: callerData.user.id, action: "created"
  });
  if (auditError) console.error("student account creation audit insert failed", auditError);
  return json({ success: true, student: { id: student.id, student_no: student.student_no, name: student.name }, message: "生徒アカウントを作成し、生徒情報に紐付けました。" });
});