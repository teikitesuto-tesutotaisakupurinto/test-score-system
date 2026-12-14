
"use strict";

/* =========================================================
   生徒用 原本答案表示

   仕様
   ---------------------------------------------------------
   ・自分自身の答案だけ
   ・student_idはURLから取得しない
   ・採点済み記号を表示しない
   ・scoresを表示しない
   ・mark_objectsを表示しない
   ・アップロード時の原本ファイルを表示
   ・採点状態・成績公開状態に関係なく原本を表示

   注意
   ---------------------------------------------------------
   この画面では採点結果を絶対に表示しない。
========================================================= */


(function () {

  let student = null;

  let test = null;

  let answer = null;

  let pages = [];


  const params =
    new URLSearchParams(
      window.location.search
    );


  const testId =
    params.get(
      "test"
    );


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


      document.getElementById(
        "studentName"
      ).textContent =
        student.name ||
        auth.profile?.name ||
        "生徒";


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

      if (!testId) {

        showError(
          "テストが指定されていません。"
        );

        return;

      }


      const available =
        await loadTest();


      if (!available) {

        return;

      }


      await loadAnswer();


    } catch (error) {

      console.error(
        "student answer:",
        error
      );


      showError(
        error.message ||
        "答案を表示できませんでした。"
      );

    }

  }


  /* =======================================================
     TEST
  ======================================================= */

  async function loadTest() {

    const {
      data: visibleTests,
      error
    } = await supabaseClient.rpc("get_student_visible_tests");

    const data = (visibleTests || []).find(row => row.id === testId) || null;


    if (error) {

      throw error;

    }


    if (!data) {

      showError(
        "テストが見つかりません。"
      );

      return false;

    }


    test =
      data;


    document.getElementById(
      "testName"
    ).textContent =
      data.name ||
      ""; 

    // この答案ページは現在のテスト科目名を1つだけ表示する。
    // 複数科目のタブ切り替え機能は実装しない。
    const subjectTab = document.getElementById("answerSubjectTab");
    if (subjectTab) subjectTab.textContent = data.subject || "科目";


    // 公開済みでも採点済み答案へ遷移させず、アップロード時の原本を表示する。
    return true;

  }

  /* =======================================================
     ANSWER
  ======================================================= */

  async function loadAnswer() {

    const {
      data,
      error
    } =
      await supabaseClient
        .from(
          "answer_sheets"
        )
        .select(
          `
          id,
          student_id,
          status,
          original_file_path,
          created_at
          `
        )
        .eq(
          "test_id",
          testId
        )
        .eq(
          "student_id",
          student.id
        )
        .in(
          "status",
          ["matched", "marking", "marked", "published"]
        )
        .order(
          "created_at",
          {
            ascending:false
          }
        )
        .limit(
          1
        )
        .maybeSingle();


    if (error) {

      throw error;

    }


    if (!data) {

      renderNoAnswer();

      return;

    }


    answer =
      data;

    await loadPages();


    await renderPages();

  }


  /* =======================================================
     PAGES
  ======================================================= */

  async function loadPages() {

    const {
      data,
      error
    } =
      await supabaseClient
        .from(
          "answer_sheet_pages"
        )
        .select(
          `
          id,
          page_no,
          file_path,
          file_type,
          original_name,
          width_px,
          height_px
          `
        )
        .eq(
          "answer_sheet_id",
          answer.id
        )
        .order(
          "page_no",
          {
            ascending:true
          }
        );


    if (error) {

      throw error;

    }


    pages =
      data || [];

  }


  /* =======================================================
     RENDER
  ======================================================= */

  async function renderPages() {
    const container = document.getElementById("answerPages");
    if (!container) return;
    container.innerHTML = "";
    if (!answer?.original_file_path) { renderNoAnswer(); return; }
    container.appendChild(await createOriginalElement(answer.original_file_path));
  }

  async function createOriginalElement(path) {
    const wrapper = document.createElement("section");
    wrapper.className = "student-answer-page original-answer-page";
    const title = document.createElement("div");
    title.className = "student-answer-page-title";
    title.textContent = "アップロード時の原本答案";
    wrapper.appendChild(title);
    try {
      const { data, error } = await supabaseClient.storage.from("test-files").createSignedUrl(path, 3600);
      if (error || !data?.signedUrl) throw new Error("原本答案を取得できませんでした。");
      const extension = String(path).split("?")[0].split(".").pop().toLowerCase();
      if (extension === "pdf") {
        const frame = document.createElement("iframe");
        frame.src = data.signedUrl + "#toolbar=1&navpanes=0&view=FitH";
        frame.title = "原本答案PDF";
        frame.loading = "lazy";
        frame.style.cssText = "display:block;width:100%;height:min(82vh,1100px);min-height:620px;border:1px solid #dbe3ec;border-radius:6px;background:#fff";
        wrapper.appendChild(frame);
      } else {
        const image = document.createElement("img");
        image.className = "student-answer-image";
        image.src = data.signedUrl;
        image.alt = "アップロード時の原本答案";
        image.loading = "lazy";
        image.decoding = "async";
        wrapper.appendChild(image);
      }
    } catch (error) {
      const message = document.createElement("div");
      message.className = "empty-state";
      message.style.color = "#b42318";
      message.textContent = error.message || "原本答案を表示できませんでした。";
      wrapper.appendChild(message);
    }
    return wrapper;
  }

  function renderNoAnswer() {

    const container =
      document.getElementById(
        "answerPages"
      );


    if (!container) {

      return;

    }


    container.innerHTML = `

      <div class="empty-state">

        このテストの答案はありません。

      </div>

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
        "answerPages"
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
