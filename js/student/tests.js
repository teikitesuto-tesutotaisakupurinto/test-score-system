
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


        <div class="student-test-status-line">
          ${test.results_published
            ? '<span class="student-test-status published">成績公開済み</span><span class="student-test-published-at">' + escapeHtml(publishedAt) + '</span>'
            : '<span class="student-test-status pending">結果公開待ち</span>'}
        </div>

        ${test.results_published
          ? '<div class="student-test-actions"><a href="/student/tests/result.html?test=' + encodeURIComponent(test.id) + '" class="btn btn-primary">成績・答案を見る</a></div>'
          : ''}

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
