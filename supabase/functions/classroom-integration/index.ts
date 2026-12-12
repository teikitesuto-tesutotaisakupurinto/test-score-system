import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("APP_BASE_URL") ?? "https://test-score-system.onrender.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const googleClientId = Deno.env.get("GOOGLE_CLIENT_ID")!;
const googleClientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET")!;
const tokenKey = Deno.env.get("GOOGLE_TOKEN_ENCRYPTION_KEY")!;
const stateSecret = Deno.env.get("GOOGLE_OAUTH_STATE_SECRET")!;
const appBase = (Deno.env.get("APP_BASE_URL") ?? "https://test-score-system.onrender.com").replace(/\/$/, "");
const redirectUri = `${supabaseUrl}/functions/v1/classroom-integration?action=callback`;
const scopes = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.rosters.readonly",
  "https://www.googleapis.com/auth/classroom.profile.emails",
  "https://www.googleapis.com/auth/classroom.coursework.students",
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
const enc = new TextEncoder();
async function hmac(value: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(stateSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
}
async function makeState(userId: string) {
  const payload = b64url(enc.encode(JSON.stringify({ userId, exp: Date.now() + 10 * 60 * 1000, nonce: crypto.randomUUID() })));
  return payload + "." + b64url(await hmac(payload));
}
async function readState(state: string) {
  const [payload, signature] = state.split(".");
  if (!payload || !signature) throw new Error("OAuth state is invalid.");
  const expected = await hmac(payload);
  const actual = fromB64url(signature);
  if (expected.length !== actual.length || !expected.every((v, i) => v === actual[i])) throw new Error("OAuth state signature is invalid.");
  const value = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
  if (!value.userId || value.exp < Date.now()) throw new Error("OAuth state has expired.");
  return value.userId as string;
}
async function cryptoKey() {
  const raw = Uint8Array.from(atob(tokenKey), c => c.charCodeAt(0));
  if (raw.length !== 32) throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must be base64-encoded 32 bytes.");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function encrypt(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cryptoKey(), enc.encode(value));
  return b64url(new Uint8Array([...iv, ...new Uint8Array(cipher)]));
}
async function decrypt(value: string) {
  const packed = fromB64url(value);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: packed.slice(0, 12) }, await cryptoKey(), packed.slice(12));
  return new TextDecoder().decode(plain);
}
async function getUser(req: Request) {
  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) throw new Error("ログインが必要です。");
  const authClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const { data, error } = await authClient.auth.getUser();
  if (error || !data.user) throw new Error("ログイン状態を確認できません。");
  const admin = createClient(supabaseUrl, serviceKey);
  const { data: profile, error: profileError } = await admin.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (profileError || !profile || !["teacher", "admin"].includes(profile.role)) throw new Error("先生アカウントのみ利用できます。");
  return { user: data.user, admin };
}
async function googleFetch(path: string, token: string, init: RequestInit = {}) {
  const response = await fetch("https://classroom.googleapis.com/v1/" + path, {
    ...init,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.message ?? "Google Classroom API error: " + response.status);
  return body;
}
async function getConnection(admin: ReturnType<typeof createClient>, userId: string) {
  const { data, error } = await admin.from("google_classroom_connections").select("*").eq("teacher_id", userId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  let accessToken = await decrypt(data.access_token_ciphertext);
  if (!data.token_expires_at || new Date(data.token_expires_at).getTime() < Date.now() + 60_000) {
    if (!data.refresh_token_ciphertext) throw new Error("Googleとの接続期限が切れています。再接続してください。");
    const refreshToken = await decrypt(data.refresh_token_ciphertext);
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: googleClientId, client_secret: googleClientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
    });
    const refreshed = await response.json();
    if (!response.ok) throw new Error(refreshed.error_description ?? "Google token refresh failed.");
    accessToken = refreshed.access_token;
    const patch = { access_token_ciphertext: await encrypt(accessToken), token_expires_at: new Date(Date.now() + Number(refreshed.expires_in ?? 3600) * 1000).toISOString(), updated_at: new Date().toISOString() };
    const { error: updateError } = await admin.from("google_classroom_connections").update(patch).eq("teacher_id", userId);
    if (updateError) throw updateError;
  }
  return { ...data, accessToken };
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? (req.method === "POST" ? (await req.clone().json().catch(() => ({}))).action : "");
  try {
    if (!googleClientId || !googleClientSecret || !tokenKey || !stateSecret || !serviceKey || !anonKey) {
      return json({ error: "Google Classroom連携のサーバー設定が未完了です。" }, 503);
    }
    if (action === "callback") {
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      if (!code || !state) throw new Error("Google OAuth callback is missing code or state.");
      const userId = await readState(state);
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, client_id: googleClientId, client_secret: googleClientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
      });
      const token = await tokenResponse.json();
      if (!tokenResponse.ok) throw new Error(token.error_description ?? "Google authorization failed.");
      const userResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: "Bearer " + token.access_token } });
      const googleUser = await userResponse.json();
      if (!userResponse.ok || !googleUser.sub) throw new Error("Googleアカウント情報を取得できませんでした。");
      const admin = createClient(supabaseUrl, serviceKey);
      const { error } = await admin.from("google_classroom_connections").upsert({
        teacher_id: userId,
        google_sub: googleUser.sub,
        google_email: googleUser.email ?? null,
        access_token_ciphertext: await encrypt(token.access_token),
        refresh_token_ciphertext: token.refresh_token ? await encrypt(token.refresh_token) : undefined,
        token_expires_at: new Date(Date.now() + Number(token.expires_in ?? 3600) * 1000).toISOString(),
        scopes: String(token.scope ?? "").split(" ").filter(Boolean),
        connected_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: "teacher_id" });
      if (error) throw error;
      return Response.redirect(appBase + "/teacher/classroom/?connected=1", 302);
    }
    const { user, admin } = await getUser(req);
    if (action === "connect") {
      const state = await makeState(user.id);
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.search = new URLSearchParams({ client_id: googleClientId, redirect_uri: redirectUri, response_type: "code", scope: scopes.join(" "), access_type: "offline", prompt: "consent", include_granted_scopes: "true", state }).toString();
      return json({ url: authUrl.toString() });
    }
    if (action === "status") {
      const { data, error } = await admin.from("google_classroom_connections").select("google_email,connected_at,scopes").eq("teacher_id", user.id).maybeSingle();
      if (error) throw error;
      return json({ connected: !!data, connection: data ?? null });
    }
    if (action === "courses") {
      const connection = await getConnection(admin, user.id);
      if (!connection) return json({ error: "Google Classroomに接続してください。" }, 409);
      const result = await googleFetch("courses?courseStates=ACTIVE&pageSize=100", connection.accessToken);
      return json({ courses: result.courses ?? [] });
    }
    if (action === "disconnect") {
      const { data } = await admin.from("google_classroom_connections").select("access_token_ciphertext").eq("teacher_id", user.id).maybeSingle();
      if (data?.access_token_ciphertext) {
        try { await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: await decrypt(data.access_token_ciphertext) }) }); } catch (_) {}
      }
      const { error } = await admin.from("google_classroom_connections").delete().eq("teacher_id", user.id);
      if (error) throw error;
      return json({ success: true });
    }
    return json({ error: "Unsupported action." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    const status = /ログイン|先生アカウント/.test(message) ? 401 : 400;
    return json({ error: message }, status);
  }
});
