"use strict";
let DB = null;
document.addEventListener("DOMContentLoaded", initializeTestNew);
async function initializeTestNew() {
  try {
    DB = window.supabaseClient || window.SB;
    if (!DB) throw new Error("Supabase Clientが初期化されていません。");
    const auth = await requireRole("teacher");
    if (!auth) return;
    document.getElementById("teacherName").textContent = auth.profile?.name || "先生";
    document.getElementById("logoutButton")?.addEventListener("click", async () => await logout());
    document.getElementById("testForm")?.addEventListener("submit", createTest);
    document.getElementById("addSubjectButton")?.addEventListener("click", addSubjectField);
  } catch (error) {
    console.error("test-new:", error);
    showMessage(error.message || "テスト作成画面を起動できませんでした。", true);
  }
}
async function createTest(event) {
  event.preventDefault();
  const name = document.getElementById("testName").value.trim();
  const subjects = [...document.querySelectorAll(".subject-input")].map(input => input.value.trim()).filter(Boolean);
  const grade = document.getElementById("grade").value.trim();
  const testDate = document.getElementById("testDate").value;
  const sharedMarkingEnabled = document.getElementById("sharedMarkingEnabled")?.checked === true;
  const button = document.getElementById("saveButton");
  const subjectCodes = { "国語": 1, "数学": 2, "英語": 3, "理科": 4, "社会": 5 };
  if (!name) return showMessage("テスト名を入力してください。", true);
  if (!subjects.length) return showMessage("教科を1つ以上入力してください。", true);
  if (subjects.length > 10) return showMessage("教科は最大10件です。", true);
  if (new Set(subjects).size !== subjects.length) return showMessage("同じ教科が重複しています。", true);
  const unsupported = subjects.find(subject => !subjectCodes[subject]);
  if (unsupported) return showMessage("教科IDが固定されているため、教科名は国語・数学・英語・理科・社会から選択してください。", true);
  button.disabled = true; button.textContent = "作成中..."; showMessage("");
  let createdTestId = null;
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser?.id) throw new Error("作成者のユーザーIDを取得できません。再ログインしてください。");
    let testCode = "";
    for (let attempt = 0; attempt < 30; attempt++) {
      const bytes = new Uint32Array(1); crypto.getRandomValues(bytes);
      const candidate = String(10000 + (bytes[0] % 90000));
      const { data: existing, error: lookupError } = await DB.from("tests").select("id").eq("test_code", candidate).maybeSingle();
      if (lookupError) throw lookupError;
      if (!existing) { testCode = candidate; break; }
    }
    if (!testCode) throw new Error("重複しないテストIDを発行できませんでした。もう一度お試しください。");
    const { data, error } = await DB.from("tests").insert({
      created_by: currentUser.id, name, subject: subjects[0], grade: grade || null,
      test_date: testDate || null, max_score: 0, status: "draft", test_code: testCode,
      shared_marking_enabled: sharedMarkingEnabled
    }).select("id,name").single();
    if (error) throw error;
    if (!data?.id) throw new Error("テストIDを取得できませんでした。");
    createdTestId = data.id;
    const qrRows = subjects.map((subject_name, sort_order) => {
      const bytes = new Uint32Array(1); crypto.getRandomValues(bytes);
      const subject_code = subjectCodes[subject_name], qr_suffix = bytes[0] % 10;
      return { test_id: data.id, subject_name, sort_order, subject_code, qr_suffix, qr_value: `${testCode}_${subject_code}_${qr_suffix}` };
    });
    const { error: subjectError } = await DB.from("test_subjects").insert(qrRows);
    if (subjectError) throw new Error("教科・QR識別情報の登録に失敗しました: " + subjectError.message);
    location.href = "/teacher/tests/pages?test=" + encodeURIComponent(data.id);
  } catch (error) {
    console.error("create test:", error);
    if (createdTestId) await DB.from("tests").delete().eq("id", createdTestId);
    showMessage(error.message || "テスト作成に失敗しました。", true);
    button.disabled = false; button.textContent = "テストを作成";
  }
}
function addSubjectField() {
  const container = document.getElementById("subjectFields");
  if (!container || container.querySelectorAll(".subject-input").length >= 10) return showMessage("教科は最大10件まで登録できます。", true);
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px;align-items:center";
  const input = document.createElement("input");
  input.className = "subject-input"; input.type = "text"; input.maxLength = 50;
  input.placeholder = "教科名"; input.required = true; input.style.flex = "1";
  const remove = document.createElement("button");
  remove.type = "button"; remove.className = "btn"; remove.textContent = "削除";
  remove.addEventListener("click", () => row.remove());
  row.append(input, remove); container.appendChild(row);
}
function showMessage(message, isError = false) {
  const element = document.getElementById("message");
  if (!element) return;
  element.textContent = message;
  element.style.color = isError ? "#b42318" : "#16834b";
}
