
"use strict";

/* =========================================================
   デジタル採点

   新仕様
   ---------------------------------------------------------
   テスト
      ↓
   1設問
      ↓
   全答案を一括表示
      ↓
   L / K / 数字
      ↓
   保存
      ↓
   次の答案へ自動移動

   採点画面では
   ---------------------------------------------------------
   ・生徒名を表示しない
   ・生徒番号を表示しない
   ・答案を選択させない
   ・設問を選択させない
   ・大問を表示しない

   採点対象
   ---------------------------------------------------------
   layout_boxes.box_type = answer

   除外
   ---------------------------------------------------------
   QR
   氏名
   合計
   小計
========================================================= */


/* =========================================================
   STATE
========================================================= */

let DB = null;

let teacherUserId = null;

let testId = null;
let subjectId = null;
let subjectQueue = [];
let sharedMarkingEnabled = false;


let test = null;

let answers = [];

let questions = [];

let scores = [];

let marks = [];

let regions = new Map();

let pages = new Map();
let templatePages = new Map();
let modelPages = new Map();
const originalAnswerImageCache = new Map();
let studentsById = new Map();

let questionIndex = 0;

let activeAnswerIndex = 0;
let answerPageIndex = 0;
let answerPageCapacity = 1;
let selectedMarkType = null;

let numericBuffer = "";

let saving = false;
let finalizing = false;
let finalized = false;


/* =========================================================
   DOM
========================================================= */

const $ = id =>
  document.getElementById(id);


const statusElement =
  $("status");


const answerTableWrap =
  $("answerTableWrap");


const questionTitleElement =
  $("questionTitle");


const questionMetaElement =
  $("questionMeta");


const previousButton =
  $("previousButton");


const nextButton =
  $("nextButton");


const refreshButton =
  $("refreshButton");


const progressBar =
  $("progressBar");


const progressText =
  $("progressText");


const completeElement =
  $("complete");


/* =========================================================
   INIT
========================================================= */

document.addEventListener(
  "DOMContentLoaded",
  initialize
);


async function initialize() {

  try {

    DB = window.supabaseClient || window.SB || null;
    registerMarkingServiceWorker();
    const params = new URLSearchParams(location.search);
    testId = params.get("test");
    subjectId = params.get("subject");
    if (!testId) throw new Error("テストIDがありません。");
    if (!navigator.onLine) {
      const session = typeof getSession === "function" ? await getSession().catch(()=>null) : null;
      if (!session?.user?.id) throw new Error("オフライン採点には、オンラインでログイン済みの先生セッションが必要です。");
      if (!subjectId || subjectId === "all") {
        const saved = await offlineGetAll("session");
        const candidates = saved.map(row=>row.snapshot).filter(snap=>snap?.testId===testId&&snap.teacherUserId===session.user.id);
        candidates.sort((a,b)=>(a.savedAt||0)-(b.savedAt||0));
        if (!candidates.length) throw new Error("このテストのオフライン用データがありません。オンラインで事前準備を完了してください。");
        subjectId = candidates[0].subjectId;
      }
      const saved = await offlineGet("session","marking:"+testId+":"+subjectId);
      if (!saved?.snapshot || saved.snapshot.teacherUserId !== session.user.id) throw new Error("この先生アカウント用のオフライン採点データがありません。オンラインで事前準備してください。");
      teacherUserId=session.user.id;
      releaseAuthGate();
      setupEvents();setupMarkToolbar();setupNavigationLinks();
      await restoreOfflineSessionSnapshot();
      return;
    }
    if (!DB) throw new Error("Supabase Clientが初期化されていません。");
    if (!testId) throw new Error("テストIDがありません。");
    if (subjectId === "all") {
      const { data: subjects, error: subjectError } = await DB.from("test_subjects")
        .select("id,subject_name,sort_order").eq("test_id", testId).order("sort_order", { ascending: true });
      if (subjectError) throw subjectError;
      subjectQueue = (subjects || []).map(row => row.id).filter(Boolean);
      if (!subjectQueue.length) throw new Error("このテストに教科が登録されていません。");
      subjectId = subjectQueue[0];
    } else {
      subjectQueue = params.get("subjectQueue") ? params.get("subjectQueue").split(",").filter(Boolean) : (subjectId ? [subjectId] : []);
      if (!subjectId) {
        const { data: subjects, error: subjectError } = await DB.from("test_subjects").select("id").eq("test_id", testId).order("sort_order", { ascending: true });
        if (subjectError) throw subjectError;
        subjectQueue = (subjects || []).map(row => row.id).filter(Boolean);
        subjectId = subjectQueue[0] || null;
      }
    }
    if (!subjectId) throw new Error("採点対象の教科がありません。");



    if (!testId) {

      throw new Error(
        "テストIDがありません。"
      );

    }


    const auth =
      await requireRole(
        "teacher"
      );


    if (!auth) {

      return;

    }

    teacherUserId = auth.user?.id || null;
    if (!teacherUserId) {
      throw new Error("採点者のユーザーIDを取得できません。再ログインしてください。");
    }


    const teacherName =
      $("teacherName");


    if (teacherName) {

      teacherName.textContent =
        auth.profile?.name ||
        "先生";

    }


    setupEvents();
    const reviewButton=$("sharedReviewButton");
    if(reviewButton)reviewButton.addEventListener("click",()=>location.href="/teacher/marking/review?test="+encodeURIComponent(testId));

    setupMarkToolbar();

    setupNavigationLinks();


    await loadEverything();
    if($("sharedReviewButton"))$("sharedReviewButton").hidden=!sharedMarkingEnabled;
    await syncOfflineMarks();


  } catch (error) {

    console.error(
      "marking initialize:",
      error
    );


    showFatal(
      error.message ||
      "採点画面を起動できませんでした。"
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {

  previousButton?.addEventListener(
    "click",
    async () => {

      if (
        questionIndex <=
        0
      ) {

        return;

      }


      questionIndex--;

      activeAnswerIndex =
        0;

      clearKeyboard();

      await renderQuestion();

    }
  );


  nextButton?.addEventListener(
    "click",
    async () => {

      if (
        questionIndex >=
        questions.length - 1
      ) {

        if (sharedMarkingEnabled && !navigator.onLine) {
          setStatus("オフライン中は担当問題の確定・次の担当問題の取得はできません。採点内容は端末に保存されています。",true);
          return;
        }
        if (sharedMarkingEnabled) {
          try {
            await advanceSharedMarkingQuestion();
          } catch (error) {
            setStatus(error.message || "二重確認後の担当問題へ進めませんでした。", true);
          }
          return;
        }

        if (isAllMarked()) {
          const currentSubjectIndex = subjectQueue.indexOf(subjectId);
          const nextSubjectId = currentSubjectIndex >= 0 ? subjectQueue[currentSubjectIndex + 1] : null;
          if (nextSubjectId) {
            setStatus("この教科の採点が完了しました。次の教科へ自動で進みます。");
            location.replace("/teacher/marking/mark?test=" + encodeURIComponent(testId) +
              "&subject=" + encodeURIComponent(nextSubjectId) +
              "&subjectQueue=" + encodeURIComponent(subjectQueue.join(",")));
            return;
          }
          completeElement?.classList.add("show");
          setStatus("全教科・全答案・全設問の採点が完了しました。");
        } else {

          setStatus(
            "未採点の答案があります。",
            true
          );

        }


        return;

      }


      questionIndex++;

      activeAnswerIndex =
        0;

      clearKeyboard();

      await renderQuestion();

    }
  );


  $("finalizeButton")?.addEventListener("click", finalizeAnswerStatuses);

  refreshButton?.addEventListener(
    "click",
    async () => {

      try {

        await loadEverything();

      } catch (error) {

        showFatal(
          error.message ||
          "更新できませんでした。"
        );

      }

    }
  );


  answerTableWrap?.addEventListener("click", async event => {
    if (event.target.closest("#retrySharedQuestions")) {
      const button = event.target.closest("#retrySharedQuestions");
      button.disabled = true;
      button.textContent = "確認中...";
      try {
        await loadEverything();
      } catch (error) {
        showFatal(error.message || "問題を再確認できませんでした。");
      }
      return;
    }
    const answerStep=event.target.closest("[data-answer-step]");
    if(answerStep){
      const nextIndex=activeAnswerIndex+Number(answerStep.dataset.answerStep);
      if(nextIndex>=0&&nextIndex<answers.length){activeAnswerIndex=nextIndex;await renderQuestion();}
      return;
    }
    const pageButton = event.target.closest("[data-answer-page]");
    if (pageButton) {
      const nextPage = Number(pageButton.dataset.answerPage);
      if (Number.isInteger(nextPage) && nextPage >= 0 && nextPage < getAnswerPageCount()) {
        answerPageIndex = nextPage;
        activeAnswerIndex = firstUnmarkedIndexOnPage(answerPageIndex);
        await renderQuestion();
      }
      return;
    }
    const bulkButton = event.target.closest("[data-bulk-mark]");
    if (bulkButton) await applyBulkMark(bulkButton.dataset.bulkMark);
  });
  let lastCapacity = answerPageCapacity;
  window.addEventListener("resize", () => {
    if (saving || !questions[questionIndex]) return;
    const capacity = calculateAnswerPageCapacity(questions[questionIndex]);
    if (capacity !== lastCapacity) {
      lastCapacity = capacity;
      answerPageCapacity = capacity;
      answerPageIndex = Math.floor(activeAnswerIndex / answerPageCapacity);
      renderQuestion();
    }
  });
  answerTableWrap?.addEventListener("change", event => {
    if (event.target.matches(".answer-select")) event.target.closest(".answer-card")?.classList.toggle("selected", event.target.checked);
    if (event.target.matches("[data-select-page]")) answerTableWrap.querySelectorAll(".answer-select").forEach(input => { input.checked = event.target.checked; input.closest(".answer-card")?.classList.toggle("selected", event.target.checked); });
  });
  document.addEventListener("keydown", handleKeyboard);


  $("logoutButton")
    ?.addEventListener(
      "click",
      async () => {

        await logout();

      }
    );

}


/* =========================================================
   LINKS
========================================================= */

function setupNavigationLinks() {
  const queueQuery = subjectQueue.length > 1 ? `&subjectQueue=${encodeURIComponent(subjectQueue.join(","))}` : "";
  const testQuery = `?test=${encodeURIComponent(testId)}&subject=${encodeURIComponent(subjectId)}${queueQuery}`;
  const points = $("pointsButton");
  const layout = $("layoutButton");

  if (points) points.href = `/teacher/tests/points${testQuery}`;
  if (layout) layout.href = `/teacher/tests/layout${testQuery}`;
}


/* =========================================================
   TOOLBAR
========================================================= */

function setupMarkToolbar() {
  const applyScoreTypography = () => {
    const family = $("scoreFontFamily")?.value || "sans-serif";
    const size = Number($("scoreFontSize")?.value) || 18;
    document.documentElement.style.setProperty("--score-font-family", family);
    document.documentElement.style.setProperty("--score-font-size", size + "px");
  };
  $("scoreFontFamily")?.addEventListener("change", applyScoreTypography);
  $("scoreFontSize")?.addEventListener("change", applyScoreTypography);
  applyScoreTypography();

  document
    .querySelectorAll(
      "#markToolbar [data-mark]"
    )
    .forEach(
      button => {

        button.addEventListener(
          "click",
          () => {

            selectedMarkType =
              button.dataset.mark ||
              null;


            document
              .querySelectorAll(
                "#markToolbar [data-mark]"
              )
              .forEach(
                item => {

                  item.classList.toggle(
                    "active",
                    item ===
                      button
                  );

                }
              );


            setStatus(
              `${markLabel(
                selectedMarkType
              )}を選択しました。答案をクリックして配置できます。`
            );

          }
        );

      }
    );

}



function renderNoQuestionsState() {
  const hide = selector => {
    const element = document.querySelector(selector);
    if (element) element.hidden = true;
  };
  hide("#progress");
  hide("#markToolbar");
  hide(".toolbar");
  hide(".question-header");
  hide("#complete");
  if (answerTableWrap) {
    answerTableWrap.hidden = false;
    answerTableWrap.style.cssText = "flex:1 1 auto;min-height:0;height:auto;display:flex;align-items:center;justify-content:center;overflow:auto;background:#fff;border:0;padding:0";
  }
  return '<div class="no-marking-questions" role="status" aria-live="polite" style="width:100%;height:100%;min-height:300px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;text-align:center">' +
    '<span class="material-symbols-rounded" aria-hidden="true" style="font-size:72px;color:#64748b;line-height:1">hourglass_top</span>' +
    '<div style="font-size:22px;font-weight:700;color:#263746">現在、担当問題はありません</div>' +
    '<button type="button" id="retrySharedQuestions" style="border:0;border-radius:8px;padding:11px 20px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer">問題を再確認</button>' +
  '</div>';
}
/* =========================================================
   LOAD EVERYTHING
========================================================= */

async function loadEverything() {
  if(!navigator.onLine){await restoreOfflineSessionSnapshot();return;}
  setStatus("採点データを読み込んでいます...");
  await loadTest();

  // 答案一覧と設問枠は互いに独立しているため同時取得する。
  await Promise.all([
    loadAnswers(),
    loadQuestions()
  ]);

  // 取得済み答案IDを使う後続データも並列化し、待ち時間を短縮する。
  if (!questions.length && sharedMarkingEnabled) {
    setStatus("");
    answerTableWrap.innerHTML = renderNoQuestionsState();
    return;
  }
  await Promise.all([
    loadScores(),
    loadMarks(),
    loadPages(),
    loadReferencePages()
  ]);

  // 旧答案も初回だけ事前クロップし、以後の設問切替では原本を読み直さない。
  await prepareMissingAnswerCrops();
  await loadRegions();



  if (!answers.length) {

    throw new Error(
      "採点対象の答案がありません。"
    );

  }


  if (!questions.length) {

    throw new Error(
      "採点対象の解答欄がありません。枠設定で解答欄を登録してください。"
    );

  }


  questionIndex =
    Math.min(
      questionIndex,
      questions.length - 1
    );


  activeAnswerIndex = 0;
  answerPageIndex = 0;
  await renderQuestion();


  const noPointCount = questions.filter(question => !(Number(question.points) > 0)).length;
  setStatus(noPointCount
    ? `配点未設定の解答欄が${noPointCount}件あります。配点設定で点数を登録してから採点してください。`
    : `${test.name || "テスト"} の採点です。`,
    noPointCount > 0
  );

  // 前回の採点完了後に画面を開き直した場合も、成績処理を自動で再確認する。
  if (!sharedMarkingEnabled && isAllMarked() && !finalized) await finalizeAnswerStatuses();
  // 集計・確定処理とは分離し、採点画面と必要画像だけを端末へ事前保存する。
  if(navigator.onLine){
    try{await saveOfflineSessionSnapshot();}
    catch(cacheError){console.warn("オフライン事前保存が未完了:",cacheError);setStatus(cacheError.message||"オフライン用データの保存に失敗しました。",true);}
  }
}


async function advanceSharedMarkingQuestion() {
  if (!sharedMarkingEnabled || !questions.length) return false;
  const current = questions[questionIndex];
  if (!current || !isQuestionMarked(current)) return false;
  const { data: completed, error: completeError } = await DB.rpc(
    "complete_shared_marking_question",
    { p_test_id: testId, p_layout_box_id: current.id }
  );
  if (completeError) throw completeError;
  if (!completed) { setStatus("一次採点は終了しています。二重確認が終わるまで次の担当問題には進めません。"); return false; }
  await loadQuestions();
  if (!questions.length) {
    // 共有採点では自分の担当が一時的に空になっても、テスト全体の完了とは扱わない。
    setStatus("現在、担当できる問題を確認しています。");
    completeElement?.classList.remove("show");
    answerTableWrap.innerHTML = renderNoQuestionsState();
    return true;
  }
  questionIndex = 0;
  activeAnswerIndex = 0;
  answerPageIndex = 0;
  await renderQuestion();
  setStatus("次の担当問題「" + questions[0].label + "」が自動で割り当てられました。");
  return true;
}

/* =========================================================
   TEST
========================================================= */

async function loadTest() {

  const {
    data,
    error
  } =
    await DB
      .from(
        "tests"
      )
      .select(
        `
        id,
        name,
        subject,
        grade,
        class_name,
        shared_marking_enabled
        `
      )
      .eq(
        "id",
        testId
      )
      .maybeSingle();


  if (error) {

    throw error;

  }


  if (!data) {

    throw new Error(
      "テストが見つかりません。"
    );

  }


  test = data;
  sharedMarkingEnabled = data.shared_marking_enabled === true;
}


/* =========================================================
   ANSWERS
========================================================= */

async function fetchAllMarkingRows(buildQuery, pageSize = 1000) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

async function loadAnswers() {
  const data = await fetchAllMarkingRows(() => DB
    .from("answer_sheets")
    .select("id,test_id,student_id,status,created_at,original_file_path,page_count")
    .eq("test_id", testId)
    .eq("subject_id", subjectId)
    .not("student_id", "is", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false }));

  // 状態で先に絞らず、全状態から生徒ごとの最新答案を確定する。
  // 最新が未紐付け相当・公開済み等なら、過去答案を復活させない。
  const latestByStudent = new Map();
  data.forEach(answer => {
    if (answer.student_id && !latestByStudent.has(answer.student_id)) {
      latestByStudent.set(answer.student_id, answer);
    }
  });
  answers = [...latestByStudent.values()]
    .filter(answer => ["matched", "marking", "marked"].includes(answer.status))
    .sort((a, b) => String(a.student_id).localeCompare(String(b.student_id), "ja"));

  const studentIds = [...latestByStudent.keys()];
  studentsById = new Map();
  for (let start = 0; start < studentIds.length; start += 300) {
    const chunk = studentIds.slice(start, start + 300);
    const { data: students, error } = await DB.from("students")
      .select("id,student_no,name,grade,class_name").in("id", chunk);
    if (error) throw error;
    (students || []).forEach(student => studentsById.set(student.id, student));
  }
  answers.sort((a, b) => {
    const sa = studentsById.get(a.student_id);
    const sb = studentsById.get(b.student_id);
    return String(sa?.student_no || a.student_id).localeCompare(String(sb?.student_no || b.student_id), "ja", { numeric: true });
  });
}


/* =========================================================
   QUESTIONS
========================================================= */

function sortQuestionReadingOrder(items) {
  const result = [];
  const pageNos = [...new Set(items.map(item => Number(item.page_no) || 1))].sort((a,b) => a-b);
  for (const pageNo of pageNos) {
    const pageItems = items.filter(item => (Number(item.page_no) || 1) === pageNo).slice().sort((a,b) =>
      (Number(a.y)||0)-(Number(b.y)||0) || (Number(a.x)||0)-(Number(b.x)||0)
    );
    const rows = [];
    for (const item of pageItems) {
      const y = Number(item.y)||0, h = Math.max(1,Number(item.height)||1);
      let row = rows.find(candidate => Math.abs(y-candidate.anchorY) <= Math.max(3,Math.min(h,candidate.minHeight)*0.35));
      if (!row) { row={anchorY:y,minHeight:h,items:[]}; rows.push(row); }
      row.minHeight=Math.min(row.minHeight,h);
      row.items.push(item);
    }
    rows.sort((a,b)=>a.anchorY-b.anchorY);
    rows.forEach(row=>result.push(...row.items.sort((a,b)=>(Number(a.x)||0)-(Number(b.x)||0))));
  }
  return result;
}

async function loadQuestions() {

  const data = await fetchAllMarkingRows(() => DB.from("layout_boxes")
    .select("id,page_no,box_type,box_role,label,x,y,width,height,question_id,points,parent_box_id,major_no,subtotal_group,sort_order")
    .eq("test_id", testId)
    .eq("subject_id", subjectId)
    .eq("box_type", "answer")
    .order("page_no", { ascending: true })
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true }));


  const excluded =
    new Set([
      "QR",
      "氏名",
      "生徒番号",
      "合計",
      "小計"
    ]);


  const orderedQuestionBoxes = sortQuestionReadingOrder((data || []).filter(box => {
    // 大問枠・小計枠・合計枠は採点対象から除外し、解答欄だけを扱う。
    const role = String(box.box_role || "answer").trim();
    const label = String(box.label || "").trim();
    return ["answer", "minor"].includes(role) && !excluded.has(label) && true;
  }));

  questions =
    orderedQuestionBoxes
      .map(
        (
          box,
          index
        ) => ({

          id:
            box.id,

          label:
            box.label ||
            `問${index + 1}`,

          pageNo:
            Number(
              box.page_no
            ) || 1,

          x:
            Number(
              box.x
            ) || 0,

          y:
            Number(
              box.y
            ) || 0,

          width:
            Number(
              box.width
            ) || 1,

          height:
            Number(
              box.height
            ) || 1,

          points: readPoints(box.points),

          questionId:
            box.question_id ||
            null,

          parentBoxId: box.parent_box_id || null,
          boxRole: box.box_role || "answer",
          majorNo: box.major_no ?? null,
          subtotalGroup: box.subtotal_group ?? null,

          sortOrder:
            Number(
              box.sort_order
            ) || 0

        })
      );


  if (sharedMarkingEnabled) {
    const { data: assignedId, error: assignError } = await DB.rpc(
      "claim_shared_marking_question",
      { p_test_id: testId, p_subject_id: subjectId }
    );
    if (assignError) throw assignError;
    questions = assignedId ? questions.filter(question => question.id === assignedId) : [];
  }
  if (!questions.length) return;
}


/* =========================================================
   SCORES
========================================================= */

async function loadScores() {

  scores =
    [];


  const ids =
    answers.map(
      answer =>
        answer.id
    );


  if (!ids.length) {

    return;

  }


  const chunkSize =
    300;


  for (
    let start = 0;
    start <
    ids.length;
    start +=
      chunkSize
  ) {

    const chunk =
      ids.slice(
        start,
        start +
          chunkSize
      );


    const data = await fetchAllMarkingRows(() => DB.from("canonical_answer_scores")
      .select("score_id,answer_sheet_id,layout_box_id,question_id,score,status,marked_at")
      .in("answer_sheet_id", chunk)
      .order("answer_sheet_id", { ascending: true })
      .order("layout_box_id", { ascending: true }));

    scores.push(...data.map(row => ({ ...row, id: row.score_id })));

  }

}


/* =========================================================
   MARKS
========================================================= */

async function loadMarks() {

  marks =
    [];


  const ids =
    answers.map(
      answer =>
        answer.id
    );


  if (!ids.length) {

    return;

  }


  const chunkSize =
    300;


  for (
    let start = 0;
    start <
    ids.length;
    start +=
      chunkSize
  ) {

    const chunk =
      ids.slice(
        start,
        start +
          chunkSize
      );


    const data = await fetchAllMarkingRows(() => DB.from("mark_objects")
      .select("id,answer_sheet_id,layout_box_id,question_id,object_type,text_value,color,font_size,font_family,stroke_width,x,y,width,height,points,created_at")
      .in("answer_sheet_id", chunk)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }));

    marks.push(...data);

  }

}


/* =========================================================
   PAGES
========================================================= */

async function loadPages() {

  pages =
    new Map();


  const ids =
    answers.map(
      answer =>
        answer.id
    );


  if (!ids.length) {

    return;

  }


  const chunkSize =
    300;


  for (
    let start = 0;
    start <
    ids.length;
    start +=
      chunkSize
  ) {

    const chunk =
      ids.slice(
        start,
        start +
          chunkSize
      );


    const data = await fetchAllMarkingRows(() => DB.from("answer_sheet_pages")
      .select("answer_sheet_id,page_no,file_path,width_px,height_px")
      .in("answer_sheet_id", chunk)
      .order("answer_sheet_id", { ascending: true })
      .order("page_no", { ascending: true }));

    (
      data ||
      []
    ).forEach(
      page => {

        if (
          !pages.has(
            page.answer_sheet_id
          )
        ) {

          pages.set(
            page.answer_sheet_id,
            []
          );

        }


        pages
          .get(
            page.answer_sheet_id
          )
          .push(
            page
          );

      }
    );

  }

  // answer_sheet_pages がRLS・旧データ・登録処理の不整合で空でも、
  // アップロード規約に従った原本ページ画像がStorageに残っていれば復旧する。
  for (const answer of answers) {
    if (pages.has(answer.id) && pages.get(answer.id).length) continue;
    const count = Math.max(0, Number(answer.page_count) || 0);
    if (!count) continue;
    const fallbackPages = [];
    for (let pageNo = 1; pageNo <= count; pageNo++) {
      fallbackPages.push({
        answer_sheet_id: answer.id,
        page_no: pageNo,
        file_path: `${testId}/${answer.id}/page-${String(pageNo).padStart(3, "0")}.png`,
        width_px: null,
        height_px: null,
        fallback_path: true
      });
    }
    pages.set(answer.id, fallbackPages);
  }

}


async function loadReferencePages() {
  templatePages = new Map();
  modelPages = new Map();

  const { data: templates, error: templateError } = await DB
    .from("test_pages")
    .select("page_no,width_px,height_px")
    .eq("test_id", testId);
  if (templateError) throw templateError;
  (templates || []).forEach(page => templatePages.set(Number(page.page_no), page));

  // 模範解答はテスト単位ではなく、選択中の教科単位で取得する。
  // 複数教科テストで別教科の同じページ番号に上書きされるのを防ぐ。
  const { data: models, error: modelError } = await DB
    .from("test_model_pages")
    .select("page_no,file_path,width_px,height_px,original_name,subject_id")
    .eq("test_id", testId)
    .eq("subject_id", subjectId)
    .order("page_no", { ascending: true });
  if (modelError) throw modelError;

  // 新形式が空の場合は、旧形式の模範解答メタデータも確認する。
  // 旧形式は教科IDを持たないため、同一テスト内のページ番号でのみ参照する。
  let modelRows = (models || []).map(page => ({ ...page, storage_bucket: "test-files" }));
  if (!modelRows.length) {
    const { data: legacyModels, error: legacyError } = await DB
      .from("model_answer_pages")
      .select("page_no,image_path,width_px,height_px,original_name")
      .eq("test_id", testId)
      .order("page_no", { ascending: true });
    if (legacyError) {
      console.warn("旧形式の模範解答データも確認できませんでした。", legacyError);
    } else {
      modelRows = (legacyModels || []).map(page => ({ ...page, file_path: page.image_path, subject_id: subjectId, storage_bucket: "model-answers" }));
    }
  }

  // 実際に解答・解説PDFとして登録されたページは test_pages に保存される。
  // このテストでは original_name が「解答解説.pdf」のページ画像がここにある。
  if (!modelRows.length) {
    const { data: answerGuidePages, error: answerGuideError } = await DB
      .from("test_pages")
      .select("page_no,image_path,width_px,height_px,original_name,subject_id")
      .eq("test_id", testId)
      .eq("subject_id", subjectId)
      .order("page_no", { ascending: true });
    if (answerGuideError) {
      console.warn("解答・解説ページを取得できませんでした。", answerGuideError);
    } else {
      modelRows = (answerGuidePages || [])
        .filter(page => page.image_path)
        .map(page => ({
          ...page,
          file_path: page.image_path,
          storage_bucket: "test-files"
        }));
    }
  }

  const pathsByBucket = new Map();
  modelRows.forEach(page => {
    if (!page.file_path) return;
    const bucket = page.storage_bucket || "test-files";
    if (!pathsByBucket.has(bucket)) pathsByBucket.set(bucket, []);
    pathsByBucket.get(bucket).push(page.file_path);
  });
  const signedByKey = new Map();
  for (const [bucket, paths] of pathsByBucket) {
    for (let start = 0; start < paths.length; start += 100) {
      const chunk = paths.slice(start, start + 100);
      const { data, error } = await DB.storage.from(bucket).createSignedUrls(chunk, 1800);
      if (error) { console.warn("模範解答の署名付きURLを取得できませんでした。", { bucket, error }); continue; }
      (data || []).forEach(item => signedByKey.set(bucket + ":" + item.path, item.signedUrl));
    }
  }
  await Promise.all(modelRows.map(async page => {
    const bucket = page.storage_bucket || "test-files";
    page.signedUrl = signedByKey.get(bucket + ":" + page.file_path) || null;
    page.subject_id = subjectId;
    try {
      if (!page.signedUrl) throw new Error("模範解答画像のURLを取得できませんでした。");
      const image = new Image();
      image.decoding = "async";
      image.loading = "eager";
      image.src = page.signedUrl;
      image.alt = "模範解答";
      await waitForMarkingImage(image);
      page.preloadedImage = image;
    } catch (error) {
      page.loadError = error.message || "模範解答画像を読み込めませんでした。";
      console.warn("模範解答ページの読み込み失敗:", { subjectId, pageNo: page.page_no, bucket, error });
    }
    modelPages.set(subjectId + ":" + Number(page.page_no), page);
  }));
}


/* =========================================================
   REGIONS
========================================================= */

async function prepareMissingAnswerCrops() {
  const answerIds = answers.map(answer => answer.id);
  if (!answerIds.length || !questions.length) return;
  const existing = new Set();
  const staleRows = [];
  const questionById = new Map(questions.map(question => [question.id, question]));
  const pageByAnswerAndNo = new Map();
  for (const [answerId, answerPages] of pages) {
    answerPages.forEach(page => pageByAnswerAndNo.set(`${answerId}:${Number(page.page_no)}`, page));
  }
  for (let start = 0; start < answerIds.length; start += 300) {
    const chunk = answerIds.slice(start, start + 300);
    const data = await fetchAllMarkingRows(() => DB.from("answer_regions")
      .select("id,answer_sheet_id,layout_box_id,image_path,x,y,width,height")
      .in("answer_sheet_id", chunk));
    (data || []).forEach(row => {
      const question = questionById.get(row.layout_box_id);
      const page = pageByAnswerAndNo.get(`${row.answer_sheet_id}:${Number(question?.pageNo)}`);
      const template = question ? templatePages.get(Number(question.pageNo)) : null;
      const templateWidth = Number(template?.width_px) || Number(page?.width_px);
      const templateHeight = Number(template?.height_px) || Number(page?.height_px);
      const imageWidth = Number(page?.width_px) || templateWidth;
      const imageHeight = Number(page?.height_px) || templateHeight;
      let expected = null;
      if (question && page && templateWidth > 0 && templateHeight > 0 && imageWidth > 0 && imageHeight > 0) {
        try { expected = mapTemplateRectToImage(question, templateWidth, templateHeight, imageWidth, imageHeight); }
        catch (_) { expected = null; }
      }
      const sameGeometry = !!expected &&
        Math.abs(Number(row.x) - expected.x) < 1 &&
        Math.abs(Number(row.y) - expected.y) < 1 &&
        Math.abs(Number(row.width) - expected.width) < 1 &&
        Math.abs(Number(row.height) - expected.height) < 1;
      if (row.image_path && sameGeometry) existing.add(`${row.answer_sheet_id}:${row.layout_box_id}`);
      else staleRows.push(row);
    });
  }
  if (staleRows.length) {
    const staleIds = staleRows.map(row => row.id).filter(Boolean);
    const stalePaths = staleRows.map(row => row.image_path).filter(Boolean);
    if (staleIds.length) {
      const { error } = await DB.from("answer_regions").delete().in("id", staleIds);
      if (error) throw error;
    }
    if (stalePaths.length) {
      const { error } = await DB.storage.from("student-answers").remove(stalePaths);
      if (error) console.warn("古い答案クロップ画像を整理できませんでした。", error);
    }
  }

  const missingByAnswer = new Map();
  for (const answer of answers) {
    const missing = questions.filter(question =>
      !existing.has(`${answer.id}:${question.id}`) &&
      (pages.get(answer.id) || []).some(page => Number(page.page_no) === Number(question.pageNo))
    );
    if (missing.length) missingByAnswer.set(answer.id, missing);
  }
  if (!missingByAnswer.size) return;

  setStatus("既存答案のクロップ画像を初回準備しています...");
  const newRows = [];
  const uploadedPaths = [];
  try {
    for (const [answerId, missingQuestions] of missingByAnswer) {
      const pageCache = new Map();
      for (const question of missingQuestions) {
        const page = (pages.get(answerId) || []).find(item => Number(item.page_no) === Number(question.pageNo));
        if (!page) continue;
        try {
          let source = pageCache.get(Number(page.page_no));
          if (!source) {
            const { data, error } = await DB.storage.from("test-files").download(page.file_path);
            if (error || !data) throw error || new Error("答案ページを取得できません。");
            const bitmap = await createImageBitmap(data);
            source = { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
            pageCache.set(Number(page.page_no), source);
          }
          const rect = mapTemplateRectToImage(question,
            Number(templatePages.get(Number(question.pageNo))?.width_px) || Number(page.width_px) || source.width,
            Number(templatePages.get(Number(question.pageNo))?.height_px) || Number(page.height_px) || source.height,
            source.width, source.height);
          const sx = Math.max(0, Math.floor(rect.x)), sy = Math.max(0, Math.floor(rect.y));
          const sw = Math.max(1, Math.min(source.width - sx, Math.ceil(rect.width)));
          const sh = Math.max(1, Math.min(source.height - sy, Math.ceil(rect.height)));
          if (sx >= source.width || sy >= source.height || sw < 2 || sh < 2) throw new Error("枠が答案画像の範囲外です。");
          const canvas = document.createElement("canvas");
          canvas.width = sw; canvas.height = sh;
          const context = canvas.getContext("2d", { alpha: false });
          if (!context) throw new Error("クロップ画像を作成できません。");
          context.fillStyle = "#fff"; context.fillRect(0, 0, sw, sh);
          context.drawImage(source.source, sx, sy, sw, sh, 0, 0, sw, sh);
          let blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.88));
          if (!blob || !blob.size) blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
          if (!blob || !blob.size) throw new Error("クロップ画像を書き出せません。");
          const extension = blob.type === "image/webp" ? "webp" : "png";
          const path = [testId, answerId, "crops", question.id + "." + extension].join("/");
          const { error: uploadError } = await DB.storage.from("student-answers").upload(path, blob, {
            contentType: blob.type || "image/png", cacheControl: "31536000", upsert: true
          });
          if (uploadError) throw uploadError;
          await syncGoogleDriveFile("student-answers", path);
          uploadedPaths.push(path);
          newRows.push({
            answer_sheet_id: answerId, layout_box_id: question.id,
            question_id: question.questionId || null, page_no: Number(question.pageNo),
            image_path: path, x: rect.x, y: rect.y, width: rect.width, height: rect.height
          });
        } catch (error) {
          console.warn("既存答案のクロップを準備できませんでした。", { answerId, questionId: question.id, error });
        }
      }
      pageCache.forEach(source => source.close());
    }
    if (newRows.length) {
      const { error } = await DB.from("answer_regions").upsert(newRows, { onConflict: "answer_sheet_id,layout_box_id" });
      if (error) throw error;
    }
    const failedCount = [...missingByAnswer.values()].reduce((sum, list) => sum + list.length, 0) - newRows.length;
    setStatus(failedCount
      ? `答案クロップ ${newRows.length}枠を準備、${failedCount}枠は失敗しました。失敗枠は原本画像で表示します。`
      : `答案クロップ ${newRows.length}枠の生成が完了しました。`,
      failedCount > 0);
  } catch (error) {
    if (uploadedPaths.length) await DB.storage.from("student-answers").remove(uploadedPaths);
    console.error("既存答案の事前クロップ準備:", error);
    setStatus("一部の答案画像を初回準備できませんでした。詳細は処理ログを確認してください。", true);
  }
}

async function loadRegions() {
  regions = new Map();
  const ids = answers.map(answer => answer.id);
  if (!ids.length) return;

  const rows = [];
  for (let start = 0; start < ids.length; start += 300) {
    const chunk = ids.slice(start, start + 300);
    const data = await fetchAllMarkingRows(() => DB.from("answer_regions")
      .select("id,answer_sheet_id,layout_box_id,page_no,image_path,x,y,width,height")
      .in("answer_sheet_id", chunk)
      .order("answer_sheet_id", { ascending: true })
      .order("layout_box_id", { ascending: true }));
    rows.push(...(data || []));
  }

  const paths = [...new Set(rows.map(row => row.image_path).filter(Boolean))];
  const signedByPath = new Map();
  for (let start = 0; start < paths.length; start += 100) {
    const chunk = paths.slice(start, start + 100);
    const { data, error } = await DB.storage.from("student-answers").createSignedUrls(chunk, 1800);
    if (error) {
      console.warn("答案クロップ画像の一括URL取得に失敗しました。", error);
      continue;
    }
    (data || []).forEach(item => signedByPath.set(item.path, item.signedUrl));
  }
  rows.forEach(region => {
    region.signedUrl = signedByPath.get(region.image_path) || null;
    regions.set(`${region.answer_sheet_id}:${region.layout_box_id}`, region);
  });
}


/* =========================================================
   RENDER QUESTION
========================================================= */

async function renderQuestion() {
  const question = questions[questionIndex];
  if (!question) return;
  questionTitleElement.textContent = question.label;
  questionMetaElement.textContent = [test.name,test.subject,`配点 ${formatNumber(question.points)}点`,`${questionIndex + 1} / ${questions.length}`].filter(Boolean).join(" / ");
  previousButton.disabled = questionIndex <= 0;
  nextButton.textContent = sharedMarkingEnabled ? "次の担当問題" : (questionIndex >= questions.length - 1 ? "完了" : "次の問題");
  activeAnswerIndex = Math.min(Math.max(0, activeAnswerIndex), Math.max(0, answers.length - 1));
  answerTableWrap.innerHTML = "";
  const answer = answers[activeAnswerIndex];
  if (!answer) { answerTableWrap.textContent = "採点対象の答案がありません。"; updateProgress(); return; }
  const nav = document.createElement("div");
  nav.className = "answer-page-nav";
  nav.innerHTML = '<button type="button" class="btn" data-answer-step="-1" ' + (activeAnswerIndex <= 0 ? "disabled" : "") + '>前の答案</button>' +
    '<span class="answer-page-count">答案 ' + (activeAnswerIndex + 1) + ' / ' + answers.length + '</span>' +
    '<button type="button" class="btn btn-primary" data-answer-step="1" ' + (activeAnswerIndex >= answers.length - 1 ? "disabled" : "") + '>次の答案</button>';
  answerTableWrap.appendChild(nav);
  const workspace = document.createElement("div");
  workspace.className = "marking-workspace";
  const modelCard = await renderModelAnswer(question);
  const answerCard = await createAnswerCard(answer, question, activeAnswerIndex);
  workspace.append(modelCard, answerCard);
  answerTableWrap.appendChild(workspace);
  updateActiveCard();
  updateProgress();
}

/* =========================================================
   ANSWER CARD
========================================================= */

async function createAnswerCard(answer, question, index) {
  const card = document.createElement("article");
  card.className = "answer-card active";
  card.dataset.answerId = answer.id;
  card.dataset.index = String(index);
  const answerNumberLabel = document.createElement("div");
  answerNumberLabel.className = "answer-number-label";
  answerNumberLabel.textContent = `答案 ${index + 1}`;
  card.appendChild(answerNumberLabel);
  const existing = findScore(answer.id, question.id);
  const state = document.createElement("span");
  state.className = "answer-state";
  state.textContent = existing?.status === "marked" ? "採点済み" : "未採点";
  if (existing?.status === "marked") state.classList.add("marked");
  const imageArea = document.createElement("div");
  imageArea.className = "answer-image-area";
  imageArea.dataset.answerId = answer.id;
  imageArea.dataset.questionId = question.id;
  imageArea.addEventListener("click", async event => {
    activeAnswerIndex = index;
    updateActiveCard();
    if (selectedMarkType && selectedMarkType !== "pen") await placeMark(event,imageArea,answer,question,selectedMarkType);
  });
  let penStroke = null;
  const pointerRatio = event => {
    const rect = imageArea.getBoundingClientRect();
    return {x:Math.min(1,Math.max(0,(event.clientX-rect.left)/Math.max(1,rect.width))),y:Math.min(1,Math.max(0,(event.clientY-rect.top)/Math.max(1,rect.height)))};
  };
  imageArea.addEventListener("pointerdown",event=>{
    if(selectedMarkType!=="pen"||event.button!==0)return;
    event.preventDefault();
    const point=pointerRatio(event);
    penStroke={id:crypto.randomUUID(),answer_sheet_id:answer.id,layout_box_id:question.id,question_id:question.questionId||null,object_type:"pen",text_value:null,color:$("markColor")?.value||"#d00000",font_size:32,font_family:$("markFontFamily")?.value||"sans-serif",stroke_width:Number($("markStrokeWidth")?.value)||3,x:point.x,y:point.y,width:.012,height:.012,points:[point]};
    marks.push(penStroke);imageArea.setPointerCapture(event.pointerId);renderMarksForCard(imageArea,answer,question);
  });
  imageArea.addEventListener("pointermove",event=>{
    if(!penStroke)return;const point=pointerRatio(event),previous=penStroke.points[penStroke.points.length-1];
    if(Math.hypot(point.x-previous.x,point.y-previous.y)<.002)return;
    penStroke.points.push(point);renderMarksForCard(imageArea,answer,question);
  });
  const finishPenStroke=async()=>{
    if(!penStroke)return;const completed=penStroke;penStroke=null;selectedMarkType=null;
    document.querySelectorAll("#markToolbar [data-mark]").forEach(button=>button.classList.remove("active"));
    await saveMarkObject(completed);
  };
  imageArea.addEventListener("pointerup",finishPenStroke);
  imageArea.addEventListener("pointercancel",finishPenStroke);
  await renderAnswerImage(imageArea,answer,question);
  renderMarksForCard(imageArea,answer,question);
  const input=document.createElement("input");input.type="hidden";input.value=existing?.score??"";
  const status=document.createElement("span");status.className="score-status";status.textContent=existing?.status==="marked"?"採点済み":"未採点";
  if(existing?.status==="marked")status.classList.add("marked");
  card.appendChild(imageArea);
  card._scoreInput=input;card._scoreState=status;card._answer=answer;card._question=question;
  return card;
}

/* =========================================================
   ANSWER IMAGE
========================================================= */

async function getOriginalAnswerImage(answer, page) {
  const key = `${answer.id}:${Number(page.page_no)}`;
  if (originalAnswerImageCache.has(key)) return originalAnswerImageCache.get(key);
  const promise = (async () => {
    if (!page?.file_path) throw new Error(`答案ページ ${page?.page_no || ""} の原本ファイルパスがありません。`);
    const { data, error } = await DB.storage.from("test-files").createSignedUrl(page.file_path, 1800);
    if (error || !data?.signedUrl) throw new Error(error?.message || "答案原本のURLを取得できませんでした。");
    const image = new Image();
    image.decoding = "async";
    image.loading = "eager";
    image.src = data.signedUrl;
    image.alt = "答案原本";
    await waitForMarkingImage(image);
    return image;
  })();
  originalAnswerImageCache.set(key, promise);
  try { return await promise; }
  catch (error) { originalAnswerImageCache.delete(key); throw error; }
}

async function renderAnswerImage(target, answer, question) {
  const page = (pages.get(answer.id) || []).find(item => Number(item.page_no) === Number(question.pageNo));

  const region = regions.get(`${answer.id}:${question.id}`);
  if (region?.image_path) {
    try {
      let imageUrl = region.signedUrl;
      if (!imageUrl) {
        const { data, error } = await DB.storage.from("student-answers").createSignedUrl(region.image_path, 1800);
        if (error || !data?.signedUrl) throw new Error(error?.message || "答案クロップ画像のURLを取得できません。");
        imageUrl = data.signedUrl;
      }
      const image = new Image();
      image.decoding = "async";
      image.loading = "eager";
      image.src = imageUrl;
      image.alt = "生徒答案の解答欄";
      await waitForMarkingImage(image);
      const cropWidth = Math.max(1, Number(region.width) || Number(question.width) || 1);
      const cropHeight = Math.max(1, Number(region.height) || Number(question.height) || 1);
      const frame = document.createElement("div");
      frame.className = "marking-crop-frame prepared-answer-crop";
      frame.style.cssText = `position:relative;overflow:hidden;flex:0 0 auto;width:min(100%, ${440 * cropWidth / cropHeight}px);max-width:100%;aspect-ratio:${cropWidth} / ${cropHeight};background:#fff;`;
      image.style.cssText = "display:block;width:100%;height:100%;object-fit:fill";
      frame.setAttribute("aria-label", "採点対象の解答欄");
      frame.appendChild(image);
      target.appendChild(frame);
      return;
    } catch (error) {
      console.warn("答案クロップ画像を読み込めないため、答案原本から表示します。", error);
    }
  }

  if (!page?.file_path) {
    if (!target.querySelector(".answer-sheet-full-preview")) {
      target.innerHTML = '<div class="answer-error">答案原本が登録されていません（ページ情報または保存先を確認してください）。</div>';
    }
    return;
  }
  try {
    const image = await getOriginalAnswerImage(answer, page);
    const template = templatePages.get(Number(question.pageNo));
    const rect = mapTemplateRectToImage(
      question,
      Number(template?.width_px) || Number(page.width_px) || image.naturalWidth,
      Number(template?.height_px) || Number(page.height_px) || image.naturalHeight,
      image.naturalWidth,
      image.naturalHeight
    );
    target.appendChild(createCroppedImageElement(image, rect, "答案原本の解答欄", 440));
  } catch (error) {
    if (!target.querySelector(".answer-sheet-full-preview")) {
      target.innerHTML = `<div class="answer-error">${escapeHtml(error.message || "答案原本を表示できませんでした。")}</div>`;
    }
  }
}


function getAnswerTotals(answer, question) {
  const answerScores = scores.filter(row =>
    row.answer_sheet_id === answer.id && row.status === "marked"
  );
  const scoreByBox = new Map(answerScores.map(row => [row.layout_box_id, Number(row.score) || 0]));

  // 小計は同じ大問番号に属する全解答欄を集計する。
  // 小問枠が間にある場合も、parentBoxIdの階層の深さに左右されない。
  let subtotalQuestions = [];
  if (question.majorNo != null && question.majorNo !== "") {
    subtotalQuestions = questions.filter(item =>
      ["answer", "minor"].includes(item.boxRole) && Number(item.majorNo) === Number(question.majorNo)
    );
  } else if (question.parentBoxId) {
    subtotalQuestions = questions.filter(item =>
      ["answer", "minor"].includes(item.boxRole) && item.parentBoxId === question.parentBoxId
    );
  }

  const subtotal = subtotalQuestions.reduce((sum, item) => sum + (scoreByBox.get(item.id) || 0), 0);
  const subtotalMax = subtotalQuestions.reduce((sum, item) => sum + readPoints(item.points), 0);

  // 総計は採点対象の解答欄だけを一度ずつ合算する。
  // 大問・小問・小計・総計の管理枠はquestionsに含めない。
  const total = questions.reduce((sum, item) => sum + (scoreByBox.get(item.id) || 0), 0);
  const totalMax = questions.reduce((sum, item) => sum + readPoints(item.points), 0);
  return { subtotal, subtotalMax, total, totalMax, hasSubtotal: subtotalQuestions.length > 0 };
}

function updateCardTotals(card) {
  if (!card?._subtotalElement || !card._answer || !card._question) return;
  const totals = getAnswerTotals(card._answer, card._question);
  const parts = [];
  if (totals.hasSubtotal) {
    const major = card._question.majorNo ? `大問${card._question.majorNo}` : "大問";
    parts.push(`${major} 小計 ${formatNumber(totals.subtotal)} / ${formatNumber(totals.subtotalMax)}点`);
  }
  parts.push(`合計 ${formatNumber(totals.total)} / ${formatNumber(totals.totalMax)}点`);
  card._subtotalElement.textContent = parts.join("　");
}

function updateAllCardTotals() {
  document.querySelectorAll(".answer-card").forEach(updateCardTotals);
}


function readPoints(value) {
  if (value && typeof value === "object") {
    const candidate = value.value ?? value.points ?? value.score ?? value.max_points;
    const number = Number(candidate);
    return Number.isFinite(number) ? number : 0;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function mapTemplateRectToImage(rect, templateWidth, templateHeight, imageWidth, imageHeight) {
  const x = Number(rect.x), y = Number(rect.y), width = Number(rect.width), height = Number(rect.height);
  if (![x,y,width,height,templateWidth,templateHeight,imageWidth,imageHeight].every(Number.isFinite) ||
      templateWidth <= 0 || templateHeight <= 0 || imageWidth <= 0 || imageHeight <= 0) {
    throw new Error("答案枠と画像のサイズを確認できません。");
  }
  // 枠座標はテスト原本画像のピクセル座標を基準とし、答案画像の実ピクセル寸法へX/Y別々に比例変換する。
  // 縦横比だけで回転を推測すると、スキャン余白やトリミング差で誤位置になるため自動回転判定はしない。
  const sx = imageWidth / templateWidth;
  const sy = imageHeight / templateHeight;
  return { x: x * sx, y: y * sy, width: width * sx, height: height * sy };
}

function waitForMarkingImage(image) {
  return new Promise((resolve, reject) => {
    if (image.complete) {
      if (image.naturalWidth > 0) resolve(image);
      else reject(new Error("答案画像の読み込みに失敗しました。ストレージの画像URLまたは保存状態を確認してください。"));
      return;
    }
    image.addEventListener("load", () => resolve(image), { once: true });
    image.addEventListener("error", () => reject(new Error("答案画像の読み込みに失敗しました。ストレージの画像URLまたは保存状態を確認してください。")), { once: true });
  });
}

function createCroppedImageElement(image, rect, alt = "答案画像", maxFrameHeight = 440) {
  const sx = Math.max(0, Math.floor(rect.x));
  const sy = Math.max(0, Math.floor(rect.y));
  const sw = Math.max(1, Math.min(image.naturalWidth - sx, Math.ceil(rect.width)));
  const sh = Math.max(1, Math.min(image.naturalHeight - sy, Math.ceil(rect.height)));
  if (sx >= image.naturalWidth || sy >= image.naturalHeight || sw <= 0 || sh <= 0) {
    throw new Error("解答欄の切り出し位置が答案画像の範囲外です。枠設定を確認してください。");
  }

  // Canvas export is intentionally avoided: signed Supabase URLs may be
  // cross-origin and taint a canvas even when the image itself displays.
  const frame = document.createElement("div");
  frame.className = "marking-crop-frame";
  const fittedWidth = maxFrameHeight * sw / sh;
  frame.style.cssText = `position:relative;overflow:hidden;flex:0 0 auto;width:min(100%, ${fittedWidth}px);max-width:100%;aspect-ratio:${sw} / ${sh};background:#fff;`;

  const cropped = document.createElement("img");
  cropped.src = image.currentSrc || image.src;
  cropped.alt = alt;
  cropped.draggable = false;
  // 画像全体ではなく、指定された答案枠の部分だけを表示する。CSS側のmax-height制限も解除。
  cropped.style.cssText = `position:absolute;display:block;max-width:none!important;max-height:none!important;width:${image.naturalWidth / sw * 100}%;height:${image.naturalHeight / sh * 100}%;left:${-sx / sw * 100}%;top:${-sy / sh * 100}%;object-fit:fill!important;`;
  frame.appendChild(cropped);
  return frame;
}


async function renderModelAnswer(question) {
  const model = modelPages.get(subjectId + ":" + Number(question.pageNo));

  const card = document.createElement("section");
  card.className = "model-answer-panel";
  const heading = document.createElement("div");
  heading.className = "model-answer-heading";
  heading.textContent = "模範解答";
  const imageArea = document.createElement("div");
  imageArea.className = "model-answer-image";
  imageArea.style.cursor = "default";
  try {
    if (!model) throw new Error("このページ（" + question.pageNo + "ページ）の模範解答データが見つかりません。");
    if (model.loadError || !model.preloadedImage) throw new Error(model.loadError || "模範解答画像を読み込めませんでした。");
    const image = model.preloadedImage;
    const template = templatePages.get(Number(question.pageNo));
    const rect = mapTemplateRectToImage(
      question,
      Number(template?.width_px) || Number(model.width_px) || image.naturalWidth,
      Number(template?.height_px) || Number(model.height_px) || image.naturalHeight,
      image.naturalWidth,
      image.naturalHeight
    );
    imageArea.appendChild(createCroppedImageElement(image, rect, "模範解答", 150));
  } catch (error) {
    const note = document.createElement("div");
    note.className = "model-answer-missing";
    note.textContent = error.message || "模範解答画像を表示できませんでした。";
    imageArea.appendChild(note);
  }
  card.append(heading, imageArea);
  return card;
}


/* =========================================================
   MARK RENDER
========================================================= */

function renderMarksForCard(target, answer, question) {
  target.querySelectorAll(".mark-object").forEach(element => element.remove());
  const list = marks.filter(mark =>
    mark.answer_sheet_id === answer.id &&
    mark.layout_box_id === question.id
  );
  list.forEach(mark => target.appendChild(createMarkElement(mark, target)));
}


/* =========================================================
   CREATE MARK
========================================================= */

function createMarkElement(mark, target) {
  const element = document.createElement("div");
  element.className = "mark-object";
  element.dataset.markId = mark.id;
  element.dataset.markType = mark.object_type;

  const x = Number(mark.x) || 0;
  const y = Number(mark.y) || 0;
  const width = Number(mark.width) || 40;
  const height = Number(mark.height) || width;
  const normalized = x >= 0 && x <= 1 && y >= 0 && y <= 1 && width > 0 && width <= 1.5;

  element.style.position = "absolute";
  element.style.color = mark.color || "#d00000";
  element.style.fontFamily = mark.font_family || "sans-serif";
  if (normalized) {
    element.style.left = (x * 100) + "%";
    element.style.top = (y * 100) + "%";
    element.style.width = (width * 100) + "%";
    element.style.height = (height * 100) + "%";
    element.style.transform = "translate(-50%, -50%)";
    element.style.display = "flex";
    element.style.alignItems = "center";
    element.style.justifyContent = "center";
    element.style.lineHeight = "1";
    element.style.whiteSpace = "nowrap";
    element.style.fontSize = Math.max(10, Math.min(target.clientWidth * width * 0.94, target.clientHeight * height * 0.94)) + "px";
  } else {
    element.style.left = x + "px";
    element.style.top = y + "px";
    element.style.fontSize = (Number(mark.font_size) || 32) + "px";
  }

  if (mark.object_type === "pen" && Array.isArray(mark.points) && mark.points.length > 1 &&
      mark.points.every(point => Number(point.x) >= 0 && Number(point.x) <= 1 && Number(point.y) >= 0 && Number(point.y) <= 1)) {
    element.style.left = "0";
    element.style.top = "0";
    element.style.width = "100%";
    element.style.height = "100%";
    element.style.transform = "none";
    element.style.pointerEvents = "none";
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 1000 1000");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none";
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", mark.points.map((point, index) =>
      (index ? "L" : "M") + (Number(point.x) * 1000) + " " + (Number(point.y) * 1000)
    ).join(" "));
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", mark.color || "#d00000");
    path.setAttribute("stroke-width", String(Math.max(5, Number(mark.stroke_width) * 2 || 6)));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    element.appendChild(svg);
  } else {
    const symbols = { circle: "○", x: "×", triangle: "△", pen: "／" };
    element.textContent = mark.object_type === "text" ? (mark.text_value || "") : (symbols[mark.object_type] || "");
  }

  element.addEventListener("click", async event => {
    event.stopPropagation();
    const answer = answers.find(item => item.id === mark.answer_sheet_id);
    const question = questions.find(item => item.id === mark.layout_box_id);
    if (answer && question) await deleteMark(mark, answer, question);
  });
  return element;
}


/* =========================================================
   PLACE MARK
========================================================= */

async function placeMark(event,target,answer,question,type) {
  if(saving)return;
  const rect=target.getBoundingClientRect();
  const fitSize=Math.max(10,Math.min(rect.width*.94,rect.height*.94));
  const mark={id:crypto.randomUUID(),answer_sheet_id:answer.id,layout_box_id:question.id,question_id:question.questionId||null,object_type:type,text_value:type==="text"?($("markTextValue")?.value?.trim()||"文字"):null,color:$("markColor")?.value||"#d00000",font_size:fitSize,font_family:$("markFontFamily")?.value||"sans-serif",stroke_width:Number($("markStrokeWidth")?.value)||3,x:.5,y:.5,width:fitSize/Math.max(1,rect.width),height:fitSize/Math.max(1,rect.height),points:null};
  marks=marks.filter(item=>!(item.answer_sheet_id===answer.id&&item.layout_box_id===question.id&&type!=="pen"));
  marks.push(mark);renderMarksForCard(target,answer,question);selectedMarkType=null;
  document.querySelectorAll("#markToolbar [data-mark]").forEach(button=>button.classList.remove("active"));
  if(["circle","x","triangle"].includes(type)){
    const card=getActiveCard();const input=card?._scoreInput||document.createElement("input");
    const score=type==="circle"?Number(question.points):type==="x"?0:Math.round(Number(question.points)*.5*10)/10;
    input.value=String(score);await saveCardScore(answer,question,input,card?._scoreState,true);
  }else await saveMarkObject(mark);
}

/* =========================================================
   SAVE MARK
========================================================= */

async function saveMarkObject(mark) {
  try {
    if(!navigator.onLine){
      await withOfflineMarkStore("readwrite",store=>store.put({
        key:"mark_upsert_"+mark.id,kind:"mark_upsert",mark,
        queued_at:new Date().toISOString()
      }));
      setStatus("採点記号を端末に保存しました（未同期）。");
      return true;
    }
    const {error}=await DB.from("mark_objects").upsert({
      id:mark.id,answer_sheet_id:mark.answer_sheet_id,layout_box_id:mark.layout_box_id,
      question_id:mark.question_id,object_type:mark.object_type,text_value:mark.text_value,
      color:mark.color,font_size:mark.font_size,font_family:mark.font_family||"sans-serif",
      stroke_width:mark.stroke_width,x:mark.x,y:mark.y,width:mark.width,height:mark.height,points:mark.points
    },{onConflict:"id"});
    if(error)throw error;
    await persistOfflineSessionState();
    setStatus("採点記号を保存しました。");
    return true;
  }catch(error){
    console.error("mark save:",error);
    if(error instanceof TypeError||/network|fetch|connection|timeout|通信|接続/i.test(String(error?.message||""))){
      try{await withOfflineMarkStore("readwrite",store=>store.put({key:"mark_upsert_"+mark.id,kind:"mark_upsert",mark,queued_at:new Date().toISOString()}));setStatus("通信が切れたため採点記号を端末に保存しました（未同期）。");return true;}catch(queueError){console.error(queueError);}
    }
    setStatus("採点記号を保存できませんでした: "+(error.message||"原因不明のエラー"),true);return false;
  }
}

/* =========================================================
   DELETE MARK
========================================================= */

async function deleteMark(
  mark,
  answer,
  question
) {

  marks =
    marks.filter(
      item =>
        item.id !==
        mark.id
    );


  try {
    if(!navigator.onLine){
      await withOfflineMarkStore("readwrite",store=>store.put({
        key:"mark_delete_"+mark.id,kind:"mark_delete",mark_id:mark.id,
        queued_at:new Date().toISOString()
      }));
      setStatus("採点記号の削除を端末に保存しました（未同期）。");
    }else{
      const {error}=await DB.from("mark_objects").delete().eq("id",mark.id);
      if(error)throw error;
      await persistOfflineSessionState();
    }
  }catch(error){
    console.warn("mark delete:",error);
    if(error instanceof TypeError||/network|fetch|connection|timeout|通信|接続/i.test(String(error?.message||""))){
      try{await withOfflineMarkStore("readwrite",store=>store.put({key:"mark_delete_"+mark.id,kind:"mark_delete",mark_id:mark.id,queued_at:new Date().toISOString()}));setStatus("通信が切れたため削除内容を端末に保存しました（未同期）。");}
      catch(queueError){setStatus("削除を端末に保存できませんでした。通信回復後に再試行してください。",true);}
    }else setStatus("採点記号の削除を保存できませんでした。",true);
  }


  const card =
    document.querySelector(
      `.answer-card[data-answer-id="${cssEscape(
        answer.id
      )}"]`
    );


  const area =
    card?.querySelector(
      ".answer-image-area"
    );


  if (area) {

    renderMarksForCard(
      area,
      answer,
      question
    );

  }

}


/* =========================================================
   KEYBOARD
========================================================= */

async function handleKeyboard(
  event
) {

  /*
   * 入力欄で通常入力している場合、
   * L/K/Escapeだけ処理。
   */

  const target =
    event.target;


  const isInput =
    target instanceof
      HTMLInputElement ||
    target instanceof
      HTMLTextAreaElement ||
    target instanceof
      HTMLSelectElement;


  if (
    isInput &&
    target.classList.contains(
      "score-input"
    )
  ) {

    if (
      event.key ===
      "Enter"
    ) {

      event.preventDefault();


      const card =
        target.closest(
          ".answer-card"
        );


      if (
        card?._answer &&
        card?._question
      ) {

        await saveCardScore(
          card._answer,
          card._question,
          target,
          card._scoreState
        );

      }


      return;

    }


    if (
      event.key ===
      "Escape"
    ) {

      event.preventDefault();


      clearKeyboard();


      target.blur();


      return;

    }

  }


  if (
    event.key ===
    "Escape"
  ) {

    selectedMarkType =
      null;


    numericBuffer =
      "";


    document
      .querySelectorAll(
        "#markToolbar [data-mark]"
      )
      .forEach(
        button =>
          button.classList.remove(
            "active"
          )
      );


    return;

  }


  /*
   * K = ○ + 満点
   */

  if (
    event.key ===
      "k" ||
    event.key ===
      "K"
  ) {

    event.preventDefault();


    await quickScore(
      questionIndex,
      activeAnswerIndex,
      "full"
    );


    return;

  }


  /*
   * L = × + 0点
   */

  if (
    event.key ===
      "l" ||
    event.key ===
      "L"
  ) {

    event.preventDefault();


    await quickScore(
      questionIndex,
      activeAnswerIndex,
      "zero"
    );


    return;

  }


  /*
   * 数字キー
   */

  if (
    /^[0-9]$/.test(
      event.key
    )
  ) {

    event.preventDefault();


    const card =
      getActiveCard();


    const input =
      card?.querySelector(
        ".score-input"
      );


    if (!input) {

      return;

    }


    numericBuffer +=
      event.key;


    /*
     * 3桁以上にはしない。
     */

    numericBuffer =
      numericBuffer.slice(
        -3
      );


    input.value =
      numericBuffer;


    return;

  }


  if (
    event.key ===
    "Backspace"
  ) {

    event.preventDefault();


    numericBuffer =
      numericBuffer.slice(
        0,
        -1
      );


    const card =
      getActiveCard();


    const input =
      card?.querySelector(
        ".score-input"
      );


    if (input) {

      input.value =
        numericBuffer;

    }


    return;

  }


  /*
   * Enter
   */

  if (
    event.key ===
    "Enter"
  ) {

    event.preventDefault();


    const card =
      getActiveCard();


    if (
      card?._answer &&
      card?._question
    ) {

      const input =
        card.querySelector(
          ".score-input"
        );


      await saveCardScore(
        card._answer,
        card._question,
        input,
        card._scoreState
      );

    }

  }

}


/* =========================================================
   QUICK SCORE
========================================================= */

async function quickScore(
  qIndex,
  answerIndex,
  type
) {

  const question =
    questions[
      qIndex
    ];


  const answer =
    answers[
      answerIndex
    ];


  if (
    !question ||
    !answer
  ) {

    return;

  }


  const card =
    getActiveCard();


  if (!card) {

    return;

  }


  // 採点画面では入力欄を非表示にしているため、
  // ANSWER CARD が保持する内部入力値を使用する。
  const input = card._scoreInput;

  if (!input) {
    setStatus("採点対象の点数データを取得できませんでした。", true);
    return;
  }

  const state = card._scoreState;


  const value =
    type ===
      "full"
      ? Number(
          question.points
        )
      : 0;


  input.value =
    String(
      value
    );


  /*
   * 記号をローカル追加。
   */

  const markType =
    type ===
      "full"
      ? "circle"
      : "x";


  const mark = {

    id:
      crypto.randomUUID(),

    answer_sheet_id:
      answer.id,

    layout_box_id:
      question.id,

    question_id:
      question.questionId ||
      null,

    object_type:
      markType,

    text_value:
      null,

    color:
      "#d00000",

    font_size: (() => {
      const area = card.querySelector(".answer-image-area");
      const rect = area?.getBoundingClientRect() || { width: 220, height: 60 };
      return Math.max(10, Math.min(rect.width * 0.94, rect.height * 0.94));
    })(),

    stroke_width:
      3,

    x:
      0.5,

    y:
      0.5,

    width: (() => {
      const rect = card.querySelector(".answer-image-area")?.getBoundingClientRect() || { width: 220 };
      return Math.min(rect.width * 0.94, (card.querySelector(".answer-image-area")?.getBoundingClientRect().height || 60) * 0.94) / Math.max(1, rect.width);
    })(),

    height: (() => {
      const rect = card.querySelector(".answer-image-area")?.getBoundingClientRect() || { width: 220, height: 60 };
      return Math.min(rect.width * 0.94, rect.height * 0.94) / Math.max(1, rect.height);
    })(),

    points:
      null

  };


  marks =
    marks.filter(
      item =>
        !(
          item.answer_sheet_id ===
            answer.id &&
          item.layout_box_id ===
            question.id
        )
    );


  marks.push(
    mark
  );


  await saveCardScore(
    answer,
    question,
    input,
    state,
    true
  );

}


/* =========================================================
   SAVE CARD SCORE
========================================================= */

const OFFLINE_MARK_DB="test-score-offline-v1";
const OFFLINE_MARK_DB_VERSION=4;
const OFFLINE_MARK_STORE="pending";

function openOfflineMarkDb(){
  return new Promise((resolve,reject)=>{
    if(!window.indexedDB){reject(new Error("このブラウザでは端末内保存を利用できません。"));return;}
    const req=indexedDB.open(OFFLINE_MARK_DB,OFFLINE_MARK_DB_VERSION);
    req.onupgradeneeded=event=>{
      const db=req.result;
      if(!db.objectStoreNames.contains(OFFLINE_MARK_STORE)){
        db.createObjectStore(OFFLINE_MARK_STORE,{keyPath:"key"});
      }
      if(!db.objectStoreNames.contains("session")) db.createObjectStore("session",{keyPath:"key"});
      if(!db.objectStoreNames.contains("assets")) db.createObjectStore("assets",{keyPath:"key"});
    };
    req.onsuccess=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains(OFFLINE_MARK_STORE)){
        db.close();
        reject(new Error("オフライン保存領域を初期化できませんでした。画面を再読み込みしてください。"));
        return;
      }
      db.onversionchange=()=>db.close();
      resolve(db);
    };
    req.onerror=()=>reject(req.error||new Error("端末内保存領域を開けませんでした。"));
    req.onblocked=()=>reject(new Error("別の採点画面が保存領域を使用中です。ほかの採点画面を閉じて再読み込みしてください。"));
  });
}

async function withOfflineMarkStore(mode,operation){
  const db=await openOfflineMarkDb();
  try{
    return await new Promise((resolve,reject)=>{
      let tx;
      try{tx=db.transaction(OFFLINE_MARK_STORE,mode);}
      catch(error){reject(error);return;}
      let result;
      try{result=operation(tx.objectStore(OFFLINE_MARK_STORE));}
      catch(error){try{tx.abort();}catch(_){}reject(error);return;}
      tx.oncomplete=()=>resolve(result);
      tx.onerror=()=>reject(tx.error||new Error("端末内保存に失敗しました。"));
      tx.onabort=()=>reject(tx.error||new Error("端末内保存が中断されました。"));
    });
  }finally{db.close();}
}

async function enqueueOfflineMark(row){
  const key=row.answer_sheet_id+"_"+row.layout_box_id;
  await withOfflineMarkStore("readwrite",store=>store.put({...row,key,queued_at:new Date().toISOString()}));
}
async function getOfflineMarks(){
  return withOfflineMarkStore("readonly",store=>{
    const req=store.getAll();
    return new Promise((resolve,reject)=>{
      req.onsuccess=()=>resolve(req.result||[]);
      req.onerror=()=>reject(req.error||new Error("未同期データを読み込めませんでした。"));
    });
  });
}
async function deleteOfflineMark(key){
  await withOfflineMarkStore("readwrite",store=>store.delete(key));
}
async function withOfflineStore(storeName,mode,operation){
  const db=await openOfflineMarkDb();
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction(storeName,mode);let result;
    try{result=operation(tx.objectStore(storeName));}catch(error){try{tx.abort();}catch(_){}reject(error);return;}
    tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error||new Error("端末内データの保存に失敗しました。"));tx.onabort=()=>reject(tx.error||new Error("端末内データの保存が中断されました。"));
  });}finally{db.close();}
}
async function offlinePut(store,key,value){return withOfflineStore(store,"readwrite",target=>target.put({key,...value}));}
async function offlineGet(store,key){return withOfflineStore(store,"readonly",target=>new Promise((resolve,reject)=>{const req=target.get(key);req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>reject(req.error);}));}
async function offlineGetAll(store){return withOfflineStore(store,"readonly",target=>new Promise((resolve,reject)=>{const req=target.getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);}));}
async function cacheOfflineAsset(key,url){
  if(!url)return false;
  try{const response=await fetch(url,{credentials:"omit",cache:"force-cache"});if(!response.ok)throw new Error("HTTP "+response.status);const blob=await response.blob();await offlinePut("assets",key,{blob,contentType:blob.type||"image/png",savedAt:Date.now()});return true;}
  catch(error){console.warn("オフライン画像キャッシュ失敗:",key,error);return false;}
}
async function offlineAssetUrl(key){const row=await offlineGet("assets",key);return row?.blob?URL.createObjectURL(row.blob):null;}
async function registerMarkingServiceWorker(){
  if(!("serviceWorker" in navigator))return;
  try{
    await navigator.serviceWorker.register("/sw.js",{scope:"/"});await navigator.serviceWorker.ready;
    const cache=await caches.open("test-score-marking-shell-v1");
    const pageUrl=new URL("/teacher/marking/mark",location.origin).href;
    const response=await fetch(pageUrl,{cache:"reload"});if(response.ok)await cache.put(pageUrl,response.clone());
    await cache.addAll(["/css/common.css","/js/config.js","/js/auth.js","/js/teacher/marking.js","/js/common-sidebar.js"]);
  }catch(error){console.warn("採点画面のオフライン準備に失敗:",error);}
}
async function persistOfflineSessionState(markReady=false){
  if(!testId||!subjectId||!answers.length||!questions.length)return false;
  const key="marking:"+testId+":"+subjectId;
  const previous=await offlineGet("session",key);
  if(!markReady&&!previous?.snapshot?.offlineReady)return false;
  const modelRows=[...modelPages.entries()].map(([modelKey,page])=>[modelKey,{...page,preloadedImage:undefined}]);
  const snapshot={testId,subjectId,teacherUserId,sharedMarkingEnabled,test,answers,questions,scores,marks,pages:[...pages.entries()],templatePages:[...templatePages.entries()],modelPages:modelRows,regions:[...regions.entries()],savedAt:Date.now(),offlineReady:true};
  await offlinePut("session",key,{snapshot});
  return true;
}
async function saveOfflineSessionSnapshot(){
  if(!navigator.onLine||!DB||!answers.length||!questions.length)return false;
  setStatus("オフライン用データを端末に準備しています...");
  const pageRows=[];for(const [answerId,list] of pages)for(const page of list)pageRows.push({answerId,page});
  const missingAnswerPages=answers.filter(answer=>!(pages.get(answer.id)||[]).length);
  if(missingAnswerPages.length||pageRows.some(row=>!row.page.file_path))throw new Error("答案原本のページ情報が不足しているため、オフライン準備を完了できません。オンラインで答案ページを確認してください。");
  const paths=[...new Set(pageRows.map(x=>x.page.file_path).filter(Boolean))],urlMap=new Map();
  for(let i=0;i<paths.length;i+=100){const chunk=paths.slice(i,i+100);const {data,error}=await DB.storage.from("test-files").createSignedUrls(chunk,1800);if(error)throw error;(data||[]).forEach(row=>urlMap.set(row.path,row.signedUrl));}
  const jobs=[];
  for(const {answerId,page} of pageRows){
    const url=urlMap.get(page.file_path);
    jobs.push(url?cacheOfflineAsset("original:"+answerId+":"+Number(page.page_no),url):Promise.resolve(false));
  }
  for(const [key,region] of regions){if(region.image_path&&region.signedUrl)jobs.push(cacheOfflineAsset("crop:"+key,region.signedUrl));}
  for(const [key,page] of modelPages){jobs.push(page.signedUrl?cacheOfflineAsset("model:"+key,page.signedUrl):Promise.resolve(false));}
  const results=await Promise.all(jobs),failed=results.filter(x=>!x).length;
  if(failed)throw new Error("画像 "+failed+" 件を端末に保存できませんでした。オンラインのまま再試行してください。");
  await persistOfflineSessionState(true);
  setStatus("オフライン採点の準備が完了しました。答案・模範解答・採点データを端末に保存しました。");return true;
}
async function restoreOfflineSessionSnapshot(){
  const row=await offlineGet("session","marking:"+testId+":"+subjectId),snap=row?.snapshot;
  if(!snap?.offlineReady)throw new Error("この教科のオフライン用データが未完成です。オンラインで採点画面を開き、事前準備を完了してください。");
  teacherUserId=snap.teacherUserId;test=snap.test;answers=snap.answers||[];questions=snap.questions||[];scores=snap.scores||[];marks=snap.marks||[];sharedMarkingEnabled=!!snap.sharedMarkingEnabled;
  pages=new Map(snap.pages||[]);templatePages=new Map(snap.templatePages||[]);regions=new Map(snap.regions||[]);modelPages=new Map();
  for(const [key,page] of snap.modelPages||[]){const url=await offlineAssetUrl("model:"+key);if(url){const image=new Image();image.src=url;image.alt="模範解答";await waitForMarkingImage(image);page.preloadedImage=image;}modelPages.set(key,page);}
  for(const [key,region] of regions)region.signedUrl=await offlineAssetUrl("crop:"+key);
  for(const answer of answers)for(const page of pages.get(answer.id)||[]){const url=await offlineAssetUrl("original:"+answer.id+":"+Number(page.page_no));if(url){const image=new Image();image.src=url;image.alt="答案原本";await waitForMarkingImage(image);originalAnswerImageCache.set(answer.id+":"+Number(page.page_no),Promise.resolve(image));}}
  for(const pending of await getOfflineMarks()){
    if(pending.kind==="mark_upsert"){marks=marks.filter(mark=>mark.id!==pending.mark.id);marks.push(pending.mark);}
    else if(pending.kind==="mark_delete")marks=marks.filter(mark=>mark.id!==pending.mark_id);
    else{const existing=findScore(pending.answer_sheet_id,pending.layout_box_id);if(existing)Object.assign(existing,{score:pending.score,status:"marked",offline_pending:true});else scores.push({answer_sheet_id:pending.answer_sheet_id,layout_box_id:pending.layout_box_id,question_id:pending.question_id,score:pending.score,status:"marked",offline_pending:true});}
  }
  if(!answers.length||!questions.length)throw new Error("保存済みの答案または採点枠がありません。オンラインで再準備してください。");
  questionIndex=0;activeAnswerIndex=0;answerPageIndex=0;await renderQuestion();setStatus("オフライン採点中です。集計・成績処理はオンライン復旧後に行えます。");
}
async function syncOfflineMarks(){
  if(!navigator.onLine||!DB)return;
  const rows=(await getOfflineMarks()).sort((a,b)=>String(a.queued_at||"").localeCompare(String(b.queued_at||"")));
  let count=0;
  for(const row of rows){
    try{
      if(row.kind==="mark_upsert"){
        const mark=row.mark;
        const {error}=await DB.from("mark_objects").upsert({
          id:mark.id,answer_sheet_id:mark.answer_sheet_id,layout_box_id:mark.layout_box_id,
          question_id:mark.question_id,object_type:mark.object_type,text_value:mark.text_value,
          color:mark.color,font_size:mark.font_size,font_family:mark.font_family||"sans-serif",
          stroke_width:mark.stroke_width,x:mark.x,y:mark.y,width:mark.width,height:mark.height,points:mark.points
        },{onConflict:"id"});
        if(error)throw error;
      }else if(row.kind==="mark_delete"){
        const {error}=await DB.from("mark_objects").delete().eq("id",row.mark_id);
        if(error)throw error;
      }else{
        const {error}=await DB.rpc("save_answer_marking",{p_answer_sheet_id:row.answer_sheet_id,p_layout_box_id:row.layout_box_id,p_question_id:row.question_id,p_score:row.score,p_marks:row.marks});
        if(error)throw error;
        const existing=findScore(row.answer_sheet_id,row.layout_box_id);
        if(existing)Object.assign(existing,{score:row.score,status:"marked",marked_by:teacherUserId,marked_at:new Date().toISOString(),offline_pending:false});
      }
      await deleteOfflineMark(row.key);
      count++;
    }catch(e){console.error("オフライン採点同期を保留:",e);break;}
  }
  if(count){
    updateProgress();updateAllCardTotals();
    await persistOfflineSessionState();
    setStatus("オフライン採点データ "+count+"件を同期しました。");
    if(!sharedMarkingEnabled&&isAllMarked()&&!finalized)await finalizeAnswerStatuses();
  }
}
window.addEventListener("online",()=>setTimeout(()=>syncOfflineMarks().catch(error=>{console.error(error);setStatus("オフライン採点の同期を保留しています。",true);}),500));
window.addEventListener("offline",()=>setStatus("オフラインです。採点内容はこの端末に保存され、接続回復後に自動同期します。",true));

async function saveCardScore(
  answer,
  question,
  input,
  state,
  autoNext = true
) {

  if (saving) {

    return;

  }


  if (!(Number(question.points) > 0)) {
    setStatus("この解答欄の配点が0点です。配点設定で配点を登録してください。", true);
    return;
  }


  const raw =
    input?.value ??
    "";


  if (
    raw ===
    ""
  ) {

    setStatus(
      "点数を入力してください。",
      true
    );

    return;

  }


  const value =
    Number(
      raw
    );


  if (
    !Number.isFinite(
      value
    )
  ) {

    setStatus(
      "点数が不正です。",
      true
    );

    return;

  }


  if (
    value <
    0
  ) {

    setStatus(
      "0点未満にはできません。",
      true
    );

    return;

  }


  if (
    value >
    Number(
      question.points
    )
  ) {

    setStatus(
      `配点 ${formatNumber(
        question.points
      )}点を超えています。`,
      true
    );

    return;

  }


  if(!navigator.onLine){
    saving=true;
    try{
    const pendingMarks=buildMarksForAnswerQuestion(answer,question);
    await enqueueOfflineMark({answer_sheet_id:answer.id,layout_box_id:question.id,question_id:question.questionId||null,score:value,marks:pendingMarks});
    const existing=findScore(answer.id,question.id);
    if(existing)Object.assign(existing,{score:value,status:"marked",offline_pending:true});
    else scores.push({answer_sheet_id:answer.id,layout_box_id:question.id,question_id:question.questionId||null,score:value,status:"marked",offline_pending:true});
    if(state){state.textContent="端末に保存（未同期）";state.className="score-status pending";}
    numericBuffer="";updateProgress();updateAllCardTotals();
    if(autoNext)await moveToNextAnswer();
    setStatus("オフライン保存しました。接続回復時に自動同期します。");
    }catch(offlineError){setStatus(offlineError.message||"端末への保存に失敗しました。",true);}
    finally{saving=false;}
    return;
  }
  try {

    saving =
      true;


    const markRows = buildMarksForAnswerQuestion(answer, question);
    const { error: saveError } = await DB.rpc("save_answer_marking", {
      p_answer_sheet_id: answer.id,
      p_layout_box_id: question.id,
      p_question_id: question.questionId || null,
      p_score: value,
      p_marks: markRows
    });
    if (saveError) throw saveError;

    const existing = findScore(answer.id, question.id);
    const savedAt = new Date().toISOString();
    if (existing) {
      Object.assign(existing, {
        question_id: question.questionId || null,
        marked_by: teacherUserId,
        score: value,
        status: "marked",
        marked_at: savedAt
      });
    } else {
      scores.push({
        answer_sheet_id: answer.id,
        layout_box_id: question.id,
        question_id: question.questionId || null,
        marked_by: teacherUserId,
        score: value,
        status: "marked",
        marked_at: savedAt
      });
    }
    answer.status = "marking";


    if (state) {

      state.textContent =
        "採点済み";


      state.className =
        "score-status marked";

    }


    numericBuffer =
      "";


    updateProgress();
    updateAllCardTotals();
    if(navigator.onLine)await persistOfflineSessionState();

    if (navigator.onLine && sharedMarkingEnabled && isQuestionMarked(question)) {
      await advanceSharedMarkingQuestion();
    } else {
      if (!sharedMarkingEnabled && isAllMarked() && !finalized) {
        await finalizeAnswerStatuses();
      }
      if (autoNext) await moveToNextAnswer();
    }


  } catch (error) {

    console.error("save score:", error);
    const networkFailure = !navigator.onLine || error instanceof TypeError ||
      /network|fetch|connection|timeout|通信|接続/i.test(String(error?.message || ""));
    if (networkFailure) {
      try {
        const pendingMarks = buildMarksForAnswerQuestion(answer, question);
        await enqueueOfflineMark({
          answer_sheet_id: answer.id,
          layout_box_id: question.id,
          question_id: question.questionId || null,
          score: value,
          marks: pendingMarks
        });
        const existing = findScore(answer.id, question.id);
        if (existing) Object.assign(existing, { score:value, status:"marked", offline_pending:true });
        else scores.push({ answer_sheet_id:answer.id, layout_box_id:question.id, question_id:question.questionId||null, score:value, status:"marked", offline_pending:true });
        if (state) { state.textContent = "端末に保存（未同期）"; state.className = "score-status pending"; }
        updateProgress(); updateAllCardTotals();
        setStatus("通信が切れたため採点内容を端末に保存しました。接続回復時に同期します。");
        if (autoNext) await moveToNextAnswer();
      } catch (queueError) {
        setStatus("通信に失敗し、端末保存もできませんでした。採点内容を控えて再試行してください。", true);
      }
    } else {
      setStatus(error.message || "採点を保存できませんでした。", true);
    }

  } finally {

    saving =
      false;

  }

}


/* =========================================================
   SAVE MARKS
========================================================= */

function buildMarksForAnswerQuestion(answer, question) {
  return marks
    .filter(mark =>
      mark.answer_sheet_id === answer.id &&
      mark.layout_box_id === question.id
    )
    .map(mark => ({
      id: mark.id,
      object_type: mark.object_type,
      text_value: mark.text_value || null,
      color: mark.color || "#d00000",
      font_size: Number(mark.font_size) || 32,
      font_family: mark.font_family || "sans-serif",
      stroke_width: Number(mark.stroke_width) || 3,
      x: Number(mark.x) || 0,
      y: Number(mark.y) || 0,
      width: Number(mark.width) || 40,
      height: Number(mark.height) || 40,
      points: mark.points ?? null
    }));
}


function calculateAnswerPageCapacity(question) {
  const width = Math.max(320, answerTableWrap?.clientWidth || window.innerWidth) - 20;
  const minCardWidth = window.innerWidth < 700 ? 145 : 180;
  const columns = Math.max(1, Math.floor((width + 8) / (minCardWidth + 8)));
  const cardWidth = (width - (columns - 1) * 8) / columns;
  const aspect = Math.max(0.18, Number(question.width) / Math.max(1, Number(question.height)));
  const imageHeight = cardWidth / aspect;
  const cardHeight = Math.max(150, imageHeight + 100);
  const availableHeight = Math.max(220, window.innerHeight - 350);
  const rows = Math.max(1, Math.floor((availableHeight + 8) / (cardHeight + 8)));
  return Math.max(1, columns * rows);
}
function getAnswerPageCount() { return Math.max(1, Math.ceil(answers.length / Math.max(1, answerPageCapacity))); }
function firstUnmarkedIndexOnPage(pageIndex) {
  const start = pageIndex * answerPageCapacity, end = Math.min(answers.length, start + answerPageCapacity);
  for (let i = start; i < end; i++) if (findScore(answers[i].id, questions[questionIndex]?.id)?.status !== "marked") return i;
  return start;
}
async function applyBulkMark(type) {
  if (saving) return;
  const selected = [...answerTableWrap.querySelectorAll(".answer-card")].filter(card => card.querySelector(".answer-select")?.checked);
  if (!selected.length) { setStatus("答案を選択してください。", true); return; }
  const question = questions[questionIndex];
  if (!(Number(question.points) > 0)) {
    setStatus("この解答欄の配点が0点です。配点設定で配点を登録してください。", true);
    return;
  }
  const scoreValue = type === "x" ? 0 : type === "triangle" ? Math.round(Number(question.points) * 0.5 * 10) / 10 : Number(question.points);
  saving = true; let saved = 0;
  try {
    for (const card of selected) {
      const answer = card._answer;
      let pendingSync=!navigator.onLine;
      const markArea = card.querySelector(".answer-image-area");
      const rect = markArea?.getBoundingClientRect() || { width: 220, height: 60 };
      const fittedSize = Math.max(10, Math.min(rect.width * 0.94, rect.height * 0.94));
      const mark = {
        id: crypto.randomUUID(),
        answer_sheet_id: answer.id,
        layout_box_id: question.id,
        question_id: question.questionId || null,
        object_type: type,
        text_value: null,
        color: "#d00000",
        font_size: fittedSize,
        font_family: "sans-serif",
        stroke_width: 3,
        x: 0.5,
        y: 0.5,
        width: fittedSize / Math.max(1, rect.width),
        height: fittedSize / Math.max(1, rect.height),
        points: null
      };
      marks = marks.filter(item => !(item.answer_sheet_id === answer.id && item.layout_box_id === question.id)); marks.push(mark);
      if(!navigator.onLine){
        await enqueueOfflineMark({answer_sheet_id:answer.id,layout_box_id:question.id,question_id:question.questionId||null,score:scoreValue,marks:buildMarksForAnswerQuestion(answer,question)});
      }else{
        try{
          const result = await DB.rpc("save_answer_marking", { p_answer_sheet_id: answer.id, p_layout_box_id: question.id, p_question_id: question.questionId || null, p_score: scoreValue, p_marks: buildMarksForAnswerQuestion(answer, question) });
          if (result.error) throw result.error;
        }catch(saveError){
          if(saveError instanceof TypeError||/network|fetch|connection|timeout|通信|接続/i.test(String(saveError?.message||""))){
            pendingSync=true;
            await enqueueOfflineMark({answer_sheet_id:answer.id,layout_box_id:question.id,question_id:question.questionId||null,score:scoreValue,marks:buildMarksForAnswerQuestion(answer,question)});
          }else throw saveError;
        }
      }
      const existing = findScore(answer.id, question.id);
      const row = { answer_sheet_id: answer.id, layout_box_id: question.id, question_id: question.questionId || null, marked_by: teacherUserId, score: scoreValue, status: "marked", offline_pending:pendingSync, marked_at: new Date().toISOString() };
      if (existing) Object.assign(existing, row); else scores.push(row);
      answer.status = "marking";
      if (card._scoreState) { card._scoreState.textContent = pendingSync ? "端末に保存（未同期）" : "採点済み"; card._scoreState.className = pendingSync ? "score-status pending" : "score-status marked"; }
      if (card._scoreInput) card._scoreInput.value = String(scoreValue);
      card.querySelector(".answer-select").checked = false; card.classList.remove("selected");
      const area = card.querySelector(".answer-image-area"); if (area) { area.querySelectorAll(".mark-object").forEach(el => el.remove()); renderMarksForCard(area, answer, question); }
      saved++;
    }
    updateProgress(); updateAllCardTotals(); if(navigator.onLine)await persistOfflineSessionState(); setStatus(saved + "件を一括採点しました。"+(navigator.onLine?"":" 端末に保存済み（未同期）"));
    if (navigator.onLine && sharedMarkingEnabled && isQuestionMarked(question)) {
      await advanceSharedMarkingQuestion();
    } else {
      activeAnswerIndex = Math.max(...selected.map(card => Number(card.dataset.index)));
      await moveToNextAnswer();
    }
  } catch (error) { console.error("bulk marking:", error); setStatus("一括採点を保存できませんでした: " + (error.message || "エラー") + "（" + saved + "件保存済み）", true); }
  finally { saving = false; }
}
/* =========================================================
   MOVE NEXT ANSWER
========================================================= */

async function moveToNextAnswer() {
  let nextIndex = -1;
  for (let offset = 1; offset <= answers.length; offset++) {
    const index = (activeAnswerIndex + offset) % answers.length;
    if (findScore(answers[index].id, questions[questionIndex].id)?.status !== "marked") { nextIndex = index; break; }
  }
  if (nextIndex >= 0) {
    const nextPage = Math.floor(nextIndex / answerPageCapacity);
    if (nextPage !== answerPageIndex) { answerPageIndex = nextPage; activeAnswerIndex = nextIndex; await renderQuestion(); }
    else { activeAnswerIndex = nextIndex; updateActiveCard(); getActiveCard()?.querySelector(".score-input")?.focus(); }
    numericBuffer = ""; return;
  }
  if (isQuestionMarked(questions[questionIndex])) {
    if (questionIndex < questions.length - 1) { questionIndex++; answerPageIndex = 0; activeAnswerIndex = firstUnmarkedIndexOnPage(0); await renderQuestion(); setStatus(questions[questionIndex].label + " へ進みました。"); }
    else setStatus("全答案・全設問の採点が完了しました。");
    return;
  }
  if (answerPageIndex < getAnswerPageCount() - 1) { answerPageIndex++; activeAnswerIndex = firstUnmarkedIndexOnPage(answerPageIndex); await renderQuestion(); }
}


/* =========================================================
   ACTIVE CARD
========================================================= */

function getActiveCard() {

  return document.querySelector(
    `.answer-card[data-index="${activeAnswerIndex}"]`
  );

}


function updateActiveCard() {
  document.querySelectorAll(".answer-card").forEach(card => {
    card.classList.toggle("active", Number(card.dataset.index) === activeAnswerIndex);
  });
}


/* =========================================================
   SCORE FIND
========================================================= */

function findScore(
  answerId,
  questionId
) {

  return scores.find(
    score =>
      score.answer_sheet_id ===
        answerId &&
      score.layout_box_id ===
        questionId
  ) ||
  null;

}


/* =========================================================
   PROGRESS
========================================================= */

function updateProgress() {
  const total = answers.length * questions.length;
  let completed = 0;
  const missingPoints = questions.filter(question => !(Number(question.points) > 0)).length;

  answers.forEach(answer => questions.forEach(question => {
    if (Number(question.points) > 0 && findScore(answer.id, question.id)?.status === "marked") completed++;
  }));

  const percent = total > 0 ? Math.round(completed / total * 100) : 0;
  if (progressBar) progressBar.style.width = percent + "%";
  if (progressText) {
    progressText.textContent = missingPoints
      ? completed + " / " + total + "件　配点未設定 " + missingPoints + "件"
      : completed + " / " + total + "件";
  }

  const ready = !sharedMarkingEnabled && total > 0 && completed === total && missingPoints === 0;
  completeElement?.classList.toggle("show", ready);
  const finalizeButton = $("finalizeButton");
  if (finalizeButton) {
    // 共有採点中は個々の先生の担当完了をテスト全体の完了と誤認させない。
    finalizeButton.hidden = sharedMarkingEnabled;
    finalizeButton.disabled = !ready || finalizing || finalized;
    finalizeButton.textContent = finalized ? "成績処理済み" : "成績処理を確認";
  }
  if (sharedMarkingEnabled) {
    completeElement?.classList.remove("show");
  } else if (missingPoints) setStatus("配点が未設定の解答欄があります。配点を登録してから採点してください。", true);
  else if (ready && !finalized && !finalizing) setStatus("全答案の採点が完了しました。成績処理を開始します。");
}

/* =========================================================
   FINALIZE ANSWER STATUS
========================================================= */

async function finalizeAnswerStatuses() {

  if (finalizing) return;
  if (!navigator.onLine) {
    setStatus("オフライン中は答案を確定できません。未同期データの同期完了後に実行してください。", true);
    return;
  }
  const pendingOffline = await getOfflineMarks();
  if (pendingOffline.length) {
    setStatus("未同期の採点が " + pendingOffline.length + " 件あります。同期完了まで答案の確定はできません。", true);
    return;
  }
  finalizing = true;

  try {
    const { data, error } = await DB.rpc(
      "finalize_test_answer_statuses",
      { p_test_id: testId }
    );

    if (error) throw error;

    const finalizedCount = Number(data) || 0;
    if (finalizedCount <= 0) {
      setStatus("成績処理は保留中です。配点・全答案・採点状況を確認してください。", true);
      return;
    }
    finalized = true;
    answers.forEach(answer => {
      answer.status = "marked";
    });
    const finalizeButton = $("finalizeButton");
    if (finalizeButton) {
      finalizeButton.disabled = true;
      finalizeButton.textContent = "成績処理済み";
    }
    const summaryLink = $("summaryLink");
    if (summaryLink) {
      summaryLink.hidden = false;
      summaryLink.href = "/teacher/results/summary?test=" + encodeURIComponent(testId);
    }
    const publishLink = $("publishLink");
    if (publishLink) {
      publishLink.hidden = false;
      publishLink.href = "/teacher/tests/publish?test=" + encodeURIComponent(testId);
    }

    setStatus(
      finalizedCount > 0
        ? `成績処理が完了しました（教科別答案 ${finalizedCount} 件）。公開準備が整いました。公開は先生が手動で行ってください。`
        : "成績処理が完了しました。公開は先生が手動で行ってください。"
    );
  } catch (error) {
    console.error("finalize answer statuses:", {
      message: error?.message,
      code: error?.code,
      details: error?.details,
      hint: error?.hint,
      error
    });
    const finalizeButton = $("finalizeButton");
    if (finalizeButton) finalizeButton.disabled = false;
    const detail = [
      error?.message || "原因不明のエラー",
      error?.code ? "code=" + error.code : "",
      error?.hint ? "hint=" + error.hint : ""
    ].filter(Boolean).join(" / ");
    setStatus(
      "答案の確定に失敗しました: " + detail,
      true
    );
  } finally {
    finalizing = false;
  }

}

/* =========================================================
   QUESTION COMPLETE
========================================================= */

function isQuestionMarked(
  question
) {

  if (!question) {

    return false;

  }


  return answers.length > 0 && Number(question.points) > 0 && answers.every(answer =>
    findScore(answer.id, question.id)?.status === "marked"
  );

}


/* =========================================================
   ALL COMPLETE
========================================================= */

function isAllMarked() {

  return questions.length > 0 && questions.every(question => isQuestionMarked(question));

}


/* =========================================================
   KEYBOARD CLEAR
========================================================= */

function clearKeyboard() {

  numericBuffer =
    "";

}


/* =========================================================
   MARK LABEL
========================================================= */

function markLabel(
  type
) {

  const labels = {

    circle:
      "○",

    x:
      "×",

    triangle:
      "△",

    text:
      "文字",

    pen:
      "ペン"

  };


  return labels[
    type
  ] ||
  type ||
  "";

}


/* =========================================================
   IMAGE WAIT
========================================================= */

function waitForImage(
  image
) {

  return new Promise(
    (
      resolve,
      reject
    ) => {

      if (
        image.complete &&
        image.naturalWidth >
          0
      ) {

        resolve();

        return;

      }


      image.onload =
        resolve;


      image.onerror =
        () =>
          reject(
            new Error(
              "画像を読み込めませんでした。"
            )
          );

    }
  );

}


/* =========================================================
   STATUS
========================================================= */

function setStatus(
  message,
  error = false
) {

  if (!statusElement) {

    return;

  }


  statusElement.textContent =
    message;


  statusElement.className =
    error
      ? "status error"
      : "status";

}


function showFatal(
  message
) {

  setStatus(
    message,
    true
  );


  if (answerTableWrap) {

    answerTableWrap.innerHTML = `

      <div
        style="
          padding:50px;
          text-align:center;
          color:#b42318;
        "
      >

        ${escapeHtml(
          message
        )}

        <br><br>

        <a
          href="/teacher/marking"
          class="btn"
        >
          採点一覧へ戻る
        </a>

      </div>

    `;

  }

}


/* =========================================================
   CSS ESCAPE
========================================================= */

function cssEscape(
  value
) {

  const text =
    String(
      value ??
      ""
    );


  if (
    window.CSS &&
    typeof window.CSS.escape ===
      "function"
  ) {

    return window.CSS.escape(
      text
    );

  }


  return text.replace(
    /[^a-zA-Z0-9_-]/g,
    "\\$&"
  );

}


/* =========================================================
   NUMBER
========================================================= */

function formatNumber(
  value
) {

  const number =
    Number(
      value
    );


  if (
    !Number.isFinite(
      number
    )
  ) {

    return "0";

  }


  return Number.isInteger(
    number
  )
    ? String(
        number
      )
    : number.toFixed(
        1
      );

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
