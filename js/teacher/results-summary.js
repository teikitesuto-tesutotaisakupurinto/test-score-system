
"use strict";

/* =========================================================
   結果総括表

   ・生徒ごとに最新答案を使用
   ・answer枠だけを集計
   ・QR / 氏名 / 小計 / 合計は除外
   ・marked済みscoreだけ集計
   ・順位は合計点降順
   ・results_publishedはこの画面では変更しない
========================================================= */

let DB = null;

let testId = null;

let currentTest = null;

let students = [];

let boxes = [];

let scores = [];

let rows = [];

let testSubjects = [];


function readSummaryBoxPoints(value) {
  if (value && typeof value === "object") {
    const candidate = value.value ?? value.points ?? value.score ?? value.max_points;
    const number = Number(candidate);
    return Number.isFinite(number) ? number : 0;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/* =========================================================
   DOM
========================================================= */

const testSelect =
  document.getElementById(
    "testSelect"
  );


const resultBody =
  document.getElementById(
    "resultBody"
  );


const statusElement =
  document.getElementById(
    "status"
  );


const summaryCards =
  document.getElementById(
    "summaryCards"
  );


const summaryCardGrid =
  document.getElementById(
    "summaryCardGrid"
  );


const summaryTableCard =
  document.getElementById(
    "summaryTableCard"
  );


const testInformation =
  document.getElementById(
    "testInformation"
  );

const analysisCard = document.getElementById("analysisCard");
const distributionAnalysis = document.getElementById("distributionAnalysis");
const questionAnalysis = document.getElementById("questionAnalysis");
const groupAnalysis = document.getElementById("groupAnalysis");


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


    const teacherName =
      document.getElementById(
        "teacherName"
      );


    if (teacherName) {

      teacherName.textContent =
        auth.profile?.name ||
        "先生";

    }


    setupEvents();


    await loadTests();


  } catch (error) {

    console.error(
      "results-summary:",
      error
    );


    showError(
      error.message ||
      "成績集計を読み込めませんでした。"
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

      testId =
        testSelect.value ||
        null;


      await loadResults();

    }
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


  resultBody?.addEventListener("click", event => {
    const button = event.target.closest("[data-download-student-report]");
    if (!button) return;
    downloadIndividualStudentReport(Number(button.dataset.downloadStudentReport));
  });

  resultBody?.addEventListener("change", event => {
    if (event.target.matches("[data-select-report-all]")) {
      resultBody.querySelectorAll("[data-select-report]").forEach(input => { input.checked = event.target.checked; });
    }
    if (event.target.matches("[data-select-report]")) {
      const all = [...resultBody.querySelectorAll("[data-select-report]")];
      const master = document.getElementById("selectAllStudentReports");
      if (master) master.checked = all.length > 0 && all.every(input => input.checked);
    }
  });
  document.getElementById("downloadSelectedReportsZip")?.addEventListener("click", () => exportStudentReportsZip(false));
  document.getElementById("downloadAllReportsZip")?.addEventListener("click", () => exportStudentReportsZip(true));

  document.getElementById("printButton")?.addEventListener("click", () => window.print());
  document.getElementById("downloadPdfButton")?.addEventListener("click", downloadTeacherSummaryPdf);
  document.getElementById("downloadExcelButton")?.addEventListener("click", exportExcel);


  document
    .getElementById(
      "exportCsvButton"
    )
    ?.addEventListener(
      "click",
      exportCsv
    );

}


function resultsAreAvailable() {
  return !!currentTest && rows.length > 0;
}

function resultsAreComplete() {
  return resultsAreAvailable() && rows.every(row => row.isFullyMarked);
}

async function downloadTeacherSummaryPdf() {
  if (!resultsAreAvailable() || !currentTest) {
    setStatus("PDFにする集計結果がありません。", true);
    return;
  }
  if (!window.jspdf?.jsPDF || typeof window.html2canvas !== "function") {
    setStatus("PDF作成ライブラリを読み込めませんでした。", true);
    return;
  }
  const button = document.getElementById("downloadPdfButton");
  if (button) { button.disabled = true; button.textContent = "PDFを作成しています..."; }
  const report = buildTeacherSummaryReport();
  report.style.position = "fixed";
  report.style.left = "-12000px";
  report.style.top = "0";
  report.style.zIndex = "-1";
  document.body.appendChild(report);
  try {
    const canvas = await window.html2canvas(report, {
      scale: 2, useCORS: true, backgroundColor: "#ffffff", logging: false,
      width: report.scrollWidth, height: report.scrollHeight
    });
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape", compress: true });
    const margin = 4, pageWidth = 297, pageHeight = 210;
    const contentWidth = pageWidth - margin * 2;
    const contentHeight = pageHeight - margin * 2;
    const scaledHeight = canvas.height * contentWidth / canvas.width;
    const pageCanvasHeight = Math.max(1, Math.floor(canvas.width * contentHeight / contentWidth));
    let sourceY = 0, pageIndex = 0;
    while (sourceY < canvas.height) {
      const sliceHeight = Math.min(pageCanvasHeight, canvas.height - sourceY);
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = sliceHeight;
      const context = pageCanvas.getContext("2d");
      if (!context) throw new Error("PDFページを描画できません。");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      context.drawImage(canvas, 0, sourceY, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);
      if (pageIndex > 0) pdf.addPage();
      const image = pageCanvas.toDataURL("image/jpeg", 0.96);
      const imageHeight = sliceHeight * contentWidth / canvas.width;
      pdf.addImage(image, "JPEG", margin, margin, contentWidth, Math.min(contentHeight, imageHeight), undefined, "FAST");
      sourceY += sliceHeight;
      pageIndex++;
    }
    const filename = String(currentTest.name || "結果総括表").replace(/[\\/:*?"<>|]/g, "_") + "_結果総括表.pdf";
    pdf.save(filename);
  } catch (error) {
    console.error("teacher summary pdf:", error);
    setStatus("結果総括表PDFを作成できませんでした。", true);
  } finally {
    report.remove();
    if (button) { button.disabled = false; button.textContent = "正式な結果総括表PDF"; }
  }
}

function buildTeacherSummaryReport() {
  const report = document.createElement("article");
  report.style.cssText = "width:1120px;padding:12px 16px;background:#fff;color:#1f2933;font-family:'Noto Sans JP',Arial,sans-serif;box-sizing:border-box;";
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const average = rows.length ? total / rows.length : 0;
  const high = rows.length ? Math.max(...rows.map(row => row.total)) : 0;
  const low = rows.length ? Math.min(...rows.map(row => row.total)) : 0;
  const variance = rows.length ? rows.reduce((sum, row) => sum + Math.pow(row.total - average, 2), 0) / rows.length : 0;
  const sd = Math.sqrt(variance);
  const averageRate = rows[0]?.maxScore > 0 ? average / rows[0].maxScore * 100 : 0;
  const safe = value => escapeHtml(value ?? "—");
  const subjectHeads = testSubjects.map(subject => "<th>" + safe(subject.subject_name) + "</th>").join("");
  const standardHeads = "<th>総合偏差値</th>";
  const body = rows.map(row => {
    const subjectCells = row.subjectResults.map(item => "<td class=\"num\">" + (item.hasAnswer ? formatNumber(item.score) + " / " + formatNumber(item.maxScore) : "未受験") + "</td>").join("");
    return "<tr><td>" + safe(row.student.student_no) + "</td><td class=\"name\">" + safe(row.student.name) + "</td>" + subjectCells + "<td class=\"num strong\">" + formatNumber(row.total) + " / " + formatNumber(row.maxScore) + "</td><td class=\"num\">" + row.percentage.toFixed(1) + "%</td><td class=\"num\">" + (row.standardScoreOverall == null ? "—" : formatNumber(row.standardScoreOverall)) + "</td><td class=\"num\">" + row.rank + "</td></tr>";
  }).join("");
  const incompleteCount = rows.filter(row => !row.isFullyMarked).length;
  const issued = new Date().toLocaleDateString("ja-JP");
  report.innerHTML = `
    <style>

      .formal-summary *{box-sizing:border-box}
      .formal-summary .report-head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:2px}
      .formal-summary .issued{text-align:right;font-size:9px;padding-top:0}
      .formal-summary .eyebrow{font-size:10px;letter-spacing:1px;color:#334b5c;text-align:center}
      .formal-summary h1{font-size:18px;text-align:center;margin:2px 0 5px;padding:4px 0;border-top:1px solid #222;border-bottom:2px solid #222;letter-spacing:2px}
      .formal-summary .meta{display:flex;justify-content:space-between;gap:8px;font-size:9px;color:#111;margin:4px 0 6px}
      .formal-summary .stats{display:grid;grid-template-columns:repeat(5,1fr);gap:0;margin:4px 0 6px;border:1px solid #333}
      .formal-summary .stat{border-right:1px solid #333;padding:4px 5px;text-align:center;background:#fff}
      .formal-summary .stat:last-child{border-right:0}
      .formal-summary .stat.best{background:#edf6f9}
      .formal-summary .stat-label{font-size:10px;color:#333}
      .formal-summary .stat-value{font-size:15px;font-weight:800;margin-top:2px}
      .formal-summary .best-word{display:none}
      .formal-summary table{width:100%;border-collapse:collapse}
      .formal-summary th,.formal-summary td{border:1px solid #333;padding:3px 4px;font-size:8px}
      .formal-summary th{background:#dceef4;text-align:center}
      .formal-summary td.num{text-align:center;white-space:nowrap}
      .formal-summary td.name{text-align:left;white-space:nowrap}
      .formal-summary td.strong{font-weight:800}
      .formal-summary .foot{font-size:8px;color:#333;margin-top:3px;text-align:right}
    </style>
    <div class="formal-summary">
      <div class="report-head"><div class="issued">発行日　${issued}</div></div>
      <div class="eyebrow">成績資料</div>
      <h1>テスト結果総括表</h1>
      <div class="meta"><span>テスト：${safe(currentTest.name)}</span><span>教科：${safe(currentTest.subject)}　学年：${safe(currentTest.grade)}</span><span>発行日：${issued}</span></div>
      <div style="font-size:9px;margin:3px 0 5px;color:${incompleteCount ? "#9a3412" : "#166534"}">${incompleteCount ? "暫定集計：採点未完了 " + incompleteCount + " 名を含みます。" : "採点完了済みの確定集計です。"}</div>
      <div class="stats">
        <div class="stat best"><div class="best-word">BEST</div><div class="stat-label">平均点</div><div class="stat-value">${formatNumber(average)}点</div></div>
        <div class="stat"><div class="stat-label">受験者数</div><div class="stat-value">${rows.length}名</div></div>
        <div class="stat"><div class="stat-label">最高点</div><div class="stat-value">${formatNumber(high)}点</div></div>
        <div class="stat"><div class="stat-label">最低点</div><div class="stat-value">${formatNumber(low)}点</div></div>
        <div class="stat"><div class="stat-label">標準偏差</div><div class="stat-value">${sd.toFixed(2)}</div></div>
      </div>
      <table class="report-table">
        <thead><tr><th>生徒番号</th><th>氏名</th>${subjectHeads}<th>総合点</th><th>得点率</th><th>総合偏差値</th><th>総合順位</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
      <div class="foot">平均得点率：${averageRate.toFixed(1)}%　／　この総括表は公開操作とは独立して作成された集計資料です。</div>
    </div>
  `;
  return report;
}

/* =========================================================
   TESTS
========================================================= */

async function loadTests() {

  const data = await fetchAllSummaryRows(() => DB.from("tests")
    .select("id,name,subject,grade,class_name,max_score,results_published,results_published_at,created_at")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false }));


  const tests =
    data || [];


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
                ]
                  .filter(Boolean)
                  .join(" / ")
              )}

            </option>

          `
        )
        .join("")
    }

  `;


  const params =
    new URLSearchParams(
      location.search
    );


  const requested =
    params.get(
      "test"
    );


  const selectedTest = requested && tests.some(test => test.id === requested)
    ? requested
    : (tests[0]?.id || "");

  if (selectedTest) {
    testId = selectedTest;
    testSelect.value = selectedTest;
    await loadResults();
  } else {
    setStatus("登録されているテストがありません。");
  }

}


/* =========================================================
   LOAD RESULTS
========================================================= */

async function loadResults() {

  clearResults();


  if (!testId) {

    setStatus(
      "テストを選択してください。"
    );

    return;

  }


  try {

    setStatus(
      "成績を集計しています..."
    );


    await loadTest();

    await loadSubjects();

    await loadBoxes();


    const answerSheets =
      await loadAnswerSheets();


    if (!answerSheets.length) {

      renderEmpty(
        "生徒に紐付いた答案がありません。"
      );

      return;

    }


    await loadStudents(
      answerSheets
    );


    await loadScores(
      answerSheets
    );


    buildRows(
      answerSheets
    );


    renderInformation();

    renderSummary();

    renderAnalysis();

    renderTable();


    const total =
      rows.length;


    const marked =
      rows.filter(
        row =>
          row.isFullyMarked
      ).length;


    if (
      currentTest.results_published
    ) {

      setStatus(
        `結果確定・公開済み：${total}名`
      );

    } else if (
      marked ===
      total
    ) {

      setStatus(
        `全${total}名の結果を集計済み。採点済みです。公開は先生が公開設定画面で操作してください。`
      );

    } else {

      setStatus(
        `${total}名中 ${marked}名が採点完了。結果はまだ確定していません。`
      );

    }


  } catch (error) {

    console.error(
      "loadResults:",
      error
    );


    showError(
      error.message ||
      "成績を取得できませんでした。"
    );

  }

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
        max_score,
        test_date,
        results_published,
        results_published_at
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


  currentTest =
    data;

}


/* =========================================================
   BOXES
========================================================= */

async function loadSubjects() {
  const { data, error } = await DB.from("test_subjects")
    .select("id,subject_name,sort_order")
    .eq("test_id", testId)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  testSubjects = data || [];
  if (!testSubjects.length) testSubjects = [{ id: "__legacy__", subject_name: currentTest.subject || "教科" }];
}

async function loadBoxes() {

  const data = await fetchAllSummaryRows(() => DB.from("layout_boxes")
    .select("id,label,points,question_id,box_type,box_role,page_no,sort_order,major_no,parent_box_id,subtotal_group,subject_id")
    .eq("test_id", testId)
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


  boxes =
    (data || [])
      .filter(box => {
        if (String(box.box_type || "").trim().toLowerCase() !== "answer") return false;
        const role = String(box.box_role || "answer").trim();
        const label = String(box.label || "").trim();
        return ["answer", "minor"].includes(role) &&
          !excluded.has(label);
      });

}


/* =========================================================
   ANSWERS
========================================================= */

async function fetchAllSummaryRows(buildQuery, pageSize = 1000) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

async function loadAnswerSheets() {
  const data = await fetchAllSummaryRows(() => DB
    .from("answer_sheets")
    .select("id,student_id,subject_id,status,uploaded_at,created_at")
    .eq("test_id", testId)
    .not("student_id", "is", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false }));

  // 最新答案を生徒×教科単位で選ぶ。
  const latest = new Map();
  data.forEach(answer => {
    if (!answer.student_id) return;
    const key = answer.student_id + ":" + (answer.subject_id || "__legacy__");
    if (!latest.has(key)) latest.set(key, answer);
  });
  return [...latest.values()];
}

/* =========================================================
   STUDENTS
========================================================= */

async function loadStudents(
  answerSheets
) {

  const ids =
    [
      ...new Set(
        answerSheets
          .map(
            answer =>
              answer.student_id
          )
          .filter(Boolean)
      )
    ];


  if (!ids.length) {

    students =
      [];

    return;

  }


  students = [];
  for (let start = 0; start < ids.length; start += 300) {
    const { data, error } = await DB.from("students")
      .select("id,student_no,name,grade,class_name,municipality,school_name")
      .in("id", ids.slice(start, start + 300));
    if (error) throw error;
    students.push(...(data || []));
  }

}


/* =========================================================
   SCORES
========================================================= */

async function loadScores(
  answerSheets
) {

  const ids =
    answerSheets.map(
      answer =>
        answer.id
    );


  if (!ids.length) {

    scores =
      [];

    return;

  }


  scores =
    [];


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


    const data = await fetchAllSummaryRows(() => DB.from("canonical_answer_scores")
      .select("answer_sheet_id,layout_box_id,score,status")
      .in("answer_sheet_id", chunk)
      .order("answer_sheet_id", { ascending: true })
      .order("layout_box_id", { ascending: true }));

    scores.push(...data);

  }

}


/* =========================================================
   BUILD ROWS
========================================================= */

function buildRows(answerSheets) {
  const studentMap = new Map(students.map(student => [student.id, student]));
  const scoreMap = new Map();
  scores.forEach(score => {
    if (["marked", "published"].includes(String(score.status || "").toLowerCase())) {
      scoreMap.set(score.answer_sheet_id + ":" + score.layout_box_id, Number(score.score) || 0);
    }
  });

  const answerMapByStudent = new Map();
  answerSheets.forEach(answer => {
    if (!answerMapByStudent.has(answer.student_id)) answerMapByStudent.set(answer.student_id, new Map());
    answerMapByStudent.get(answer.student_id).set(answer.subject_id || (testSubjects.length === 1 ? testSubjects[0].id : "__legacy__"), answer);
  });

  const maxScore = boxes.reduce((sum, box) => sum + readSummaryBoxPoints(box.points), 0);
  rows = [...answerMapByStudent.entries()].map(([studentId, answerMap]) => {
    const student = studentMap.get(studentId);
    if (!student) return null;
    const questionScores = boxes.map(box => {
      const answer = answerMap.get(box.subject_id || (testSubjects.length === 1 ? testSubjects[0].id : "__legacy__"));
      return answer ? (scoreMap.get(answer.id + ":" + box.id) || 0) : 0;
    });
    const total = questionScores.reduce((sum, value) => sum + Number(value || 0), 0);
    const subjectResults = testSubjects.map(subject => {
      const subjectBoxes = boxes.filter(box => (box.subject_id || (testSubjects.length === 1 ? testSubjects[0].id : "__legacy__")) === subject.id);
      const answer = answerMap.get(subject.id) || null;
      const subjectMax = subjectBoxes.reduce((sum, box) => sum + readSummaryBoxPoints(box.points), 0);
      const score = subjectBoxes.reduce((sum, box) => sum + (answer ? (scoreMap.get(answer.id + ":" + box.id) || 0) : 0), 0);
      const validAllocation = subjectBoxes.length > 0 && subjectBoxes.every(box => readSummaryBoxPoints(box.points) > 0);
      const allScoresSaved = !!answer && subjectBoxes.length > 0 && subjectBoxes.every(box => scoreMap.has(answer.id + ":" + box.id));
      const isComplete = !!answer && ["marked", "published"].includes(answer.status) && validAllocation && allScoresSaved;
      return { subjectId: subject.id, subjectName: subject.subject_name, answer, hasAnswer: !!answer, status: answer?.status || "missing", isComplete, score, maxScore: subjectMax, percentage: subjectMax > 0 ? score / subjectMax * 100 : 0, rank: null, standardScore: null };
    });
    return {
      student,
      answer: [...answerMap.values()][0],
      answersBySubject: answerMap,
      isFullyMarked: subjectResults.length > 0 && subjectResults.every(item => item.isComplete),
      questionScores,
      subjectResults,
      total,
      average: boxes.length ? total / boxes.length : 0,
      maxScore,
      percentage: maxScore > 0 ? total / maxScore * 100 : 0,
      rank: 0
    };
  }).filter(Boolean);

  rows.sort((a, b) => b.total - a.total);
  assignStandardScores();

  let previousScore = null;
  let previousRank = 0;
  rows.forEach((row, index) => {
    if (previousScore !== null && previousScore === row.total) row.rank = previousRank;
    else {
      row.rank = index + 1;
      previousRank = row.rank;
      previousScore = row.total;
    }
  });

  testSubjects.forEach(subject => {
    const eligible = rows.map(row => row.subjectResults.find(item => item.subjectId === subject.id)).filter(item => item && item.hasAnswer);
    const values = eligible.map(item => item.score);
    const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    const variance = values.length ? values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length : 0;
    const deviation = Math.sqrt(variance);
    const ordered = [...eligible].sort((a, b) => b.score - a.score);
    let previous = null;
    let rank = 0;
    ordered.forEach((item, index) => {
      if (previous !== item.score) rank = index + 1;
      item.rank = rank;
      item.standardScore = deviation > 0 ? Math.round((50 + 10 * (item.score - mean) / deviation) * 10) / 10 : 50;
      previous = item.score;
    });
  });
}

/* =========================================================
   INFORMATION
========================================================= */

function renderInformation() {

  if (!testInformation) {

    return;

  }


  testInformation.style.display =
    "block";


  testInformation.innerHTML = `

    <strong>
      ${escapeHtml(
        currentTest.name
      )}
    </strong>

    <br>

    教科：
    ${escapeHtml(
      currentTest.subject ||
      "-"
    )}

    ／

    学年：
    ${escapeHtml(
      currentTest.grade ||
      "-"
    )}

    ／

    満点：
    ${formatNumber(
      currentTest.max_score ||
      rows[0]?.maxScore ||
      0
    )}

    <br>

    結果状態：
    ${
      currentTest.results_published
        ? "公開済み"
        : "未確定"
    }

  `;

}


function assignStandardScores() {
  const scoreFor = group => {
    if (!group.length) return new Map();
    const mean = group.reduce((sum, row) => sum + row.total, 0) / group.length;
    const variance = group.reduce((sum, row) => sum + Math.pow(row.total - mean, 2), 0) / group.length;
    const deviation = Math.sqrt(variance);
    return new Map(group.map(row => [row, deviation > 0 ? Math.round((50 + 10 * (row.total - mean) / deviation) * 10) / 10 : 50]));
  };
  const eligibleRows = rows.filter(row => row.isFullyMarked);
  const overall = scoreFor(eligibleRows);
  rows.forEach(row => { row.standardScoreOverall = overall.get(row) ?? null; });
  for (const [field, output] of [["municipality", "standardScoreMunicipality"], ["school_name", "standardScoreSchool"]]) {
    const groups = new Map();
    eligibleRows.forEach(row => {
      const key = String(row.student[field] || "").trim();
      if (!key) return;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    rows.forEach(row => {
      const key = String(row.student[field] || "").trim();
      const isEligible = ["marked", "published"].includes(row.answer.status);
      const groupScores = key && isEligible ? scoreFor(groups.get(key) || []) : null;
      row[output] = groupScores ? groupScores.get(row) ?? null : null;
    });
  }
}

/* =========================================================
   SUMMARY CARDS
========================================================= */

function renderSummary() {

  if (
    !summaryCards ||
    !summaryCardGrid
  ) {

    return;

  }


  if (!rows.length) {

    summaryCards.style.display =
      "none";

    return;

  }


  const total =
    rows.reduce(
      (
        sum,
        row
      ) =>
        sum +
        row.total,
      0
    );


  const average =
    total /
    rows.length;


  const maxScore =
    rows[0].maxScore;


  const averageRate =
    maxScore > 0
      ? average /
        maxScore *
        100
      : 0;


  const highest =
    Math.max(
      ...rows.map(
        row =>
          row.total
      )
    );

  const lowest =
    Math.min(...rows.map(row => row.total));

  const variance =
    rows.reduce((sum, row) => sum + Math.pow(row.total - average, 2), 0) / rows.length;

  const standardDeviation = Math.sqrt(variance);


  summaryCardGrid.innerHTML = `

    <div class="summary-card">

      <div class="summary-label">
        受験者
      </div>

      <div class="summary-value">
        ${rows.length}人
      </div>

    </div>


    <div class="summary-card">

      <div class="summary-label">
        平均点
      </div>

      <div class="summary-value">
        ${formatNumber(
          average
        )}点
      </div>

    </div>


    <div class="summary-card">

      <div class="summary-label">
        最高点
      </div>

      <div class="summary-value">
        ${formatNumber(
          highest
        )}点
      </div>

    </div>


    <div class="summary-card">

      <div class="summary-label">
        平均得点率
      </div>

      <div class="summary-value">
        ${averageRate.toFixed(
          1
        )}%
      </div>

    </div>

    <div class="summary-card">
      <div class="summary-label">最低点</div>
      <div class="summary-value">${formatNumber(lowest)}点</div>
    </div>

    <div class="summary-card">
      <div class="summary-label">標準偏差</div>
      <div class="summary-value">${standardDeviation.toFixed(2)}</div>
    </div>

  `;


  summaryCards.style.display =
    "block";

}


/* =========================================================
   TABLE
========================================================= */

function renderAnalysis() {
  if (!analysisCard || !distributionAnalysis || !questionAnalysis || !groupAnalysis || !rows.length) return;
  const maxScore = rows[0].maxScore || 0;
  const mean = rows.reduce((sum, row) => sum + row.total, 0) / rows.length;
  const binWidth = maxScore > 0 ? maxScore / 10 : 1;
  const bins = Array.from({length:10}, (_,i)=>({low:i*binWidth,high:(i+1)*binWidth,count:0}));
  rows.forEach(row => {
    const index = Math.min(9, Math.max(0, Math.floor(row.total / binWidth)));
    bins[index].count++;
  });
  const peakCount = Math.max(1, ...bins.map(bin => bin.count));
  distributionAnalysis.innerHTML = "<div class='teacher-distribution'><div class='teacher-distribution-axis'><span>得点帯</span><span>人数</span><span>人数の割合（最大人数を100%）</span></div>" +
    bins.slice().reverse().map(bin => {
      const isMean = mean >= bin.low && (mean < bin.high || bin.high === bins[9].high);
      const share = bin.count / peakCount * 100;
      return "<div class='teacher-distribution-row" + (isMean ? " mean-bin" : "") + "'><span class='range'>" + formatNumber(bin.low) + "～" + formatNumber(bin.high) + "点" + (isMean ? " <b>← 平均</b>" : "") + "</span><span class='count'>" + bin.count + "人</span><span class='bar-track'><i style='width:" + share.toFixed(1) + "%'></i></span></div>";
    }).join("") + "<div class='teacher-distribution-scale'><span>0%</span><span>10%</span><span>20%</span><span>30%</span><span>40%</span><span>50%</span><span>60%</span><span>70%</span><span>80%</span><span>90%</span><span>100%</span></div></div>";

  const ranked = rows.filter(row => row.isFullyMarked).slice().sort((a,b)=>b.total-a.total);
  const groupSize = Math.max(1, Math.ceil(ranked.length * 0.27));
  const upper = ranked.slice(0, groupSize), lower = ranked.slice(-groupSize);
  const stats = boxes.map((box,index) => {
    const max = readSummaryBoxPoints(box.points);
    const values = rows.map(row => Number(row.questionScores[index]) || 0);
    let correct=0, wrong=0, blank=0, partial=0;
    rows.forEach(row => {
      const sid = box.subject_id || (testSubjects.length === 1 ? testSubjects[0].id : "__legacy__");
      const answer = row.answersBySubject.get(sid);
      const record = answer && scores.find(s => s.answer_sheet_id === answer.id && s.layout_box_id === box.id && ["marked","published"].includes(String(s.status||"").toLowerCase()));
      if (!record) blank++;
      else if (max > 0 && Number(record.score) >= max) correct++;
      else if (Number(record.score) <= 0) wrong++;
      else partial++;
    });
    const rate = max > 0 ? values.reduce((s,v)=>s+v,0) / Math.max(1,values.length) / max * 100 : 0;
    const groupRate = group => max > 0 && group.length ? group.reduce((s,row)=>s+(Number(row.questionScores[index])||0)/max,0)/group.length : 0;
    const discrimination = ranked.length >= 4 ? (groupRate(upper)-groupRate(lower))*100 : null;
    return {box,index,max,rate,correct,wrong,blank,partial,discrimination};
  });
  questionAnalysis.innerHTML = "<table class='analysis-table'><thead><tr><th>大問</th><th>設問</th><th>配点</th><th>平均得点率</th><th>正答</th><th>誤答</th><th>無答</th><th>部分点</th><th>識別指数</th></tr></thead><tbody>" +
    stats.map(item => "<tr><td>" + (Number(item.box.major_no)>0 ? "大問"+item.box.major_no : "未分類") + "</td><td>" + escapeHtml(item.box.label || "問"+(item.index+1)) + "</td><td>" + item.max + "</td><td>" + item.rate.toFixed(1) + "%</td><td>" + item.correct + "</td><td>" + item.wrong + "</td><td>" + item.blank + "</td><td>" + item.partial + "</td><td>" + (item.discrimination == null ? "—" : item.discrimination.toFixed(1)) + "</td></tr>").join("") +
    "</tbody></table>";

  const groups = [["市区町村","municipality"],["学校","school_name"]];
  groupAnalysis.innerHTML = groups.map(([label,field]) => {
    const map = new Map();
    rows.filter(row=>row.isFullyMarked).forEach(row=>{
      const name=String(row.student[field]||"").trim();
      if(!name)return;
      if(!map.has(name))map.set(name,[]);
      map.get(name).push(row.total);
    });
    const body=[...map.entries()].sort((a,b)=>a[0].localeCompare(b[0],"ja")).map(([name,values])=>{
      const avg=values.reduce((s,v)=>s+v,0)/values.length;
      return "<tr><td>"+escapeHtml(name)+"</td><td>"+values.length+"</td><td>"+formatNumber(avg)+"</td><td>"+Math.max(...values)+"</td><td>"+Math.min(...values)+"</td></tr>";
    }).join("");
    return "<h4>"+label+"別集計</h4><table class='analysis-table'><thead><tr><th>"+label+"</th><th>人数</th><th>平均点</th><th>最高点</th><th>最低点</th></tr></thead><tbody>"+(body||"<tr><td colspan='5'>集計対象データなし</td></tr>")+"</tbody></table>";
  }).join("");
  analysisCard.style.display = "block";
}

function renderTable() {
  if (!summaryTableCard) return;
  const table = document.getElementById("summaryTable");
  const thead = table?.querySelector("thead");
  if (!table || !thead) return;

  thead.innerHTML = "<tr><th><input id='selectAllStudentReports' type='checkbox' aria-label='全員選択'></th><th>生徒番号</th><th>氏名</th>" +
    testSubjects.map(subject => "<th>" + escapeHtml(subject.subject_name) + "</th>").join("") +
    "<th>総合点</th><th>平均</th><th>得点率</th><th>全体偏差値</th><th>市区町村偏差値</th><th>学校偏差値</th><th>順位</th><th>成績表</th></tr>";

  resultBody.innerHTML = rows.map((row, index) => {
    const subjectCells = row.subjectResults.map(item =>
      "<td>" + (item.isComplete ? formatNumber(item.score) + " / " + formatNumber(item.maxScore) : item.hasAnswer ? "採点・配点未完了" : "未受験") + "</td>"
    ).join("");
    return "<tr><td><input type='checkbox' data-select-report='" + escapeHtml(row.student.id) + "' aria-label='" + escapeHtml(row.student.name || "生徒") + "の成績表を選択'></td>" +
      "<td>" + escapeHtml(row.student.student_no || "") + "</td><td>" + escapeHtml(row.student.name || "") + "</td>" +
      subjectCells + "<td><strong>" + formatNumber(row.total) + " / " + formatNumber(row.maxScore) + "</strong></td>" +
      "<td>" + row.average.toFixed(2) + "</td><td>" + row.percentage.toFixed(1) + "%</td>" +
      "<td>" + (row.standardScoreOverall == null ? "—" : formatNumber(row.standardScoreOverall)) + "</td>" +
      "<td>" + (row.standardScoreMunicipality == null ? "—" : formatNumber(row.standardScoreMunicipality)) + "</td>" +
      "<td>" + (row.standardScoreSchool == null ? "—" : formatNumber(row.standardScoreSchool)) + "</td>" +
      "<td>" + row.rank + "</td><td>" + (row.isFullyMarked ? "集計済み" : "未完了") + "</td><td><button type='button' class='btn' data-download-student-report='" + index + "' " + (row.isFullyMarked ? "" : "disabled") + ">成績表PDF</button></td></tr>";
  }).join("");
  const master = document.getElementById("selectAllStudentReports");
  master?.addEventListener("change", () => {
    resultBody.querySelectorAll("[data-select-report]").forEach(input => { input.checked = master.checked; });
  });
  summaryTableCard.style.display = "block";
}

const teacherReportHistoryCache = new Map();

function teacherReportStats(values, ownValue) {
  const list = values.map(Number).filter(Number.isFinite);
  if (!list.length) return { average: null, standardScore: null, rank: null, count: 0 };
  const average = list.reduce((sum, value) => sum + value, 0) / list.length;
  const variance = list.reduce((sum, value) => sum + Math.pow(value - average, 2), 0) / list.length;
  const deviation = Math.sqrt(variance);
  return {
    average,
    standardScore: deviation > 0 ? Math.round((50 + 10 * (Number(ownValue) - average) / deviation) * 10) / 10 : (list.length === 1 ? 50 : null),
    rank: 1 + list.filter(value => value > Number(ownValue)).length,
    count: list.length
  };
}

function teacherReportBuckets(items, maxScore, scoreField) {
  const buckets = Array.from({ length: 10 }, (_, bucket_no) => ({ bucket_no, count: 0 }));
  items.forEach(item => {
    const score = Number(item[scoreField]) || 0;
    const max = Number(maxScore(item)) || 0;
    if (max <= 0) return;
    const index = Math.min(9, Math.max(0, Math.floor(score / max * 10)));
    buckets[index].count++;
  });
  return buckets;
}

async function loadTeacherStudentReportHistory(studentId) {
  const cacheKey = String(testId) + ":" + String(studentId);
  if (teacherReportHistoryCache.has(cacheKey)) return teacherReportHistoryCache.get(cacheKey);
  const pending = (async () => {
    const mineAnswers = await fetchAllSummaryRows(() => DB.from("answer_sheets")
      .select("test_id,created_at")
      .eq("student_id", studentId)
      .eq("status", "published")
      .neq("test_id", testId)
      .order("created_at", { ascending: false }));
    const historyIds = [...new Set(mineAnswers.map(item => item.test_id).filter(Boolean))];
    if (!historyIds.length) return [];
    const historyTests = await fetchAllSummaryRows(() => DB.from("tests")
      .select("id,name,test_date,grade,class_name,created_at")
      .in("id", historyIds)
      .eq("results_published", true));
    historyTests.sort((a,b) => {
      const ad = a.test_date ? new Date(a.test_date).getTime() : 0;
      const bd = b.test_date ? new Date(b.test_date).getTime() : 0;
      return bd - ad || new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });
    const output = [];
    for (const historyTest of historyTests.slice(0, 4)) {
      const [subjects, boxesForTest, answerSheets] = await Promise.all([
        fetchAllSummaryRows(() => DB.from("test_subjects").select("id,subject_name,sort_order").eq("test_id", historyTest.id).order("sort_order", {ascending:true})),
        fetchAllSummaryRows(() => DB.from("layout_boxes").select("id,points,subject_id,box_type,box_role,label").eq("test_id", historyTest.id)),
        fetchAllSummaryRows(() => DB.from("answer_sheets").select("id,student_id,subject_id,created_at").eq("test_id", historyTest.id).eq("status", "published").not("student_id", "is", null).order("created_at", {ascending:false}))
      ]);
      const answerMap = new Map();
      answerSheets.forEach(answer => {
        const key = answer.student_id + ":" + (answer.subject_id || "__legacy__");
        if (!answerMap.has(key)) answerMap.set(key, answer);
      });
      const answerList = [...answerMap.values()];
      const boxList = boxesForTest.filter(box =>
        String(box.box_type || "").toLowerCase() === "answer" &&
        ["answer","minor"].includes(String(box.box_role || "answer")) &&
        !["QR","氏名","生徒番号","小計","合計"].includes(String(box.label || "").trim())
      );
      const answerIds = answerList.map(answer => answer.id);
      const scoreRows = [];
      for (let offset=0; offset<answerIds.length; offset+=300) {
        const chunk=answerIds.slice(offset,offset+300);
        if (!chunk.length) continue;
        scoreRows.push(...await fetchAllSummaryRows(() => DB.from("canonical_answer_scores")
          .select("answer_sheet_id,score,status").in("answer_sheet_id",chunk).eq("status","marked")));
      }
      const scoreByAnswer = new Map();
      scoreRows.forEach(item => scoreByAnswer.set(item.answer_sheet_id,(scoreByAnswer.get(item.answer_sheet_id)||0)+(Number(item.score)||0)));
      const subjectRecords = [];
      for (const answer of answerList) {
        const subject = subjects.find(item => item.id === answer.subject_id);
        if (!subject) continue;
        const subjectBoxes = boxList.filter(box => box.subject_id === answer.subject_id);
        const max = subjectBoxes.reduce((sum,box)=>sum+readSummaryBoxPoints(box.points),0);
        subjectRecords.push({student_id:answer.student_id,subject_id:answer.subject_id,subject_name:subject.subject_name,score:scoreByAnswer.get(answer.id)||0,max_score:max});
      }
      const subjectStats = new Map();
      subjects.forEach(subject => {
        const records=subjectRecords.filter(item=>item.subject_id===subject.id);
        subjectStats.set(subject.id,teacherReportStats(records.map(item=>item.score),records.find(item=>item.student_id===studentId)?.score));
      });
      const mineSubjects = subjectRecords.filter(item=>item.student_id===studentId);
      if (!mineSubjects.length) continue;
      const totalsByStudent = new Map();
      subjectRecords.forEach(item => {
        const value=totalsByStudent.get(item.student_id)||{score:0,max_score:0};
        value.score+=item.score; value.max_score+=item.max_score; totalsByStudent.set(item.student_id,value);
      });
      const mineTotal=totalsByStudent.get(studentId);
      const totalStats=teacherReportStats([...totalsByStudent.values()].map(item=>item.score),mineTotal.score);
      const subjectsObject={};
      mineSubjects.forEach(item => {
        const stat=subjectStats.get(item.subject_id)||{};
        subjectsObject[item.subject_name]={
          score:item.score,max_score:item.max_score,standard_score:stat.standardScore,
          student_rank:stat.rank,examinee_count:stat.count
        };
      });
      output.push({
        name:historyTest.name,test_date:historyTest.test_date,class_name:historyTest.class_name,
        subjects:subjectsObject,
        overall:{score:mineTotal.score,max_score:mineTotal.max_score,standard_score:totalStats.standardScore,
          student_rank:totalStats.rank,examinee_count:totalStats.count}
      });
    }
    return output;
  })();
  teacherReportHistoryCache.set(cacheKey,pending);
  try { return await pending; }
  catch(error) { teacherReportHistoryCache.delete(cacheKey); throw error; }
}

async function buildTeacherStudentReportData(row) {
  const eligible = rows.filter(candidate =>
    candidate.isFullyMarked &&
    (!currentTest.results_published || candidate.subjectResults.every(item => item.status === "published"))
  );
  const targetSubjects = row.subjectResults.filter(item => item.hasAnswer &&
    (!currentTest.results_published || item.status === "published"));
  if (!targetSubjects.length) throw new Error("成績表に必要な公開済み教科データがありません。");
  const subjectReports = targetSubjects.map(item => {
    const records = eligible.map(candidate => candidate.subjectResults.find(subject => subject.subjectId === item.subjectId))
      .filter(subject => subject && subject.hasAnswer &&
        (!currentTest.results_published || subject.status === "published"));
    const stat = teacherReportStats(records.map(subject => subject.score), item.score);
    return {
      subject_id: item.subjectId,
      subject_name: item.subjectName,
      max_score: item.maxScore,
      score: item.score,
      average_score: stat.average,
      standard_score: stat.standardScore,
      student_rank: stat.rank,
      examinee_count: stat.count
    };
  });
  const totalFor = candidate => candidate.subjectResults
    .filter(item => item.hasAnswer && (!currentTest.results_published || item.status === "published"))
    .reduce((sum,item)=>sum+Number(item.score||0),0);
  const maxFor = candidate => candidate.subjectResults
    .filter(item => item.hasAnswer && (!currentTest.results_published || item.status === "published"))
    .reduce((sum,item)=>sum+Number(item.maxScore||0),0);
  const overallValues = eligible.map(totalFor);
  const ownTotal = totalFor(row);
  const overallStats = teacherReportStats(overallValues, ownTotal);
  const overall = {
    score: ownTotal,
    max_score: maxFor(row),
    average_score: overallStats.average,
    standard_score: overallStats.standardScore,
    student_rank: overallStats.rank,
    examinee_count: overallStats.count
  };
  const subjectDistributions = subjectReports.map(subject => {
    const items = eligible.map(candidate => candidate.subjectResults.find(item => item.subjectId === subject.subject_id))
      .filter(item => item && item.hasAnswer);
    return {
      subject_name: subject.subject_name,
      max_score: subject.max_score,
      own_score: subject.score,
      distribution: teacherReportBuckets(items, item => item.maxScore, "score")
    };
  });
  const totalItems = eligible.map(candidate => ({ score: totalFor(candidate), max_score: maxFor(candidate) }));
  const overallDistribution = {
    max_score: overall.max_score,
    own_score: overall.score,
    distribution: teacherReportBuckets(totalItems, item => item.max_score, "score")
  };
  const history = await loadTeacherStudentReportHistory(row.student.id);
  return { subjects: subjectReports, overall, distributions: {subjects:subjectDistributions,overall:overallDistribution}, history };
}

async function loadQrStickerLogoDataUrl() {
  try {
    const { data, error } = await DB.storage.from("test-files").download("qr-branding/qr-logo");
    if (error) throw error;
    if (!data) throw new Error("QRシール用ロゴが保存されていません。");
    const bitmap = await createImageBitmap(data);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("ロゴ画像を変換できませんでした。");
    context.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    return canvas.toDataURL("image/png");
  } catch (error) {
    console.error("QR sticker logo could not be loaded:", error);
    throw new Error("QRシールと同じ塾ロゴを読み込めませんでした。ロゴの保存状態・アクセス権を確認してください。");
  }
}

function buildStudentReportElement(row, data, logoDataUrl = null) {
  const report = document.createElement("article");
  report.className = "teacher-individual-report formal-student-report";
  report.style.cssText = "width:794px;min-height:1123px;padding:14px;background:#fff;color:#111;font-family:'Noto Sans JP','Yu Gothic',Meiryo,Arial,sans-serif;box-sizing:border-box";
  const safe = value => escapeHtml(value == null ? "" : String(value));
  const fmt = value => value == null || value === "" ? "" : formatNumber(value);
  const date = value => {
    if (!value) return "";
    const raw = String(value);
    const match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) return match[1] + "/" + String(Number(match[2])).padStart(2,"0") + "/" + String(Number(match[3])).padStart(2,"0");
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleDateString("ja-JP");
  };
  const overall = data.overall || {};
  const subjectList = Array.isArray(data.subjects) ? data.subjects : [];
  const total = Number(overall.score || 0);
  const max = Number(overall.max_score || 0);
  const subjects = subjectList.map(item => {
    const rank = item.student_rank == null ? "" : fmt(item.student_rank) + " / " + fmt(item.examinee_count);
    return "<tr><td>" + safe(item.subject_name) + "</td><td>(" + fmt(item.max_score) + ")</td><td>" + fmt(item.score) + "</td><td>" + fmt(item.average_score) + "</td><td>" + fmt(item.standard_score) + "</td><td>" + rank + "</td></tr>";
  }).join("");
  const overallRank = overall.student_rank == null ? "" : fmt(overall.student_rank) + " / " + fmt(overall.examinee_count);
  const subjectDistributions = Array.isArray(data.distributions?.subjects) ? data.distributions.subjects : [];
  const panels = subjectDistributions.map(item => ({
    title:item.subject_name,max:Number(item.max_score||0),own:item.own_score==null?null:Number(item.own_score),
    buckets:Array.isArray(item.distribution)?item.distribution:[]
  }));
  const overallDist=data.distributions?.overall;
  if(overallDist) panels.push({title:"総合",max:Number(overallDist.max_score||max),own:overallDist.own_score==null?null:Number(overallDist.own_score),buckets:Array.isArray(overallDist.distribution)?overallDist.distribution:[]});
  const distributionHtml=panels.map(panel=>{
    const buckets=panel.buckets.slice().sort((a,b)=>Number(b.bucket_no)-Number(a.bucket_no));
    const peak=Math.max(1,...buckets.map(item=>Number(item.count||0)));
    const rowsHtml=buckets.map(item=>{
      const n=Number(item.bucket_no),lo=Math.floor(n*panel.max/10),hi=Math.ceil((n+1)*panel.max/10),count=Number(item.count||0);
      const ownBucket=panel.max>0&&panel.own!=null?Math.min(9,Math.max(0,Math.floor(panel.own/panel.max*10))):-1;
      const star=ownBucket===n?"<span class='report-star'>★</span>":"";
      const barWidth=count>0?Math.max(2,count/peak*100):0;
      return "<tr><td class='range'>"+lo+" ～ "+hi+"</td><td class='count'>"+count+star+"</td><td class='bar-cell'><div class='report-bar-track'><i class='report-bar' style='width:"+barWidth+"%'></i></div></td></tr>";
    }).join("");
    return "<section class='report-distribution'><div class='report-distribution-title'>【"+safe(panel.title)+"】</div><table class='report-dist-table'><thead><tr><th class='range'>得点</th><th class='count'>人数</th><th class='bar-cell'>0　20　40　60 (%)</th></tr></thead><tbody>"+rowsHtml+"</tbody></table></section>";
  }).join("");
  const subjectOrder=["国語","数学","社会","理科","英語"];
  const seen=new Set(subjectOrder);
  subjectList.forEach(item=>{if(item.subject_name&&!seen.has(item.subject_name)){subjectOrder.push(item.subject_name);seen.add(item.subject_name);}});
  const historyRows=(Array.isArray(data.history)?data.history:[]).slice(0,4).map(item=>{
    const historySubjects=item.subjects||{};
    const cells=subjectOrder.map(name=>"<td>"+(historySubjects[name]?.standard_score==null?"":fmt(historySubjects[name].standard_score))+"</td>").join("");
    const rank=item.overall?.student_rank==null?"":fmt(item.overall.student_rank)+" / "+fmt(item.overall.examinee_count);
    return "<tr><td>"+date(item.test_date)+"</td><td class='history-name'>"+safe(item.name)+"<br>"+safe(item.class_name||"")+"</td>"+cells+"<td>"+(item.overall?.standard_score==null?"":fmt(item.overall.standard_score))+"</td><td>"+rank+"</td></tr>";
  });
  while(historyRows.length<4) historyRows.push("<tr class='report-history-empty'>"+new Array(subjectOrder.length+4).fill("<td>&nbsp;</td>").join("")+"</tr>");
  const identity=[
    ["教場",""],["学年",row.student.grade||currentTest.grade||""],["クラス",row.student.class_name||currentTest.class_name||""],
    ["氏名",row.student.name||""],["性別",""],["在学校",row.student.school_name||""]
  ];
  const identityHtml=identity.map(item=>"<th>"+safe(item[0])+"</th>").join("");
  const identityValues=identity.map(item=>"<td>"+safe(item[1])+"</td>").join("");
  report.innerHTML=
    "<style>"+
    ".formal-student-report{width:794px;min-height:1123px;padding:14px;background:#fff;color:#111;font-family:'Noto Sans JP','Yu Gothic',Meiryo,Arial,sans-serif;box-sizing:border-box}"+
    ".formal-student-report *{box-sizing:border-box}"+
    ".report-logo-wrap{height:34px;display:flex;justify-content:flex-end;align-items:flex-start;margin:0}.report-logo-wrap img{display:block;width:auto;height:auto;max-width:150px;max-height:32px;object-fit:contain;object-position:right top}"+
    ".report-identity{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 6px}"+
    ".report-identity th{background:#56b8d6;border:1px solid #333;font-size:9px;font-weight:700;padding:5px 2px;text-align:center}"+
    ".report-identity td{border:1px solid #333;font-size:10px;padding:8px 2px;text-align:center;height:38px}"+
    ".report-test-name{font-size:13px;font-weight:700;margin:8px 0 4px;padding-left:18px}"+
    ".report-test-date{font-size:10px;font-weight:600;margin:0 0 12px 18px;border-bottom:1px solid #333;width:75%;padding-bottom:4px}"+
    ".report-section-title{font-size:11px;font-weight:800;margin:6px 0 4px;padding-left:2px}"+
    ".report-main-table{width:88%;margin:0 auto 8px;border-collapse:collapse;table-layout:fixed}"+
    ".report-main-table th{background:#56b8d6;border:1px solid #333;font-size:8.5px;padding:5px 2px;text-align:center}"+
    ".report-main-table td{border:1px solid #333;font-size:9px;padding:5px 2px;text-align:center;height:23px}"+
    ".report-main-table .total-row td{font-weight:800;background:#f1f5f7}"+
    ".report-distribution-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px 10px;margin:0 6px}"+
    ".report-distribution{break-inside:avoid;min-width:0}"+
    ".report-distribution-title{font-size:9px;font-weight:800;margin:0 0 3px}"+
    ".report-dist-table{width:100%;border-collapse:collapse;table-layout:fixed}"+
    ".report-dist-table th{background:#56b8d6;border:1px solid #333;font-size:7px;padding:2px 1px;text-align:center}"+
    ".report-dist-table td{border:1px solid #555;font-size:7px;padding:1px 2px;height:14px;text-align:center;line-height:1.1}"+
    ".report-dist-table .range{width:25%}.report-dist-table .count{width:13%}.report-dist-table .bar-cell{width:62%;text-align:left}"+
    ".report-bar-track{height:8px;width:100%;position:relative;background:repeating-linear-gradient(to right,transparent 0,transparent calc(10% - .3px),#aab2b9 calc(10% - .3px),#aab2b9 10%);border-left:1px solid #333}"+
    ".report-bar{height:6px;background:#1644cf;display:block;min-width:0}"+
    ".report-dist-axis{display:flex;justify-content:space-between;font-size:5.2px;font-weight:500;line-height:1.2;white-space:nowrap}"+
    ".report-star{color:#d11b22;font-weight:900;margin-left:4px;font-size:8px}"+
    ".report-history-title{text-align:center;font-size:11px;font-weight:800;margin:7px 0 4px}"+
    ".report-history-table{width:100%;border-collapse:collapse;table-layout:fixed}"+
    ".report-history-table th{background:#56b8d6;border:1px solid #333;font-size:7.5px;padding:4px 1px;text-align:center}"+
    ".report-history-table td{border:1px solid #333;font-size:7.5px;padding:3px 1px;text-align:center;height:23px;overflow-wrap:anywhere}"+
    ".report-history-table .history-name{text-align:left;padding-left:4px}"+
    ".report-history-empty td{height:27px}"+
    "</style>"+
    "<div class='report-logo-wrap'>"+(logoDataUrl ? "<img src='"+logoDataUrl+"' alt='塾ロゴ'>" : "")+"</div>"+
    "<table class='report-identity'><thead><tr>"+identityHtml+"</tr></thead><tbody><tr>"+identityValues+"</tr></tbody></table>"+
    "<div class='report-test-name'>テスト名　"+safe(currentTest.name)+"</div>"+
    "<div class='report-test-date'>実施日　"+date(currentTest.test_date)+"</div>"+
    "<div class='report-section-title'>●今回の成績</div>"+
    "<table class='report-main-table'><thead><tr><th style='width:19%'>科目</th><th style='width:12%'>配点</th><th style='width:12%'>得点</th><th style='width:19%'>受験者平均点</th><th style='width:13%'>偏差値</th><th style='width:25%'>順位 / 受験者数</th></tr></thead><tbody>"+
    subjects+"<tr class='total-row'><td>総合計</td><td>("+fmt(max)+")</td><td>"+fmt(total)+"</td><td>"+fmt(overall.average_score)+"</td><td>"+fmt(overall.standard_score)+"</td><td>"+overallRank+"</td></tr></tbody></table>"+
    "<div class='report-section-title'>●度数分布表　（あなたの得点の位置を★で表示しています）</div>"+
    "<div class='report-distribution-grid'>"+distributionHtml+"</div>"+
    "<div class='report-history-title'>◆過去の成績推移（偏差値）◆</div>"+
    "<table class='report-history-table'><thead><tr><th style='width:13%'>実施日</th><th style='width:25%'>テスト名称</th>"+
    subjectOrder.map(name=>"<th>"+safe(name)+"</th>").join("")+
    "<th>総合偏差値</th><th style='width:13%'>位 / 人中</th></tr></thead><tbody>"+historyRows.join("")+"</tbody></table>";
  return report;
}

async function createStudentReportPdfBlob(row) {
  const data = await buildTeacherStudentReportData(row);
  if (!data || !data.overall) throw new Error("成績データを取得できませんでした。");
  if (!window.jspdf?.jsPDF) throw new Error("PDF作成ライブラリを読み込めませんでした。");
      const fontUrls = [
        "https://cdn.jsdelivr.net/gh/open-webui/open-webui@main/backend/open_webui/static/fonts/NotoSansJP-Regular.ttf",
        "https://raw.githubusercontent.com/open-webui/open-webui/main/backend/open_webui/static/fonts/NotoSansJP-Regular.ttf",
        "https://huggingface.co/spaces/xiaohan-kaka/open-webui/resolve/dbb1a6e42e5c120d0d70655f230708c223c0c995/backend/static/fonts/NotoSansJP-Regular.ttf"
      ];
      let fontBytes = null;
      const fontErrors = [];
      for (const fontUrl of fontUrls) {
        try {
          const response = await fetch(fontUrl, {
            mode: "cors",
            cache: "force-cache",
            credentials: "omit"
          });
          if (!response.ok) {
            fontErrors.push(response.status + " " + fontUrl);
            continue;
          }
          const candidate = new Uint8Array(await response.arrayBuffer());
          const signature = Array.from(candidate.slice(0, 4))
            .map(value => value.toString(16).padStart(2, "0")).join("");
          if (candidate.length < 1000000 || !["00010000", "4f54544f", "74727565"].includes(signature)) {
            fontErrors.push("invalid font file " + fontUrl);
            continue;
          }
          fontBytes = candidate;
          break;
        } catch (fontError) {
          fontErrors.push((fontError?.message || "network error") + " " + fontUrl);
        }
      }
      if (!fontBytes) {
        console.error("Noto Sans JP download failed:", fontErrors);
        throw new Error("日本語フォントを取得できませんでした。通信制限またはCDN接続を確認してください。");
      }
      let binary = "";
      const chunkSize = 0x8000;
      for (let offset = 0; offset < fontBytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...fontBytes.subarray(offset, Math.min(offset + chunkSize, fontBytes.length)));
      }
      const fontBase64 = btoa(binary);
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
      const logoDataUrl = await loadQrStickerLogoDataUrl();
      doc.addFileToVFS("NotoSansJP-Regular.ttf", fontBase64);
      doc.addFont("NotoSansJP-Regular.ttf", "NotoSansJP", "normal", "Identity-H");
      doc.setFont("NotoSansJP", "normal");
      const registeredFont = doc.getFont();
      if (!registeredFont || registeredFont.fontName !== "NotoSansJP") {
        throw new Error("日本語フォントをPDFに登録できませんでした。");
      }
      doc.setProperties({ title: (currentTest.name || "成績表") + " 成績表", subject: "成績表", creator: "テスト成績システム" });


      const pageW = 210, pageH = 297, left = 5, right = 5, usable = pageW - left - right;
      let y = 18;
      const ink = [30, 41, 59], blue = [86, 184, 214], grid = [65, 75, 85];
      const overall = data.overall || {};
      const subjectList = Array.isArray(data.subjects) ? data.subjects : [];
      const total = Number(overall.score || 0);
      const max = Number(overall.max_score || currentTest.max_score || 0);
      const fmt = value => value == null || value === "" ? "" : formatNumber(value);
      const dateText = value => {
        if (!value) return "";
        const raw = String(value), match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (match) return match[1] + "/" + String(Number(match[2])).padStart(2,"0") + "/" + String(Number(match[3])).padStart(2,"0");
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleDateString("ja-JP");
      };
      const ensure = height => { if (y + height > pageH - 6) { doc.addPage(); y = 8; } };
      const text = (value, x, yy, size = 8, options = {}) => {
        doc.setFontSize(size); doc.setTextColor(...ink);
        const lines = doc.splitTextToSize(String(value ?? ""), options.maxWidth || 180);
        doc.text(lines, x, yy, options.align ? { align: options.align } : {});
        return lines.length * size * 0.42;
      };
      const cell = (x, yy, w, h, value, header = false, size = 7.2, align = "center") => {
        if (header) { doc.setFillColor(...blue); doc.rect(x, yy, w, h, "FD"); }
        else doc.rect(x, yy, w, h, "S");
        doc.setDrawColor(...grid); doc.setLineWidth(0.18);
        doc.setFontSize(size); doc.setTextColor(...ink);
        const lines = doc.splitTextToSize(String(value ?? ""), Math.max(2, w - 1.6));
        const lineH = size * 0.42;
        const startY = yy + h / 2 - ((lines.length - 1) * lineH) / 2 + size * 0.13;
        doc.text(lines.slice(0, Math.max(1, Math.floor(h / lineH))), align === "left" ? x + 1 : x + w / 2, startY, { align });
      };
      const section = label => {
        ensure(8); doc.setFontSize(9); doc.setTextColor(...ink);
        doc.text(label, left + 1, y + 4.8);
        doc.setDrawColor(40, 91, 150); doc.setLineWidth(0.45); doc.line(left, y + 6.5, pageW - right, y + 6.5);
        y += 9;
      };

      // QRシールと同じ塾ロゴを元画像の縦横比を維持して右上に配置。
      if (logoDataUrl) {
        const logoInfo = doc.getImageProperties(logoDataUrl);
        const maxLogoW = 38, maxLogoH = 14;
        const scale = Math.min(maxLogoW / logoInfo.width, maxLogoH / logoInfo.height);
        const logoW = logoInfo.width * scale, logoH = logoInfo.height * scale;
        doc.addImage(logoDataUrl, "PNG", pageW - right - logoW, 5, logoW, logoH, undefined, "FAST");
      }

      // Student information row (no download/issue date is printed).
      const identity = [
        ["教場", ""], ["学年", row.student.grade || test.grade || ""],
        ["クラス", row.student.class_name || test.class_name || ""],
        ["氏名", row.student.name || ""], ["性別", ""], ["在学校", row.student.school_name || ""]
      ];
      const idW = usable / identity.length, idY = y;
      identity.forEach((item, i) => {
        cell(left + i * idW, idY, idW, 6, item[0], true, 6.6);
        cell(left + i * idW, idY + 6, idW, 10, item[1], false, 7.1);
      });
      y += 20;
      text("テスト名　" + (currentTest.name || ""), left + 3, y + 2, 9);
      y += 7;
      text("実施日　" + dateText(currentTest.test_date), left + 3, y + 2, 7.5);
      y += 6;

      section("●今回の成績");
      const mainHeaders = ["科目", "配点", "得点", "受験者平均点", "偏差値", "順位 / 受験者数"];
      const widths = [usable*.19,usable*.12,usable*.12,usable*.19,usable*.13,usable*.25];
      let x = left, rowH = 7;
      mainHeaders.forEach((h,i)=>{cell(x,y,widths[i],rowH,h,true,6.5);x+=widths[i];});
      y += rowH;
      const mainRows = subjectList.map(row=>[row.subject_name,"("+fmt(row.max_score)+")",fmt(row.score),fmt(row.average_score),fmt(row.standard_score),row.student_rank==null?"":fmt(row.student_rank)+" / "+fmt(row.examinee_count)]);
      const overallRank = overall.student_rank == null ? "" : fmt(overall.student_rank) + " / " + fmt(overall.examinee_count);
      mainRows.push(["総合計","("+fmt(max)+")",fmt(total),fmt(overall.average_score),fmt(overall.standard_score),overallRank]);
      mainRows.forEach((row,ri)=>{
        ensure(rowH); x=left;
        row.forEach((value,i)=>{cell(x,y,widths[i],rowH,value,ri===mainRows.length-1,6.6);x+=widths[i];});
        y+=rowH;
      });
      y += 3;

      section("●度数分布表　（あなたの得点の位置を★で表示）");
      const subjectDistributions = Array.isArray(data.distributions?.subjects) ? data.distributions.subjects : [];
      const panels = subjectDistributions.map(item=>({title:item.subject_name,max:Number(item.max_score||0),own:item.own_score==null?null:Number(item.own_score),buckets:Array.isArray(item.distribution)?item.distribution:[]}));
      const overallDist = data.distributions?.overall;
      if (overallDist) panels.push({title:"総合",max:Number(overallDist.max_score||max),own:overallDist.own_score==null?null:Number(overallDist.own_score),buckets:Array.isArray(overallDist.distribution)?overallDist.distribution:[]});
      const panelW = (usable - 8) / 2;
      for (let i=0;i<panels.length;i+=2) {
        const pair = panels.slice(i,i+2);
        const maxRows = Math.max(...pair.map(p=>p.buckets.length),1);
        const blockH = 8 + maxRows * 4.2;
        ensure(blockH);
        pair.forEach((panel,pi)=>{
          const px=left+pi*(panelW+8);
          text("【"+panel.title+"】",px,y+3,7.2);
          const buckets=panel.buckets.slice().sort((a,b)=>Number(b.bucket_no)-Number(a.bucket_no));
          const peak=Math.max(1,...buckets.map(r=>Number(r.count||0)));
          buckets.forEach((bucket,bi)=>{
            const yy=y+5+bi*4.2, n=Number(bucket.bucket_no), lo=Math.floor(n*panel.max/10), hi=Math.ceil((n+1)*panel.max/10);
            const count=Number(bucket.count||0), ownBucket=panel.max>0&&panel.own!=null?Math.min(9,Math.max(0,Math.floor(panel.own/panel.max*10))):-1;
            text(lo+"～"+hi,px,yy+2.6,5.7,{maxWidth:12});
            text(String(count)+(ownBucket===n?" ★":""),px+13,yy+2.6,5.7,{maxWidth:10});
            doc.setDrawColor(185,195,205);doc.setFillColor(22,68,207);doc.rect(px+26,yy+0.8,panelW-28,2.1,"S");
            if(count>0)doc.rect(px+26,yy+0.8,(panelW-28)*count/peak,2.1,"F");
          });
        });
        y += blockH + 3;
      }

      section("◆過去の成績推移（偏差値）◆");
      const subjectOrder=["国語","数学","社会","理科","英語"];
      const seen=new Set(subjectOrder);
      subjectList.forEach(row=>{if(row.subject_name&&!seen.has(row.subject_name)){subjectOrder.push(row.subject_name);seen.add(row.subject_name);}});
      const historyHeaders=["実施日","テスト名称",...subjectOrder,"総合偏差値","位 / 人中"];
      const historyRows=(Array.isArray(data.history)?data.history:[]).slice(0,4).map(row=>{
        const data=row.subjects||{};
        return [dateText(row.test_date),(row.name||"")+(row.class_name?" / "+row.class_name:""),...subjectOrder.map(name=>data[name]?.standard_score==null?"":fmt(data[name].standard_score)),row.overall?.standard_score==null?"":fmt(row.overall.standard_score),row.overall?.student_rank==null?"":fmt(row.overall.student_rank)+" / "+fmt(row.overall.examinee_count)];
      });
      while(historyRows.length<4)historyRows.push(new Array(historyHeaders.length).fill(""));
      const histWidths=[usable*.13,usable*.25,...subjectOrder.map(()=>usable*.075),usable*.11,usable*.12];
      const sumW=histWidths.reduce((a,b)=>a+b,0);
      histWidths[1]+=usable-sumW;
      const histHeaderH=8,histRowH=9;
      ensure(histHeaderH+historyRows.length*histRowH);
      x=left;
      historyHeaders.forEach((h,i)=>{cell(x,y,histWidths[i],histHeaderH,h,true,5.5);x+=histWidths[i];});
      y+=histHeaderH;
      historyRows.forEach(row=>{
        x=left;row.forEach((v,i)=>{cell(x,y,histWidths[i],histRowH,v,false,5.5);x+=histWidths[i];});y+=histRowH;
      });


      const blob = doc.output("blob");
      if (!(blob instanceof Blob) || blob.size < 1000) throw new Error("PDFの内容を生成できませんでした。");
      return blob;
}

async function exportStudentReportsZip(all) {
  if (!resultsAreAvailable()) { setStatus("成績表にする集計結果がありません。", true); return; }

  const button = document.getElementById(all ? "downloadAllReportsZip" : "downloadSelectedReportsZip");
  const selectedIds = new Set([...resultBody.querySelectorAll("[data-select-report]:checked")].map(input => input.dataset.selectReport));
  const requestedTargets = all ? [...rows] : rows.filter(row => selectedIds.has(row.student.id));
  const targets = requestedTargets.filter(row => row.isFullyMarked);
  if (!requestedTargets.length) { setStatus("成績表を出力する生徒を選択してください。", true); return; }
  if (!targets.length) { setStatus("選択した生徒に採点完了者がいません。未完了の成績表は出力しません。", true); return; }
  if (!window.JSZip || !window.jspdf?.jsPDF) { setStatus("PDF・ZIP出力ライブラリを読み込めません。", true); return; }
  if (button) button.disabled = true;
  const original = button?.textContent;
  const zip = new window.JSZip();
  try {
    for (let index = 0; index < targets.length; index++) {
      const row = targets[index];
      const blob = await createStudentReportPdfBlob(row);
      const name = String([row.student.student_no,row.student.name].filter(Boolean).join("_") || "生徒").replace(/[\\/:*?"<>|]/g, "_");
      zip.file(name + "_成績表.pdf", blob);
      setStatus("成績表を作成しています " + (index + 1) + " / " + targets.length + "人");
    }
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 5 } });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = String(currentTest.name || "成績表").replace(/[\\/:*?"<>|]/g, "_") + (all ? "_全員" : "_選択者") + "_成績表.zip";
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    const skipped = requestedTargets.length - targets.length;
    setStatus(targets.length + "人分の成績表ZIPを出力しました。" + (skipped ? " 採点未完了の" + skipped + "人は除外しました。" : ""));
  } catch (error) {
    console.error("student report zip:", error);
    setStatus(error.message || "成績表ZIPを作成できませんでした。", true);
  } finally {
    if (button) { button.disabled = false; button.textContent = original; }
  }
}

async function downloadIndividualStudentReport(index) {
  const row = rows[index];
  if (!row || !currentTest) return;
  if (!row.isFullyMarked) {
    setStatus("この生徒の成績処理が未完了のため、成績表PDFは出力できません。", true);
    return;
  }
  if (!window.jspdf?.jsPDF) {
    setStatus("PDF作成ライブラリを読み込めませんでした。", true);
    return;
  }
  const button = resultBody?.querySelector('[data-download-student-report="' + index + '"]');
  if (button) button.disabled = true;
  try {
    const blob = await createStudentReportPdfBlob(row);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = String(currentTest.name || "成績表").replace(/[\\/:*?"<>|]/g, "_") + "_" +
      String(row.student.name || "生徒").replace(/[\\/:*?"<>|]/g, "_") + "_成績表.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    setStatus(row.student.name + "さんの成績表PDFをダウンロードしました。");
  } catch (error) {
    console.error("individual student report:", error);
    setStatus(error.message || "成績表PDFを作成できませんでした。", true);
  } finally {
    if (button) button.disabled = false;
  }
}

/* =========================================================
   EXCEL
========================================================= */

async function exportExcel() {
  if (!resultsAreAvailable()) { setStatus("Excelにする集計結果がありません。", true); return; }

  const button = document.getElementById("downloadExcelButton");
  if (!rows.length || !currentTest) {
    setStatus("Excelにする集計結果がありません。", true);
    return;
  }
  if (!window.ExcelJS) {
    setStatus("Excel出力ライブラリを読み込めませんでした。", true);
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "Excel作成中...";
  }

  try {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "テスト成績システム";
    workbook.created = new Date();
    // Excelを開いた際に小計・総計の数式を必ず再計算する。
    workbook.calcProperties = { calcMode: "auto", fullCalcOnLoad: true, forceFullCalc: true };
    const maxScore = Number(rows[0].maxScore) || 0;
    const totals = rows.map(row => Number(row.total) || 0);
    const average = totals.reduce((sum, value) => sum + value, 0) / Math.max(1, totals.length);
    const highest = totals.length ? Math.max(...totals) : 0;
    const lowest = totals.length ? Math.min(...totals) : 0;
    const variance = totals.reduce((sum, value) => sum + Math.pow(value - average, 2), 0) / Math.max(1, totals.length);
    const standardDeviation = Math.sqrt(variance);
    const safeName = String(currentTest.name || "結果総括表").replace(/[\\/:*?"<>|]/g, "_");

    const binCount = 10;
    const binWidth = maxScore > 0 ? maxScore / binCount : 1;
    const bins = Array.from({ length: binCount }, (_, index) => ({
      lower: index * binWidth,
      upper: (index + 1) * binWidth,
      count: 0
    }));
    totals.forEach(score => {
      const index = Math.min(binCount - 1, Math.max(0, Math.floor(score / binWidth)));
      bins[index].count++;
    });
    const distribution = bins.slice().reverse().map(bin => ({
      label: formatNumber(bin.lower) + "～" + formatNumber(bin.upper),
      count: bin.count
    }));

    const rankedForAnalysis = [...rows].filter(row => row.isFullyMarked).sort((a,b) => b.total - a.total);
    const groupSize = Math.max(1, Math.ceil(rankedForAnalysis.length * 0.27));
    const upperGroup = rankedForAnalysis.slice(0, groupSize);
    const lowerGroup = rankedForAnalysis.slice(-groupSize);
    const questionStats = boxes.map((box, index) => {
      const values = rows.map(row => Number(row.questionScores[index]) || 0);
      const qAverage = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
      const qMax = readSummaryBoxPoints(box.points);
      let correct = 0, wrong = 0, blank = 0, partial = 0;
      rows.forEach(row => {
        const subjectId = box.subject_id || (testSubjects.length === 1 ? testSubjects[0].id : "__legacy__");
        const answer = row.answersBySubject.get(subjectId);
        const saved = answer && scores.find(score => score.answer_sheet_id === answer.id && score.layout_box_id === box.id &&
          ["marked", "published"].includes(String(score.status || "").toLowerCase()));
        if (!saved) blank++;
        else if (qMax > 0 && Number(saved.score) >= qMax) correct++;
        else if (Number(saved.score) <= 0) wrong++;
        else partial++;
      });
      const groupRate = group => {
        if (!group.length || qMax <= 0) return 0;
        return group.reduce((sum, row) => sum + (Number(row.questionScores[index]) || 0) / qMax, 0) / group.length;
      };
      const discrimination = rankedForAnalysis.length >= 4 ? (groupRate(upperGroup) - groupRate(lowerGroup)) * 100 : null;
      return {
        label: box.label || ("問" + (index + 1)),
        major: Number(box.major_no) > 0 ? "大問" + box.major_no : "未分類",
        max: qMax,
        average: qAverage,
        rate: qMax > 0 ? qAverage / qMax * 100 : 0,
        highest: values.length ? Math.max(...values) : 0,
        lowest: values.length ? Math.min(...values) : 0,
        full: correct,
        correct, wrong, blank, partial,
        discrimination
      };
    });

    const summary = workbook.addWorksheet("結果総括表", { views: [{ state: "frozen", ySplit: 4 }] });
    summary.columns = [{ width: 15 }, { width: 17 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 12 }, { width: 12 }, { width: 11 }, { width: 11 }, { width: 11 }, { width: 11 }, { width: 12 }, { width: 13 }];
    summary.mergeCells("A1:M1");
    summary.getCell("A1").value = "テスト結果総括表";
    summary.getCell("A1").font = { bold: true, size: 20, color: { argb: "FFFFFFFF" } };
    summary.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
    summary.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };
    summary.getRow(1).height = 34;
    summary.mergeCells("A2:M2");
    summary.getCell("A2").value = "テスト名：" + (currentTest.name || "") + "　教科：" + (currentTest.subject || "") + "　学年：" + (currentTest.grade || "");
    summary.mergeCells("A3:M3");
    const incompleteCount = rows.filter(row => !row.isFullyMarked).length;
    summary.getCell("A3").value = "受験者数：" + rows.length + "名　満点：" + formatNumber(maxScore) + "点　採点未完了：" + incompleteCount + "名　作成日：" + new Date().toLocaleDateString("ja-JP");

    summary.getCell("A2").font = { bold: true, size: 11, color: { argb: "FF263746" } };
    summary.getCell("A3").font = { size: 10, color: { argb: "FF526273" } };
    summary.getRow(2).height = 24;
    summary.getRow(3).height = 22;


    summary.getCell("A5").value = "全体集計";
    summary.getCell("A5").font = { bold: true, size: 13 };
    const metrics = [["受験者数", rows.length], ["平均点", Number(average.toFixed(2))], ["最高点", highest], ["最低点", lowest], ["標準偏差", Number(standardDeviation.toFixed(2))]];
    metrics.forEach((metric, index) => {
      const header = summary.getCell(6, index + 1);
      const value = summary.getCell(7, index + 1);
      header.value = metric[0];
      header.font = { bold: true, color: { argb: "FFFFFFFF" } };
      header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A91BD" } };
      header.alignment = { horizontal: "center" };
      value.value = metric[1];
      value.font = { bold: true, size: 14 };
      value.alignment = { horizontal: "center" };
    });
    summary.getRow(5).height = 25;
    summary.getRow(6).height = 23;
    summary.getRow(7).height = 30;
    for (let col = 1; col <= 5; col++) {
      const header = summary.getCell(6, col);
      const value = summary.getCell(7, col);
      header.alignment = { horizontal: "center", vertical: "middle" };
      value.alignment = { horizontal: "center", vertical: "middle" };
      value.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEAF3F9" } };
      value.border = { top: { style: "thin", color: { argb: "FFB8CAD8" } }, bottom: { style: "thin", color: { argb: "FFB8CAD8" } }, left: { style: "thin", color: { argb: "FFB8CAD8" } }, right: { style: "thin", color: { argb: "FFB8CAD8" } } };
    }

    summary.getCell("A9").value = "得点分布表";
    summary.getCell("A9").font = { bold: true, size: 13 };
    ["得点範囲", "人数", "構成比", "平均点位置"].forEach((value, index) => {
      const cell = summary.getCell(10, index + 1);
      cell.value = value;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A91BD" } };
    });
    distribution.forEach((bin, index) => {
      const rowNo = 11 + index;
      summary.getCell(rowNo, 1).value = bin.label;
      summary.getCell(rowNo, 2).value = bin.count;
      summary.getCell(rowNo, 3).value = rows.length ? bin.count / rows.length : 0;
      summary.getCell(rowNo, 3).numFmt = "0.0%";
      const meanBin = average >= bin.lower && (average < bin.upper || bin.upper === maxScore);
      summary.getCell(rowNo, 4).value = meanBin ? "← 平均 " + formatNumber(average) + "点" : "";
    });

    summary.getCell("A23").value = "大問・設問別分析（正答・誤答・無答・識別指数）";
    summary.getCell("A23").font = { bold: true, size: 13 };
    summary.mergeCells("A5:E5");
    summary.mergeCells("A9:C9");
    summary.mergeCells("A23:L23");
    [["A5:E5", 5], ["A9:C9", 9], ["A23:L23", 23]].forEach(([range, rowNo]) => {
      const cell = summary.getCell("A" + rowNo);
      cell.font = { bold: true, size: 12, color: { argb: "FF174A70" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCEAF4" } };
      cell.alignment = { vertical: "middle" };
      summary.getRow(rowNo).height = 24;
    });
    const questionHeaders = ["大問", "設問", "配点", "平均点", "平均得点率", "最高点", "最低点", "正答者", "誤答者", "無答者", "部分点", "識別指数"];
    questionHeaders.forEach((value, index) => {
      const cell = summary.getCell(24, index + 1);
      cell.value = value;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A91BD" } };
    });
    questionStats.forEach((item, index) => {
      const rowNo = 25 + index;
      [item.major, item.label, item.max, Number(item.average.toFixed(2)), item.rate / 100, item.highest, item.lowest, item.correct, item.wrong, item.blank, item.partial, item.discrimination == null ? "—" : Number(item.discrimination.toFixed(1))]
        .forEach((value, col) => { summary.getCell(rowNo, col + 1).value = value; });
      summary.getCell(rowNo, 5).numFmt = "0.0%";
    });
    [10, 24].forEach(rowNo => {
      summary.getRow(rowNo).height = 24;
      summary.getRow(rowNo).eachCell(cell => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
        cell.alignment = { horizontal: "center", vertical: "middle" };
      });
    });
    distribution.forEach((item, index) => {
      const row = summary.getRow(11 + index);
      row.height = 21;
      row.eachCell(cell => {
        cell.border = { bottom: { style: "hair", color: { argb: "FFD7E0E8" } } };
        cell.alignment = { vertical: "middle", horizontal: cell.col === 1 ? "left" : "center" };
        if (index % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F7FA" } };
      });
    });
    questionStats.forEach((item, index) => {
      const row = summary.getRow(25 + index);
      row.height = 20;
      row.eachCell(cell => {
        cell.border = { bottom: { style: "hair", color: { argb: "FFD7E0E8" } } };
        cell.alignment = { vertical: "middle", horizontal: cell.col === 1 ? "left" : "center" };
        if (index % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F7FA" } };
      });
    });


    const roster = workbook.addWorksheet("個人成績一覧", { views: [{ state: "frozen", ySplit: 1, xSplit: 2 }] });
    const rosterHeaders = ["順位", "生徒番号", "氏名", ...boxes.map((box, index) => box.label || ("問" + (index + 1))), "合計点", "満点", "得点率", "全体偏差値", "市区町村偏差値", "学校偏差値", "採点状況"];
    roster.columns = rosterHeaders.map((header, index) => ({ header, key: "c" + index, width: index < 3 ? 18 : 13 }));
    const headerRow = roster.getRow(1);
    headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
    headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
    headerRow.alignment = { horizontal: "center" };
    rows.forEach(row => {
      roster.addRow([
        row.rank, row.student.student_no || "", row.student.name || "",
        ...row.questionScores, row.total, row.maxScore, row.percentage / 100,
        row.standardScoreOverall, row.standardScoreMunicipality, row.standardScoreSchool,
        row.isFullyMarked ? "採点完了" : "暫定・未完了"
      ]);
    });
    roster.eachRow((row, rowNumber) => {
      if (rowNumber > 1) {
        row.getCell(rosterHeaders.length - 3).numFmt = "0.0%";
        row.alignment = { vertical: "middle" };
      }
    });
    roster.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: rosterHeaders.length } };

    // 大問・小問・小計・総計を同じ階層情報から出力する。
    const hierarchy = workbook.addWorksheet("問題別得点一覧", { views: [{ state: "frozen", ySplit: 1, xSplit: 3 }] });
    const majorGroups = [...new Set(boxes.map(box => Number(box.major_no)).filter(Number.isFinite).filter(value => value > 0))].sort((a,b) => a-b);
    const questionColumns = [];
    majorGroups.forEach(majorNo => {
      boxes.forEach((box, index) => {
        if (Number(box.major_no) === majorNo) questionColumns.push({ type: "question", index, majorNo, label: box.label || "小問" });
      });
      questionColumns.push({ type: "subtotal", majorNo, label: "大問" + majorNo + " 小計" });
    });
    boxes.forEach((box,index) => {
      if (!(Number(box.major_no) > 0)) questionColumns.push({ type: "question", index, label: box.label || ("設問" + (index+1)) });
    });
    const hierarchyHeaders = ["順位","生徒番号","氏名", ...questionColumns.map(column => column.label), "総計（合計点数）"];
    hierarchy.addRow(hierarchyHeaders);
    rows.forEach((row, rowIndex) => {
      const excelRow = rowIndex + 2;
      const values = [row.rank, row.student.student_no || "", row.student.name || ""];
      questionColumns.forEach(column => {
        if (column.type === "question") values.push(Number(row.questionScores[column.index]) || 0);
        else {
          const start = 4;
          const indexes = questionColumns.map((item, i) => item.type === "question" && item.majorNo === column.majorNo ? start + i : null).filter(Boolean);
          values.push(indexes.length ? { formula: "SUM(" + indexes.map(col => hierarchy.getColumn(col).letter + excelRow).join(",") + ")" } : 0);
        }
      });
      const totalCols = questionColumns.map((column,i) => column.type === "subtotal" ? 4+i : (column.type === "question" && !column.majorNo ? 4+i : null)).filter(Boolean);
      values.push({ formula: totalCols.length ? "SUM(" + totalCols.map(col => hierarchy.getColumn(col).letter + excelRow).join(",") + ")" : "0" });
      hierarchy.addRow(values);
    });
    hierarchy.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    hierarchy.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
    hierarchy.columns = hierarchyHeaders.map((header,index) => ({ width: index < 3 ? 18 : 15 }));
    hierarchy.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: hierarchyHeaders.length } };

    // 教科ごとの平均・最高・最低・標準偏差・受験者数を収録。
    const subjectSheet = workbook.addWorksheet("教科別集計", { views: [{ state: "frozen", ySplit: 1 }] });
    subjectSheet.addRow(["教科", "受験者数", "満点", "平均点", "最高点", "最低点", "標準偏差", "平均得点率"]);
    testSubjects.forEach(subject => {
      const subjectRows = rows.map(row => row.subjectResults.find(item => item.subjectId === subject.id)).filter(item => item && item.hasAnswer);
      const values = subjectRows.map(item => Number(item.score) || 0);
      const subjectMax = subjectRows.length ? Math.max(...subjectRows.map(item => Number(item.maxScore) || 0)) : 0;
      const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
      const variance = values.length ? values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length : 0;
      subjectSheet.addRow([subject.subject_name, values.length, subjectMax, Number(mean.toFixed(2)), values.length ? Math.max(...values) : 0, values.length ? Math.min(...values) : 0, Number(Math.sqrt(variance).toFixed(2)), subjectMax > 0 ? mean / subjectMax : 0]);
    });
    subjectSheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    subjectSheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
    subjectSheet.getColumn(8).numFmt = "0.0%";
    subjectSheet.columns = [18,12,12,12,12,12,14,15].map(width => ({ width }));

    // 市区町村・学校単位の集計を別シートに保存。
    const groupSheet = workbook.addWorksheet("学校・地域別集計", { views: [{ state: "frozen", ySplit: 1 }] });
    groupSheet.addRow(["集計区分", "市区町村・学校", "対象人数", "平均点", "最高点", "最低点", "標準偏差", "平均得点率"]);
    [["市区町村", "municipality"], ["学校", "school_name"]].forEach(([label, field]) => {
      const groups = new Map();
      rows.filter(row => row.isFullyMarked).forEach(row => {
        const name = String(row.student[field] || "").trim();
        if (!name) return;
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(row);
      });
      [...groups.entries()].sort((a,b) => a[0].localeCompare(b[0], "ja")).forEach(([name, group]) => {
        const values = group.map(row => row.total);
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
        groupSheet.addRow([label, name, group.length, Number(mean.toFixed(2)), Math.max(...values), Math.min(...values), Number(Math.sqrt(variance).toFixed(2)), maxScore > 0 ? mean / maxScore : 0]);
      });
    });
    groupSheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    groupSheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
    groupSheet.getColumn(8).numFmt = "0.0%";
    groupSheet.columns = [16,24,12,12,12,12,14,15].map(width => ({ width }));

    const highlights = workbook.addWorksheet("重点設問分析");
    highlights.addRow(["区分", "大問", "設問", "平均得点率", "正答者", "誤答者", "無答者", "識別指数"]);
    const orderedQuestions = questionStats.filter(item => item.max > 0).slice().sort((a,b)=>b.rate-a.rate);
    const topQuestions = orderedQuestions.slice(0, Math.min(5, orderedQuestions.length));
    const weakQuestions = orderedQuestions.slice(-Math.min(5, orderedQuestions.length)).reverse();
    [...topQuestions.map(item=>({label:"正答率上位",item})), ...weakQuestions.map(item=>({label:"正答率下位・重点確認",item}))].forEach(({label,item}) => {
      highlights.addRow([label,item.major,item.label,item.rate/100,item.correct,item.wrong,item.blank,item.discrimination == null ? "—" : Number(item.discrimination.toFixed(1))]);
    });
    highlights.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    highlights.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
    highlights.getColumn(4).numFmt = "0.0%";
    highlights.columns = [24,14,18,15,12,12,12,14].map(width => ({ width }));

    // Excel標準の編集可能な縦棒グラフをOOXMLとして追加する（画像化しない）。
    const buffer = await workbook.xlsx.writeBuffer();
    const chartedBuffer = await injectNativeSummaryCharts(buffer, {
      distributionEndRow: 10 + distribution.length,
      questionStartRow: 25,
      questionEndRow: 24 + questionStats.length
    });
    const blob = new Blob([chartedBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = safeName + "_結果総括表.xlsx";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus((rows.some(row => !row.isFullyMarked) ? "暫定集計Excelを出力しました。未完了者：" + rows.filter(row => !row.isFullyMarked).length + "名。" : "Excelを出力しました。") + " 個人成績・問題別得点一覧・得点分布・設問分析を収録しています。");
  } catch (error) {
    console.error("Excel export:", error);
    setStatus(error.message || "Excelを作成できませんでした。", true);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Excel出力";
    }
  }
}



/* Excelネイティブ縦棒グラフをワークブックへ追加。チャートはセル範囲を参照し、Excel上で編集可能。 */
async function injectNativeSummaryCharts(workbookBuffer, ranges) {
  if (!window.JSZip) throw new Error("Excelグラフ生成ライブラリを読み込めませんでした。");
  const zip = await JSZip.loadAsync(workbookBuffer);
  const sheetPath = "xl/worksheets/sheet1.xml";
  const sheetFile = zip.file(sheetPath);
  if (!sheetFile) throw new Error("結果総括表シートを確認できません。");
  let sheetXml = await sheetFile.async("string");
  if (!sheetXml.includes("</worksheet>")) throw new Error("Excelシート構造を確認できません。");
  sheetXml = sheetXml.replace("</worksheet>", '<drawing r:id="rId1"/></worksheet>');
  zip.file(sheetPath, sheetXml);

  const sheetRelsPath = "xl/worksheets/_rels/sheet1.xml.rels";
  let sheetRels = zip.file(sheetRelsPath)
    ? await zip.file(sheetRelsPath).async("string")
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  sheetRels = sheetRels.replace("</Relationships>", '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>');
  zip.file(sheetRelsPath, sheetRels);

  const chartTitle = (value) => '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="ja-JP" sz="1400" b="1"/><a:t>' + value + '</a:t></a:r><a:endParaRPr lang="ja-JP"/></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>';
  const makeChart = (title, categoryRange, valueRange, percentAxis, seriesHeaderCell) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<c:date1904 val="0"/><c:lang val="ja-JP"/><c:roundedCorners val="0"/>
<c:chart>${chartTitle(title)}
<c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>
<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>'結果総括表'!${seriesHeaderCell}</c:f></c:strRef></c:tx>
<c:spPr><a:solidFill><a:srgbClr val="1769AA"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>
<c:dLbls><c:showVal val="1"/><c:showLegendKey val="0"/><c:showCatName val="0"/><c:showSerName val="0"/></c:dLbls>
<c:cat><c:strRef><c:f>'結果総括表'!${categoryRange}</c:f></c:strRef></c:cat>
<c:val><c:numRef><c:f>'結果総括表'!${valueRange}</c:f></c:numRef></c:val></c:ser>
<c:gapWidth val="65"/><c:overlap val="0"/><c:axId val="12345601"/><c:axId val="12345602"/></c:barChart>
<c:catAx><c:axId val="12345601"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="12345602"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>
<c:valAx><c:axId val="12345602"/><c:scaling><c:orientation val="minMax"/>${percentAxis ? '<c:max val="1"/>' : ""}</c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D9E2EA"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="${percentAxis ? '0%' : '0'}" sourceLinked="0"/><c:crossAx val="12345601"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>
</c:plotArea><c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:printSettings><c:headerFooter/><c:pageMargins b="0.75" l="0.7" r="0.7" t="0.75" header="0.3" footer="0.3"/><c:pageSetup/></c:printSettings></c:chartSpace>`;

  zip.file("xl/charts/chart1.xml", makeChart("得点分布（人数）", "$A$11:$A$" + ranges.distributionEndRow, "$B$11:$B$" + ranges.distributionEndRow, false, "$B$10"));
  if (ranges.questionEndRow >= ranges.questionStartRow) {
    zip.file("xl/charts/chart2.xml", makeChart("大問・設問別平均得点率", "$B$" + ranges.questionStartRow + ":$B$" + ranges.questionEndRow, "$E$" + ranges.questionStartRow + ":$E$" + ranges.questionEndRow, true, "$E$24"));
  } else {
    zip.file("xl/charts/chart2.xml", makeChart("大問・設問別平均得点率", "$B$25:$B$25", "$E$25:$E$25", true, "$E$24"));
  }

  const drawing = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<xdr:twoCellAnchor><xdr:from><xdr:col>8</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>13</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>20</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="得点分布グラフ"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>
<xdr:twoCellAnchor><xdr:from><xdr:col>8</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>22</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>13</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>40</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="設問別平均得点率グラフ"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId2"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>
</xdr:wsDr>`;
  zip.file("xl/drawings/drawing1.xml", drawing);
  zip.file("xl/drawings/_rels/drawing1.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart2.xml"/></Relationships>');

  const typesFile = zip.file("[Content_Types].xml");
  let types = await typesFile.async("string");
  const overrides = [
    '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>',
    '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>',
    '<Override PartName="/xl/charts/chart2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'
  ];
  overrides.forEach(item => { if (!types.includes(item.split(' PartName="')[1].split('"')[0])) types = types.replace("</Types>", item + "</Types>"); });
  zip.file("[Content_Types].xml", types);
  return await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

/* =========================================================
   CSV
========================================================= */

function exportCsv() {
  if (!resultsAreAvailable()) { setStatus("CSVにする集計結果がありません。", true); return; }


  if (!rows.length) {

    return;

  }


  const header = [

    "生徒番号",

    "氏名",

    ...boxes.map(
      (
        box,
        index
      ) =>
        box.label ||
        `問${index + 1}`
    ),

    "合計",

    "平均",

    "得点率",
    "全体偏差値",
    "市区町村偏差値",
    "学校偏差値",
    "順位",
    "採点状況"

  ];


  const lines = [
    header
  ];


  rows.forEach(
    row => {

      lines.push([

        row.student.student_no ||
        "",

        row.student.name ||
        "",

        ...row.questionScores,

        `${row.total}/${row.maxScore}`,

        row.average.toFixed(
          2
        ),

        `${row.percentage.toFixed(1)}%`,
        row.standardScoreOverall,
        row.standardScoreMunicipality ?? "",
        row.standardScoreSchool ?? "",
        row.rank,
        row.isFullyMarked ? "採点完了" : "暫定・未完了"
      ]);

    }
  );


  const csv =
    lines
      .map(
        line =>
          line
            .map(
              value =>
                `"${String(
                  value ??
                  ""
                ).replaceAll(
                  '"',
                  '""'
                )}"`
            )
            .join(",")
      )
      .join("\r\n");


  const blob =
    new Blob(
      [
        "\uFEFF",
        csv
      ],
      {
        type:
          "text/csv;charset=utf-8"
      }
    );


  const url =
    URL.createObjectURL(
      blob
    );


  const link =
    document.createElement(
      "a"
    );


  link.href =
    url;


  link.download =
    `${currentTest?.name || "成績"}_総括表.csv`;


  document.body.appendChild(
    link
  );


  link.click();


  link.remove();


  URL.revokeObjectURL(
    url
  );

}


/* =========================================================
   CLEAR
========================================================= */

function clearResults() {

  currentTest =
    null;
  testSubjects = [];

  students =
    [];

  boxes =
    [];

  scores =
    [];

  rows =
    [];


  if (resultBody) {

    resultBody.innerHTML =
      "";

  }


  summaryCards &&
    (
      summaryCards.style.display =
        "none"
    );


  summaryTableCard &&
    (
      summaryTableCard.style.display =
        "none"
    );


  testInformation &&
    (
      testInformation.style.display =
        "none"
    );

  analysisCard && (analysisCard.style.display = "none");
  if (distributionAnalysis) distributionAnalysis.innerHTML = "";
  if (questionAnalysis) questionAnalysis.innerHTML = "";
  if (groupAnalysis) groupAnalysis.innerHTML = "";

}


/* =========================================================
   EMPTY / ERROR
========================================================= */

function renderEmpty(
  text
) {

  if (!resultBody) {

    return;

  }


  resultBody.innerHTML = `

    <tr>

      <td
        colspan="${
          Math.max(
            7 +
            boxes.length,
            1
          )
        }"
        style="
          text-align:center;
          padding:40px;
          color:#777;
        "
      >

        ${escapeHtml(
          text
        )}

      </td>

    </tr>

  `;


  summaryTableCard &&
    (
      summaryTableCard.style.display =
        "block"
    );

}


function showError(
  text
) {

  setStatus(
    text,
    true
  );


  renderEmpty(
    text
  );

}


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


/* =========================================================
   NUMBER
========================================================= */

function formatNumber(
  value
) {

  const n =
    Number(
      value
    );


  if (
    !Number.isFinite(
      n
    )
  ) {

    return "0";

  }


  return Number.isInteger(
    n
  )
    ? String(n)
    : n.toFixed(1);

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
