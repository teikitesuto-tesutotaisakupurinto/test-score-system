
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
const scheduledPublishAt = document.getElementById("scheduledPublishAt");
const schedulePublishButton = document.getElementById("schedulePublishButton");
const cancelScheduleButton = document.getElementById("cancelScheduleButton");
const scheduleStatusElement = document.getElementById("scheduleStatus");
let currentPublicationSchedule = null;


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

  schedulePublishButton?.addEventListener("click", schedulePublication);
  cancelScheduleButton?.addEventListener("click", cancelPublicationSchedule);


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
    await loadPublicationSchedule();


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
        "公開準備が整いました。内容を確認して手動で公開できます。"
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
  const [boxes, answers] = await Promise.all([
    fetchAllPublishRows(() => DB.from("layout_boxes")
      .select("id,label,box_role,box_type,subject_id,points")
      .eq("test_id", selectedTestId)
      .eq("box_type", "answer")
      .order("page_no", { ascending: true })
      .order("sort_order", { ascending: true })),
    fetchAllPublishRows(() => DB.from("answer_sheets")
      .select("id,student_id,subject_id,status,created_at")
      .eq("test_id", selectedTestId)
      .not("student_id", "is", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }))
  ]);

  const excluded = new Set(["QR", "氏名", "生徒番号", "小計", "合計"]);
  const answerBoxes = boxes.filter(box =>
    ["answer", "minor"].includes(String(box.box_role || "answer").trim()) &&
    !excluded.has(String(box.label || "").trim())
  );
  if (!answerBoxes.length) return { ready: false, message: "採点対象の解答欄がありません。" };

  const noPoints = answerBoxes.filter(box => !(Number(box.points) > 0));
  if (noPoints.length) return { ready: false, message: "配点未設定の解答欄が" + noPoints.length + "件あります。配点設定を完了してください。" };

  const latestByStudentSubject = new Map();
  answers.forEach(answer => {
    const key = answer.student_id + ":" + (answer.subject_id || "__legacy__");
    if (!latestByStudentSubject.has(key)) latestByStudentSubject.set(key, answer);
  });
  const latest = [...latestByStudentSubject.values()];
  if (!latest.length) return { ready: false, message: "生徒に紐付いた答案がありません。" };

  const { data: testSubjects, error: subjectsError } = await DB.from("test_subjects")
    .select("id,subject_name")
    .eq("test_id", selectedTestId);
  if (subjectsError) throw subjectsError;
  const expectedSubjects = (testSubjects || []).filter(subject =>
    answerBoxes.some(box => box.subject_id === subject.id)
  );
  const students = [...new Set(latest.map(answer => answer.student_id))];
  for (const studentId of students) {
    const present = new Set(latest.filter(answer => answer.student_id === studentId).map(answer => answer.subject_id));
    const missingSubject = expectedSubjects.find(subject => !present.has(subject.id));
    if (missingSubject) return { ready: false, message: "全教科の答案が揃っていません。未登録教科：" + missingSubject.subject_name };
  }

  const notFinal = latest.filter(answer => answer.status !== "marked" && answer.status !== "published");
  if (notFinal.length) return { ready: false, message: "未確定の教科別答案が" + notFinal.length + "件あります。" };

  const expected = [];
  latest.forEach(answer => {
    const subjectBoxes = answerBoxes.filter(box => (box.subject_id || "__legacy__") === (answer.subject_id || "__legacy__"));
    if (!subjectBoxes.length) {
      expected.push({ answer, box: null });
      return;
    }
    subjectBoxes.forEach(box => expected.push({ answer, box }));
  });
  const unmatchedPairs = expected.filter(item => !item.box);
  if (unmatchedPairs.length) return { ready: false, message: "答案の教科に対応する解答欄がありません。教科別の枠設定を確認してください。" };

  const answerIds = [...new Set(expected.map(item => item.answer.id))];
  const boxIds = [...new Set(expected.map(item => item.box.id))];
  const markedPairs = new Set();
  for (let i = 0; i < answerIds.length; i += 100) {
    const answerChunk = answerIds.slice(i, i + 100);
    for (let j = 0; j < boxIds.length; j += 100) {
      const boxChunk = boxIds.slice(j, j + 100);
      const rows = await fetchAllPublishRows(() => DB.from("canonical_answer_scores")
        .select("answer_sheet_id,layout_box_id,status,score,points")
        .in("answer_sheet_id", answerChunk)
        .in("layout_box_id", boxChunk)
        .eq("status", "marked"));
      rows.forEach(row => markedPairs.add(row.answer_sheet_id + ":" + row.layout_box_id));
    }
  }
  const missing = expected.filter(item => !markedPairs.has(item.answer.id + ":" + item.box.id));
  if (missing.length) return { ready: false, message: "採点未完了：" + (expected.length - missing.length) + " / " + expected.length + "設問です。未採点が" + missing.length + "件あります。" };

  return { ready: true, message: "公開準備完了：" + latest.length + "件の教科別答案・" + expected.length + "設問の採点と配点を確認しました。", answerCount: latest.length, questionCount: expected.length };
}

/* =========================================================
   SCHEDULED PUBLICATION
========================================================= */

async function loadPublicationSchedule() {
  currentPublicationSchedule = null;
  if (!selectedTestId) {
    if (scheduleStatusElement) scheduleStatusElement.textContent = "テストを選択してください。";
    if (schedulePublishButton) schedulePublishButton.disabled = true;
    if (cancelScheduleButton) cancelScheduleButton.disabled = true;
    return;
  }
  const { data, error } = await DB.from("test_publication_schedules")
    .select("id,test_id,scheduled_at,report_download_enabled,status,last_error,published_at,attempt_count")
    .eq("test_id", selectedTestId)
    .in("status", ["scheduled","processing","published"])
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  currentPublicationSchedule = data?.[0] || null;
  renderPublicationSchedule();
}

function renderPublicationSchedule() {
  if (!scheduleStatusElement) return;
  const row = currentPublicationSchedule;
  if (!row) {
    scheduleStatusElement.textContent = "公開予約はありません。";
    if (schedulePublishButton) schedulePublishButton.disabled = !selectedTestId;
    if (cancelScheduleButton) cancelScheduleButton.disabled = true;
    return;
  }
  if (row.status === "scheduled") {
    scheduleStatusElement.textContent = "予約中：" + formatDate(row.scheduled_at) +
      (row.last_error ? " ／ 前回の実行結果：" + row.last_error : "");
    if (scheduledPublishAt) {
      const date = new Date(row.scheduled_at);
      const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
      scheduledPublishAt.value = local.toISOString().slice(0,16);
    }
    if (schedulePublishButton) schedulePublishButton.disabled = false;
    if (cancelScheduleButton) cancelScheduleButton.disabled = false;
  } else if (row.status === "processing") {
    scheduleStatusElement.textContent = "公開処理を実行しています。";
    if (schedulePublishButton) schedulePublishButton.disabled = true;
    if (cancelScheduleButton) cancelScheduleButton.disabled = true;
  } else {
    scheduleStatusElement.textContent = "予約公開が完了しました：" + formatDate(row.published_at);
    if (schedulePublishButton) schedulePublishButton.disabled = true;
    if (cancelScheduleButton) cancelScheduleButton.disabled = true;
  }
}

async function schedulePublication() {
  if (!selectedTestId || !scheduledPublishAt?.value) {
    setScheduleStatus("テストと公開日時を指定してください。", true);
    return;
  }
  const scheduledAt = new Date(scheduledPublishAt.value);
  if (Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now() + 60000) {
    setScheduleStatus("公開日時は現在時刻より1分以上先に設定してください。", true);
    return;
  }
  const readiness = await checkReadiness();
  if (!readiness.ready) {
    setScheduleStatus("予約できません：" + readiness.message, true);
    return;
  }
  const confirmed = window.confirm("指定した日時に、このテストの成績を自動公開します。よろしいですか？");
  if (!confirmed) return;
  schedulePublishButton.disabled = true;
  try {
    const { data, error } = await DB.rpc("schedule_test_publication", {
      p_test_id: selectedTestId,
      p_scheduled_at: scheduledAt.toISOString(),
      p_report_download_enabled: studentReportDownloadEnabled?.checked !== false
    });
    if (error) throw error;
    await loadPublicationSchedule();
    setScheduleStatus("公開予約を保存しました。", false);
  } catch (error) {
    console.error("schedule publication:", error);
    setScheduleStatus(error.message || "公開予約を保存できませんでした。", true);
  } finally {
    schedulePublishButton.disabled = false;
  }
}

async function cancelPublicationSchedule() {
  if (!currentPublicationSchedule?.id) return;
  if (!window.confirm("この公開予約を取り消しますか？")) return;
  cancelScheduleButton.disabled = true;
  try {
    const { error } = await DB.rpc("cancel_test_publication_schedule", {
      p_schedule_id: currentPublicationSchedule.id
    });
    if (error) throw error;
    currentPublicationSchedule = null;
    renderPublicationSchedule();
    setScheduleStatus("公開予約を取り消しました。", false);
  } catch (error) {
    console.error("cancel publication schedule:", error);
    setScheduleStatus(error.message || "公開予約を取り消せませんでした。", true);
    cancelScheduleButton.disabled = false;
  }
}

function setScheduleStatus(message, isError = false) {
  if (!scheduleStatusElement) return;
  scheduleStatusElement.textContent = message;
  scheduleStatusElement.classList.toggle("error", isError);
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
