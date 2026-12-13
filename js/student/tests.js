
"use strict";

/* =========================================================
   生徒用テスト一覧

   生徒本人に答案があるテスト、または成績公開済みテストを表示。
   アップロード後は未採点でも答案確認へ進める。

   生徒本人
   ---------------------------------------------------------
   requireStudent()で確定したstudentのみ使用。
========================================================= */


(function () {

  let student = null;

  let tests = [];
  let scoreReports = new Map();


  /* =======================================================
     INIT
  ======================================================= */

  async function initialize() {

    try {

      const auth =
        await requireStudent();


      if (!auth) {

        return;

      }


      student =
        auth.student;


      const studentName =
        document.getElementById(
          "studentName"
        );


      if (studentName) {

        studentName.textContent =
          student.name ||
          auth.profile?.name ||
          "生徒";

      }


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


      document
        .getElementById(
          "refreshButton"
        )
        ?.addEventListener(
          "click",
          loadTests
        );


      await loadTests();


    } catch (error) {

      console.error(
        "student tests:",
        error
      );


      showError(
        error.message ||
        "テスト一覧を取得できませんでした。"
      );

    }

  }


  /* =======================================================
     LOAD
  ======================================================= */

  async function loadTests(silent = false) {

    const container =
      document.getElementById(
        "testList"
      );


    if (container && !silent) {

      container.innerHTML = `

        <div class="empty-state">
          読み込んでいます...
        </div>

      `;

    }


    const {
      data,
      error
    } =
      await supabaseClient.rpc("get_student_visible_tests");


    if (error) {

      throw error;

    }


    tests =
      data || [];

    // 成績公開済みのテストだけ、本人向けの教科別成績を取得する。
    scoreReports = new Map();
    const publishedTests = tests.filter(test => test.results_published);
    const reports = await Promise.all(publishedTests.map(async test => {
      try {
        const result = await supabaseClient.rpc("get_student_multi_subject_report", { p_test_id: test.id });
        if (result.error) throw result.error;
        return [String(test.id), result.data || null];
      } catch (reportError) {
        console.warn("student score summary:", test.id, reportError);
        return [String(test.id), null];
      }
    }));
    scoreReports = new Map(reports.filter(([, report]) => report));

    renderTests();

  }


  /* =======================================================
     RENDER
  ======================================================= */

  function renderTests() {

    const container =
      document.getElementById(
        "testList"
      );


    if (!container) {

      return;

    }


    if (!tests.length) {

      container.innerHTML = `

        <div class="empty-state">

          現在、公開されているテストはありません。

        </div>

      `;

      return;

    }


    container.innerHTML =
      tests
        .map(
          test =>
            createTestCard(
              test
            )
        )
        .join(
          ""
        );

  }


  /* =======================================================
     CARD
  ======================================================= */

  function createTestCard(
    test
  ) {

    const publishedAt =
      test.results_published_at
        ? formatDate(
            test.results_published_at
          )
        : "";


    const report = scoreReports.get(String(test.id));
    const subjectScores = Array.isArray(report?.subjects) ? report.subjects : [];
    const overall = report?.overall || null;
    const scoreHtml = test.results_published && (subjectScores.length || overall)
      ? `<div class="student-test-scores">
          <div class="student-test-scores-heading">教科別得点</div>
          <div class="student-test-score-grid">
            ${subjectScores.map(subject => `<div class="student-test-score-item">
              <span class="student-test-score-subject">${escapeHtml(subject.subject_name || "")}</span>
              <strong>${escapeHtml(formatScore(subject.score))}<small> / ${escapeHtml(formatScore(subject.max_score))}点</small></strong>
            </div>`).join("")}
          </div>
          ${overall ? `<div class="student-test-overall-score"><span>総合</span><strong>${escapeHtml(formatScore(overall.score))}<small> / ${escapeHtml(formatScore(overall.max_score))}点</small></strong></div>` : ""}
        </div>`
      : "";

    return `

      <article
        class="student-test-card"
      >

        <div
          class="student-test-title"
        >

          ${escapeHtml(
            test.name ||
            ""
          )}

        </div>


        <div
          class="student-test-meta"
        >

          ${escapeHtml(
            [
              test.subject,
              test.grade,
              test.class_name
            ]
              .filter(Boolean)
              .join(
                " / "
              )
          )}

        </div>


        ${scoreHtml}

        <div class="student-test-status-line">
          ${test.results_published
            ? '<span class="student-test-status published">成績公開済み</span><span class="student-test-published-at">' + escapeHtml(publishedAt) + '</span>'
            : '<span class="student-test-status pending">答案受付済み・採点結果待ち</span>'}
        </div>

        <div class="student-test-actions">
          ${test.results_published
            ? '<a href="/student/tests/result.html?test=' + encodeURIComponent(test.id) + '" class="btn btn-primary">成績・採点済み答案を見る</a>'
            : test.has_uploaded_answer
              ? '<a href="/student/tests/answer.html?test=' + encodeURIComponent(test.id) + '" class="btn btn-primary">アップロード答案を確認</a>'
              : ''}
        </div>

      </article>

    `;

  }


  function formatScore(value) {
    if (value == null || value === "") return "—";
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString("ja-JP", { maximumFractionDigits: 1 }) : "—";
  }


  /* =======================================================
     ERROR
  ======================================================= */

  function showError(
    message
  ) {

    const container =
      document.getElementById(
        "testList"
      );


    if (!container) {

      return;

    }


    container.innerHTML = `

      <div
        class="empty-state"
        style="color:#b42318;"
      >

        ${escapeHtml(
          message
        )}

      </div>

    `;

  }


  /* =======================================================
     DATE
  ======================================================= */

  function formatDate(
    value
  ) {

    const date =
      new Date(
        value
      );


    if (
      Number.isNaN(
        date.getTime()
      )
    ) {

      return "";

    }


    return date.toLocaleString(
      "ja-JP"
    );

  }


  /* =======================================================
     ESCAPE
  ======================================================= */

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


  initialize();

})();
