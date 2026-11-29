
"use strict";

/* =========================================================
   生徒用テスト一覧

   公開済みテスト
   ---------------------------------------------------------
   results_published = true

   未公開テスト
   ---------------------------------------------------------
   一覧には出さない。

   生徒本人
   ---------------------------------------------------------
   requireStudent()で確定したstudentのみ使用。
========================================================= */


(function () {

  let student = null;

  let tests = [];
  let submissions = [];
  let answerRealtimeChannel = null;
  let answerRefreshTimer = null;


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
      subscribeToOwnAnswerUpdates();
      startAnswerStatusFallback();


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


  function subscribeToOwnAnswerUpdates() {
    if (!student?.id || answerRealtimeChannel) return;
    try {
      answerRealtimeChannel = supabaseClient
        .channel("student-answer-updates-" + student.id)
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "answer_sheets",
          filter: "student_id=eq." + student.id
        }, () => {
          loadTests(true).catch(error => {
            console.error("答案受付状況の自動更新に失敗しました。", error);
          });
        })
        .subscribe();
    } catch (error) {
      console.warn("リアルタイム更新を開始できませんでした。", error);
    }
  }


  function startAnswerStatusFallback() {
    if (answerRefreshTimer) return;
    answerRefreshTimer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      loadTests(true).catch(error => {
        console.error("答案受付状況の自動確認に失敗しました。", error);
      });
    }, 30000);

    window.addEventListener("pagehide", () => {
      if (answerRefreshTimer) window.clearInterval(answerRefreshTimer);
      answerRefreshTimer = null;
      if (answerRealtimeChannel) {
        supabaseClient.removeChannel(answerRealtimeChannel);
        answerRealtimeChannel = null;
      }
    }, { once: true });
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
      await supabaseClient
        .from(
          "student_published_tests"
        )
        .select(
          `
          id,
          name,
          subject,
          grade,
          class_name,
          max_score,
          results_published,
          results_published_at
          `
        )
        .eq(
          "results_published",
          true
        )
        .order(
          "results_published_at",
          {
            ascending:false
          }
        );


    if (error) {

      throw error;

    }


    tests =
      data || [];

    const {
      data: ownAnswers,
      error: ownAnswersError
    } = await supabaseClient
      .from("answer_sheets")
      .select(`
        id,
        test_id,
        status,
        created_at,
        tests (
          id,
          name,
          subject,
          grade,
          class_name,
          results_published,
          results_published_at
        )
      `)
      .in("status", ["matched", "marking", "marked", "published"])
      .order("created_at", { ascending: false });

    if (ownAnswersError) throw ownAnswersError;

    const latestByTest = new Map();
    for (const answer of (ownAnswers || [])) {
      if (!answer.tests || latestByTest.has(answer.test_id)) continue;
      latestByTest.set(answer.test_id, { ...answer.tests, answerStatus: answer.status, answerId: answer.id });
    }
    submissions = Array.from(latestByTest.values());

    renderTests();
    renderSubmissions();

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
     OWN ANSWER SUBMISSIONS
  ======================================================= */

  function renderSubmissions() {
    const container = document.getElementById("submissionList");
    if (!container) return;

    if (!submissions.length) {
      container.innerHTML = '<div class="empty-state">現在、受付済みの答案はありません。</div>';
      return;
    }

    container.innerHTML = submissions.map(test => {
      const statusText = test.results_published
        ? "成績公開済み"
        : test.answerStatus === "marked"
          ? "採点完了・公開待ち"
          : test.answerStatus === "marking"
            ? "採点中"
            : "答案受付済み・採点前";
      const action = test.results_published
        ? '<a class="btn btn-primary" href="/student/tests/result.html?test=' + encodeURIComponent(test.id) + '">成績を見る</a>'
        : '<a class="btn" href="/student/tests/answer.html?test=' + encodeURIComponent(test.id) + '">自分の答案を見る</a>';

      return `
        <article class="student-test-card">
          <div class="student-test-title">${escapeHtml(test.name || "")}</div>
          <div class="student-test-meta">${escapeHtml([test.subject, test.grade, test.class_name].filter(Boolean).join(" / "))}</div>
          <div class="student-test-status pending">${escapeHtml(statusText)}</div>
          <div class="student-test-actions">${action}</div>
        </article>
      `;
    }).join("");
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


        <div
          style="
            margin-top:8px;
            color:#666;
            font-size:12px;
          "
        >

          公開：
          ${escapeHtml(
            publishedAt
          )}

        </div>


        <div
          style="
            display:flex;
            gap:7px;
            flex-wrap:wrap;
            margin-top:12px;
          "
        >

          <a
            href="/student/tests/result?test=${encodeURIComponent(
              test.id
            )}"
            class="btn btn-primary"
          >
            成績を見る
          </a>


          <a
            href="/student/tests/answer?test=${encodeURIComponent(
              test.id
            )}"
            class="btn"
          >
            採点済み答案を見る
          </a>

        </div>

      </article>

    `;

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
