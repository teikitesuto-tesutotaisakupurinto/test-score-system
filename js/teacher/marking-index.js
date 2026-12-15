
"use strict";

/* =========================================================
   デジタル採点 起動

   旧仕様
   ---------------------------------------------------------
   テスト
     ↓
   答案選択
     ↓
   設問選択

   新仕様
   ---------------------------------------------------------
   テスト
     ↓
   採点開始
     ↓
   採点画面
     ↓
   同一設問を複数答案で串刺し採点
========================================================= */


let DB =
  null;


let tests =
  [];

let selectedTestId = null;
let currentTeacherId = null;


/* =========================================================
   DOM
========================================================= */

const testList = document.getElementById("testList");


/* =========================================================
   INIT
========================================================= */

document.addEventListener("DOMContentLoaded", initializeMarkingIndex);
window.addEventListener("online", () => loadTests().catch(error => showError(error.message)));
window.addEventListener("offline", () => renderTestList());


async function initializeMarkingIndex() {

  try {

    DB =
      window.supabaseClient ||
      window.SB;


    if (!DB) {

      throw new Error(
        "Supabase Clientが初期化されていません。"
      );

    }


    const auth =
      await requireRole(
        "teacher"
      );


    if (!auth) {

      return;

    }


    document.getElementById(
      "teacherName"
    ).textContent =
      auth.profile?.name ||
      "先生";


    currentTeacherId = auth.user?.id || auth.profile?.id || null;
    if (!currentTeacherId) throw new Error("先生のユーザーIDを取得できません。再ログインしてください。");
    setupEvents();


    await loadTests();


    selectFromUrl();


  } catch (error) {

    console.error(
      "marking-index:",
      error
    );


    showError(
      error.message ||
      "採点画面を起動できませんでした。"
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {


  document
    .getElementById(
      "logoutButton"
    )
    ?.addEventListener(
      "click",
      async () => {

        await logout();

      }
    );

}


/* =========================================================
   LOAD TESTS
========================================================= */

async function loadTests() {
  const pageSize = 1000;
  const allTests = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await DB
      .from("tests")
      .select("id,name,subject,grade,class_name,results_published,status,created_at,created_by,shared_marking_enabled")
      .or(`created_by.eq.${currentTeacherId},shared_marking_enabled.eq.true`)
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    allTests.push(...(data || []).filter(test => !(test.results_published === true && ['completed', 'published'].includes(String(test.status || '').toLowerCase()))));
    if (!data || data.length < pageSize) break;
  }
  // 答案が1件も登録されていないテストはデジタル採点一覧に表示しない。
  // answer_sheets.test_id が tests.id に対応する。
  const registeredTestIds = new Set();
  const testIds = allTests.map(test => test.id);
  const chunkSize = 100;
  for (let i = 0; i < testIds.length; i += chunkSize) {
    const chunk = testIds.slice(i, i + chunkSize);
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await DB
        .from("answer_sheets")
        .select("test_id")
        .in("test_id", chunk)
        .range(from, from + pageSize - 1);
      if (error) throw error;
      (data || []).forEach(sheet => {
        if (sheet.test_id) registeredTestIds.add(sheet.test_id);
      });
      if (!data || data.length < pageSize) break;
    }
  }
  tests = allTests.filter(test => registeredTestIds.has(test.id));
  renderTestList();
}


/* =========================================================
   URL
========================================================= */

function selectFromUrl() {

  const params =
    new URLSearchParams(
      location.search
    );


  const requested =
    params.get(
      "test"
    );


  if (!requested) {

    return;

  }


  if (
    !tests.some(
      test =>
        test.id === requested && test.shared_marking_enabled !== true
    )
  ) {

    return;

  }


  selectedTestId = requested;
  startMarking();

}


/* =========================================================
   TEST LIST
========================================================= */

function renderTestList() {
  if (!testList) return;
  if (!tests.length) {
    testList.innerHTML = '<div style="padding:25px;background:#fff;border:1px solid #d0d6dc;color:#777">表示できるテストがありません。</div>';
    return;
  }
  const own = tests.filter(test => test.created_by === currentTeacherId && test.shared_marking_enabled !== true);
  const shared = tests.filter(test => test.shared_marking_enabled === true);
  const sharedModeAvailable = navigator.onLine; // オフライン時のみ共同採点を停止する。
  const renderGroup = (title, items, sharedMode) => {
    if (!items.length) return "";
    return `<section style="margin-top:18px">
      <h2 style="font-size:16px;margin:0 0 9px;color:#334155">${title}</h2>
      <div style="display:grid;gap:8px">${items.map(test => {
        const meta = [test.subject,test.grade,test.class_name].filter(Boolean).map(escapeHtml).join(" / ");
        const disabled = sharedMode && !sharedModeAvailable;
        return `<button type="button" class="test-row ${disabled ? "shared-disabled" : ""}" data-open-test="${escapeHtml(test.id)}" ${disabled ? "disabled aria-disabled=\"true\"" : ""} style="width:100%;text-align:left;cursor:${disabled ? "not-allowed" : "pointer"};font:inherit;${disabled ? "opacity:.48;background:#eef1f4;color:#64748b;border-color:#d5dbe1" : ""}">
          <span class="test-row-info"><span class="test-row-name" style="display:block">${escapeHtml(test.name)}</span>
          <span class="test-row-meta">${meta || "詳細情報なし"}${sharedMode ? " ・ みんなで採点" : ""}${disabled ? " ・ 閉鎖環境では利用できません" : ""}</span></span>
          <span style="color:${disabled ? "#94a3b8" : "#2563eb"};font-weight:700;white-space:nowrap">${disabled ? "利用不可" : "採点する"}</span>
        </button>`;
      }).join("")}</div>
    </section>`;
  };
  testList.innerHTML = (navigator.onLine ? "" : '<div role="status" style="padding:10px 12px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412">オフラインです。共同採点は接続が戻るまで利用できません。</div>') + renderGroup("自分が作成したテスト", own, false) +
    renderGroup("みんなで採点モード", shared, true);
  testList.querySelectorAll("[data-open-test]:not(:disabled)").forEach(button => {
    button.addEventListener("click", () => {
      location.href = "/teacher/marking/mark?test=" + encodeURIComponent(button.dataset.openTest) + "&subject=all";
    });
  });
}


/* =========================================================
   START
========================================================= */

function startMarking() {
  if (!selectedTestId) return;
  location.href = "/teacher/marking/mark?test=" + encodeURIComponent(selectedTestId) + "&subject=all";
}


/* =========================================================
   ERROR
========================================================= */

function showError(text) {
  if (testList) testList.innerHTML = '<div style="padding:20px;color:#b42318;background:#fff;border:1px solid #d0d6dc">' + escapeHtml(text) + '</div>';
}


/* =========================================================
   ESCAPE
========================================================= */

function escapeHtml(
  value
) {

  return String(
    value ??
    ""
  )
    .replaceAll(
      "&",
      "&amp;"
    )
    .replaceAll(
      "<",
      "&lt;"
    )
    .replaceAll(
      ">",
      "&gt;"
    )
    .replaceAll(
      '"',
      "&quot;"
    )
    .replaceAll(
      "'",
      "&#039;"
    );

}
