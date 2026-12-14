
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

document.addEventListener(
  "DOMContentLoaded",
  initializeMarkingIndex
);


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
    allTests.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  // 採点中・完了・公開済みを含む全テストを表示する。
  tests = allTests;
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
        test.id ===
        requested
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
  const own = tests.filter(test => test.created_by === currentTeacherId);
  const shared = tests.filter(test => test.created_by !== currentTeacherId && test.shared_marking_enabled === true);
  const renderGroup = (title, items, sharedMode) => {
    if (!items.length) return "";
    return `<section style="margin-top:18px">
      <h2 style="font-size:16px;margin:0 0 9px;color:#334155">${title}</h2>
      <div style="display:grid;gap:8px">${items.map(test => {
        const meta = [test.subject,test.grade,test.class_name].filter(Boolean).map(escapeHtml).join(" / ");
        return `<button type="button" class="test-row" data-open-test="${escapeHtml(test.id)}" style="width:100%;text-align:left;cursor:pointer;font:inherit">
          <span class="test-row-info"><span class="test-row-name" style="display:block">${escapeHtml(test.name)}</span>
          <span class="test-row-meta">${meta || "詳細情報なし"}${sharedMode ? " ・ みんなで採点" : ""}</span></span>
          <span style="color:#2563eb;font-weight:700;white-space:nowrap">採点する →</span>
        </button>`;
      }).join("")}</div>
    </section>`;
  };
  testList.innerHTML = renderGroup("自分が作成したテスト", own, false) +
    renderGroup("みんなで採点モード", shared, true);
  testList.querySelectorAll("[data-open-test]").forEach(button => {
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
   BUTTON
========================================================= */

function updateTestDetailsButton() {
  if (!testDetailsButton) return;
  const enabled = Boolean(selectedTestId);
  testDetailsButton.href = enabled ? "/teacher/tests/edit?test=" + encodeURIComponent(selectedTestId) : "/teacher/tests/edit";
  testDetailsButton.setAttribute("aria-disabled", String(!enabled));
  testDetailsButton.style.pointerEvents = enabled ? "auto" : "none";
  testDetailsButton.style.opacity = enabled ? "1" : ".5";
}

function updateStartButton() {

  if (!startButton) {

    return;

  }


  startButton.disabled = !selectedTestId;

}


/* =========================================================
   STATUS
========================================================= */

function renderStatus() {

  if (!statusElement) {

    return;

  }


  if (!selectedTestId) {

    statusElement.textContent =
      "テストを選択してください。";

    statusElement.className =
      "marking-status";

    return;

  }


  const test =
    tests.find(
      item =>
        item.id ===
        selectedTestId
    );


  if (!test) {

    return;

  }


  statusElement.textContent =
    [
      test.name,
      test.subject,
      test.grade
    ]
      .filter(
        value =>
          value !== null &&
          value !== undefined &&
          String(
            value
          ).trim() !== ""
      )
      .join(
        " / "
      ) +
      " を採点します。";


  statusElement.className =
    "marking-status";

}


/* =========================================================
   ERROR
========================================================= */

function showError(
  text
) {

  if (!statusElement) {

    return;

  }


  statusElement.textContent =
    text;


  statusElement.className =
    "marking-status error";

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
