
"use strict";

/* =========================================================
   テスト公開状態

   重要
   ---------------------------------------------------------
   この画面から「採点が終わっただけ」で
   自動公開はしない。

   公開可能条件
   ---------------------------------------------------------
   1. テストが存在
   2. answer枠が存在
   3. 生徒紐付け答案が存在
   4. 全答案 × 全answer枠が marked
   5. 成績処理が完了している

   ただし現行DBに
   「成績処理完了」の専用フラグがない場合は
   teacherが明示的に公開する。

   生徒側は
   results_published = true
   のときだけ結果を表示する。
========================================================= */

let DB = null;

let tests = [];

let selectedTestId = null;


/* =========================================================
   DOM
========================================================= */

const testSelect =
  document.getElementById(
    "testSelect"
  );


const statusElement =
  document.getElementById(
    "status"
  );


const publishButton =
  document.getElementById(
    "publishButton"
  );


const unpublishButton =
  document.getElementById(
    "unpublishButton"
  );

const studentReportDownloadEnabled =
  document.getElementById("studentReportDownloadEnabled");


/* =========================================================
   INIT
========================================================= */

document.addEventListener(
  "DOMContentLoaded",
  initialize
);


async function initialize() {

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


    setupEvents();


    await loadTests();


    selectFromUrl();


  } catch (error) {

    console.error(
      "test-publish:",
      error
    );


    showError(
      error.message ||
      "公開状態を読み込めませんでした。"
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {

  testSelect?.addEventListener(
    "change",
    async () => {

      selectedTestId =
        testSelect.value ||
        null;


      const selected = tests.find(item => item.id === selectedTestId);
      if (studentReportDownloadEnabled) {
        studentReportDownloadEnabled.checked = selected?.student_report_download_enabled !== false;
      }
      await updateStatus();

    }
  );


  publishButton?.addEventListener(
    "click",
    publishTest
  );


  unpublishButton?.addEventListener(
    "click",
    unpublishTest
  );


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
   TESTS
========================================================= */

async function loadTests() {

  const data = await fetchAllPublishRows(() => DB.from("tests")
    .select("id,name,subject,grade,class_name,results_published,results_published_at,student_report_download_enabled")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false }));

  tests = data;


  testSelect.innerHTML = `

    <option value="">
      テストを選択してください
    </option>

    ${
      tests
        .map(
          test => `

            <option
              value="${escapeHtml(
                test.id
              )}"
            >

              ${escapeHtml(
                [
                  test.name,
                  test.subject,
                  test.grade,
                  test.class_name
                ]
                  .filter(Boolean)
                  .join(
                    " / "
                  )
              )}

            </option>

          `
        )
        .join("")
    }

  `;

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
    ) ||
    params.get(
      "id"
    );


  if (
    requested &&
    tests.some(
      test =>
        test.id ===
        requested
    )
  ) {

    selectedTestId =
      requested;


    testSelect.value =
      requested;

    const selected = tests.find(item => item.id === requested);
    if (studentReportDownloadEnabled) {
      studentReportDownloadEnabled.checked = selected?.student_report_download_enabled !== false;
    }

    updateStatus();

  }

}


/* =========================================================
   STATUS
========================================================= */

async function updateStatus() {

  if (!selectedTestId) {

    setStatus(
      "テストを選択してください。"
    );


    publishButton.disabled =
      true;


    unpublishButton.disabled =
      true;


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


  try {

    setStatus(
      "公開条件を確認しています..."
    );


    const readiness =
      await checkReadiness();


    if (
      test.results_published
    ) {

      setStatus(
        `公開済みです。公開日時：${formatDate(
          test.results_published_at
        )}`
      );


      publishButton.disabled =
        true;


      unpublishButton.disabled =
        false;


      return;

    }


    if (
      readiness.ready
    ) {

      setStatus(
        "成績処理が完了しており、公開可能です。"
      );


      publishButton.disabled =
        false;


    } else {

      setStatus(
        readiness.message,
        true
      );


      publishButton.disabled =
        true;

    }


    unpublishButton.disabled =
      true;


  } catch (error) {

    showError(
      error.message ||
      "公開条件を確認できませんでした。"
    );

  }

}


/* =========================================================
   READINESS
========================================================= */

async function fetchAllPublishRows(buildQuery, pageSize = 1000) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

async function checkReadiness() {
  const boxes = await fetchAllPublishRows(() => DB.from("layout_boxes")
    .select("id,label,box_role")
    .eq("test_id", selectedTestId)
    .eq("box_type", "answer")
    .order("page_no", { ascending: true })
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true }));

  const excludedLabels = new Set(["QR", "氏名", "生徒番号", "小計", "合計"]);
  const answerBoxIds = boxes.filter(box => {
    const role = String(box.box_role || "answer").trim();
    const label = String(box.label || "").trim();
    return ["answer", "minor"].includes(role) && !excludedLabels.has(label) && !/^大問/.test(label);
  }).map(box => box.id).filter(Boolean);

  if (!answerBoxIds.length) {
    return { ready: false, message: "採点対象の解答欄がありません。" };
  }

  const answers = await fetchAllPublishRows(() => DB.from("answer_sheets")
    .select("id,student_id,status,created_at")
    .eq("test_id", selectedTestId)
    .not("student_id", "is", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false }));

  if (!answers.length) {
    return { ready: false, message: "生徒に紐付いた答案がありません。" };
  }

  // 全状態から最新答案を先に確定。未採点・公開済み等の最新状態を過去答案で隠さない。
  const latestByStudent = new Map();
  for (const answer of answers) {
    if (answer.student_id && !latestByStudent.has(answer.student_id)) {
      latestByStudent.set(answer.student_id, answer);
    }
  }
  const targetAnswers = [...latestByStudent.values()];
  const notMarked = targetAnswers.filter(answer => answer.status !== "marked");
  if (notMarked.length) {
    return { ready: false, message: `${notMarked.length}件の答案がまだ確定状態ではありません。` };
  }

  const markedSet = new Set();
  const answerIds = targetAnswers.map(answer => answer.id);
  // PostgREST URL長と応答上限を避けるため、IDを小分けにしてページングする。
  for (let a = 0; a < answerIds.length; a += 100) {
    const answerChunk = answerIds.slice(a, a + 100);
    for (let b = 0; b < answerBoxIds.length; b += 100) {
      const boxChunk = answerBoxIds.slice(b, b + 100);
      const rows = await fetchAllPublishRows(() => DB.from("canonical_answer_scores")
        .select("answer_sheet_id,layout_box_id,status")
        .in("answer_sheet_id", answerChunk)
        .in("layout_box_id", boxChunk)
        .eq("status", "marked")
        .order("answer_sheet_id", { ascending: true })
        .order("layout_box_id", { ascending: true }));
      rows.forEach(score => markedSet.add(`${score.answer_sheet_id}:${score.layout_box_id}`));
    }
  }

  const required = answerIds.length * answerBoxIds.length;
  if (markedSet.size < required) {
    return { ready: false, message: `未採点があります。${markedSet.size} / ${required}件が採点済みです。` };
  }
  return { ready: true, message: "公開可能" };
}

/* =========================================================
   PUBLISH
========================================================= */

async function publishTest() {

  if (!selectedTestId) {

    return;

  }


  const readiness =
    await checkReadiness();


  if (
    !readiness.ready
  ) {

    setStatus(
      readiness.message,
      true
    );

    return;

  }


  const confirmed =
    window.confirm(
      "このテストの成績を生徒へ公開しますか？"
    );


  if (!confirmed) {

    return;

  }

  const allowStudentDownload = studentReportDownloadEnabled?.checked !== false;
  const { error: settingError } = await DB.rpc("set_test_report_download_permission", {
    p_test_id: selectedTestId,
    p_enabled: allowStudentDownload
  });
  if (settingError) {
    showError(settingError.message || "成績表ダウンロード設定を保存できませんでした。");
    return;
  }


  publishButton.disabled =
    true;


  try {

    const { error } = await DB.rpc("set_test_publication", {
      p_test_id: selectedTestId,
      p_publish: true
    });

    if (error) throw error;


    const test =
      tests.find(
        item =>
          item.id ===
          selectedTestId
      );


    if (test) {

      test.results_published =
        true;

      test.results_published_at =
        new Date().toISOString();

    }


    await updateStatus();


  } catch (error) {

    console.error(
      "publish:",
      error
    );


    showError(
      error.message ||
      "公開に失敗しました。"
    );


  } finally {

    publishButton.disabled =
      false;

  }

}


/* =========================================================
   UNPUBLISH
========================================================= */

async function unpublishTest() {

  if (!selectedTestId) {

    return;

  }


  const confirmed =
    window.confirm(
      "公開を停止しますか？生徒画面から結果が見えなくなります。"
    );


  if (!confirmed) {

    return;

  }


  unpublishButton.disabled =
    true;


  try {

    const { error } = await DB.rpc("set_test_publication", {
      p_test_id: selectedTestId,
      p_publish: false
    });

    if (error) throw error;


    const test =
      tests.find(
        item =>
          item.id ===
          selectedTestId
      );


    if (test) {

      test.results_published =
        false;

      test.results_published_at =
        null;

    }


    await updateStatus();


  } catch (error) {

    console.error(
      "unpublish:",
      error
    );


    showError(
      error.message ||
      "公開停止に失敗しました。"
    );


  } finally {

    unpublishButton.disabled =
      false;

  }

}


/* =========================================================
   UI
========================================================= */

function setStatus(
  text,
  error = false
) {

  if (!statusElement) {

    return;

  }


  statusElement.textContent =
    text;


  statusElement.className =
    error
      ? "status error"
      : "status";

}


function showError(
  text
) {

  setStatus(
    text,
    true
  );

}


function formatDate(
  value
) {

  if (!value) {

    return "-";

  }


  const date =
    new Date(
      value
    );


  if (
    Number.isNaN(
      date.getTime()
    )
  ) {

    return "-";

  }


  return date.toLocaleString(
    "ja-JP"
  );

}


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
