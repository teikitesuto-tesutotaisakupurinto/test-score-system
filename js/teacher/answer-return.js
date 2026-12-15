
"use strict";

/* =========================================================
   採点済み答案返却

   元答案
      +
   採点記号
      +
   点数

   描画しない
   ---------------------------------------------------------
   ・氏名
   ・生徒番号
   ・テスト名
   ・layout_boxesの枠線
   ・ヘッダー
   ・フッター

   公開
   ---------------------------------------------------------
   教師側ではmarked答案を確認可能。
   生徒側への公開は
   tests.results_published=true
   のときだけ。
========================================================= */


let DB = null;

let tests = [];

let students = [];

let currentTestId = null;
let currentSubjectId = null;

let currentStudentId = null;

let answerSheetId = null;

let pages = [];

let regions = [];

let marks = [];

let scores = [];

let boxes = [];
let templatePages = new Map();


/* =========================================================
   DOM
========================================================= */

const testSelect =
  document.getElementById(
    "testSelect"
  );


const studentSelect =
  document.getElementById(
    "studentSelect"
  );


const studentArea =
  document.getElementById(
    "studentArea"
  );


const preview =
  document.getElementById(
    "returnPreview"
  );


const statusElement =
  document.getElementById(
    "returnStatus"
  );


const printButton =
  document.getElementById(
    "printButton"
  );


const pdfButton =
  document.getElementById(
    "pdfButton"
  );


const pngButton =
  document.getElementById("pngButton");
const returnBatchPanel = document.getElementById("returnBatchPanel");
const returnStudentChecks = document.getElementById("returnStudentChecks");
const returnSelectAll = document.getElementById("returnSelectAll");
const returnSelectionCount = document.getElementById("returnSelectionCount");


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
      "answer-return:",
      error
    );


    showError(
      error.message ||
      "答案返却画面を読み込めませんでした。"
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

      currentTestId =
        testSelect.value ||
        null;


      currentStudentId =
        null;


      answerSheetId =
        null;


      clearPreview();


      resetStudentSelect();


      if (!currentTestId) {

        return;

      }


      await loadStudents();

    }
  );


  returnSelectAll?.addEventListener("change", () => {
    returnStudentChecks?.querySelectorAll("[data-return-student]").forEach(input => {
      input.checked = returnSelectAll.checked;
    });
    updateReturnSelectionCount();
  });

  returnStudentChecks?.addEventListener("change", event => {
    if (!event.target.matches("[data-return-student]")) return;
    const inputs = [...returnStudentChecks.querySelectorAll("[data-return-student]")];
    if (returnSelectAll) returnSelectAll.checked = inputs.length > 0 && inputs.every(input => input.checked);
    updateReturnSelectionCount();
  });

  document.getElementById("returnExportSelectedPdf")?.addEventListener("click", () => exportAnswerBatch("pdf", false));
  document.getElementById("returnExportAllPdf")?.addEventListener("click", () => exportAnswerBatch("pdf", true));
  document.getElementById("returnExportSelectedZip")?.addEventListener("click", () => exportAnswerBatch("zip", false));
  document.getElementById("returnExportAllZip")?.addEventListener("click", () => exportAnswerBatch("zip", true));

  studentSelect?.addEventListener(
    "change",
    async () => {

      currentStudentId =
        studentSelect.value ||
        null;


      if (!currentStudentId) {

        clearPreview();

        return;

      }


      await loadAnswer();

    }
  );


  printButton?.addEventListener(
    "click",
    printAnswer
  );


  pdfButton?.addEventListener(
    "click",
    downloadPdf
  );


  pngButton?.addEventListener(
    "click",
    downloadPng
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
   URL
========================================================= */

function selectFromUrl() {

  const params =
    new URLSearchParams(
      location.search
    );


  const requestedTest =
    params.get(
      "test"
    );


  const requestedAnswer =
    params.get(
      "answer"
    );


  if (requestedTest) {

    const exists =
      tests.some(
        test =>
          test.id ===
          requestedTest
      );


    if (exists) {

      currentTestId =
        requestedTest;


      testSelect.value =
        requestedTest;


      loadStudents(
        requestedAnswer
      );

      return;

    }

  }


  if (requestedAnswer) {

    loadAnswerById(
      requestedAnswer
    );

  }

}


/* =========================================================
   TESTS
========================================================= */

async function loadTests() {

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
        class_name
        `
      )
      .order(
        "created_at",
        {
          ascending:false
        }
      );


  if (error) {

    throw error;

  }


  tests =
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
   STUDENTS
========================================================= */

async function loadStudents(
  requestedAnswerId = null
) {

  setStatus(
    "採点済み答案を取得しています..."
  );


  const {
    data,
    error
  } =
    await DB
      .from(
        "answer_sheets"
      )
      .select(
        `
        id,
        student_id,
        subject_id,
        status,
        created_at,
        students(
          id,
          student_no,
          name
        )
        `
      )
      .eq(
        "test_id",
        currentTestId
      )
      .in(
        "status",
        ["marked", "published"]
      )
      .not(
        "student_id",
        "is",
        null
      )
      .order(
        "created_at",
        {
          ascending:false
        }
      );


  if (error) {

    throw error;

  }


  // 生徒×教科ごとに最新答案を選び、生徒単位にまとめる。
  const latestByStudentSubject = new Map();
  (data || []).forEach(answer => {
    const key = answer.student_id + ":" + (answer.subject_id || "__legacy__");
    if (!latestByStudentSubject.has(key)) latestByStudentSubject.set(key, answer);
  });
  const grouped = new Map();
  [...latestByStudentSubject.values()].forEach(answer => {
    if (!grouped.has(answer.student_id)) {
      grouped.set(answer.student_id, { id: answer.id, student_id: answer.student_id, students: answer.students, answers: [] });
    }
    grouped.get(answer.student_id).answers.push(answer);
  });
  students = [...grouped.values()];


  studentSelect.innerHTML = `

    <option value="">
      生徒を選択してください
    </option>

    ${
      students
        .map(
          answer => `

            <option
              value="${escapeHtml(
                answer.student_id
              )}"
            >

              ${escapeHtml(
                [
                  answer.students?.student_no,
                  answer.students?.name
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


  studentSelect.disabled =
    students.length === 0;

  renderReturnStudentChecks();
  if (returnBatchPanel) returnBatchPanel.style.display = students.length ? "block" : "none";


  studentArea.style.display =
    "block";


  if (!students.length) {

    if (returnBatchPanel) returnBatchPanel.style.display = "none";
    setStatus("このテストには採点済み答案がありません。");

    return;

  }


  if (requestedAnswerId) {

    const answer =
      students.find(
        item => item.id === requestedAnswerId || item.answers.some(child => child.id === requestedAnswerId)
      );


    if (answer) {

      currentStudentId =
        answer.student_id;


      studentSelect.value =
        answer.student_id;


      const selectedAnswer = answer.answers.find(item => item.id === requestedAnswerId) || answer.answers[0];
      if (selectedAnswer) {
        answerSheetId = selectedAnswer.id;
        currentSubjectId = selectedAnswer.subject_id || null;
        await loadAnswerData();
        await renderPreview();
        enableActions();
        setStatus("指定された採点済み答案を表示しています。");
      } else {
        await loadAnswer();
      }
      return;
    }
  }

  setStatus(
    `${students.length}人の採点済み答案があります。`
  );

}


/* =========================================================
   ANSWER BY ID
========================================================= */

async function loadAnswerById(
  id
) {

  const {
    data,
    error
  } =
    await DB
      .from(
        "answer_sheets"
      )
      .select(
        `
        id,
        test_id,
        student_id,
        subject_id,
        status
        `
      )
      .eq(
        "id",
        id
      )
      .in(
        "status",
        ["marked", "published"]
      )
      .maybeSingle();


  if (error) {

    throw error;

  }


  if (!data) {

    throw new Error(
      "採点済み答案が見つかりません。"
    );

  }


  currentTestId =
    data.test_id;


  answerSheetId =
    data.id;


  currentStudentId =
    data.student_id;


  testSelect.value =
    data.test_id;


  await loadStudents(
    data.id
  );

}


/* =========================================================
   ANSWER
========================================================= */

async function loadAnswer() {

  if (
    !currentTestId ||
    !currentStudentId
  ) {

    return;

  }


  setStatus(
    "採点済み答案を読み込んでいます..."
  );


  const {
    data,
    error
  } =
    await DB
      .from(
        "answer_sheets"
      )
      .select(
        `
        id,
        test_id,
        student_id,
        subject_id,
        status
        `
      )
      .eq(
        "test_id",
        currentTestId
      )
      .eq(
        "student_id",
        currentStudentId
      )
      .in(
        "status",
        ["marked", "published"]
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

    clearPreview();

    setStatus(
      "採点済み答案がありません。",
      true
    );

    return;

  }


  answerSheetId =
    data.id;
  currentSubjectId = data.subject_id || null;


  await loadAnswerData();


  await renderPreview();


  enableActions();


  setStatus(
    "採点済み答案を表示しています。"
  );

}


/* =========================================================
   DATA
========================================================= */

async function loadAnswerData() {
  const [pageResult, markResult, scoreResult] = await Promise.all([
    DB.from("answer_sheet_pages")
      .select("id,answer_sheet_id,page_no,file_path,file_type,original_name,width_px,height_px")
      .eq("answer_sheet_id", answerSheetId)
      .order("page_no", { ascending: true }),
    DB.from("mark_objects")
      .select("id,answer_sheet_id,layout_box_id,question_id,object_type,text_value,color,font_size,font_family,stroke_width,x,y,width,height,points,created_at")
      .eq("answer_sheet_id", answerSheetId)
      .order("created_at", { ascending: true }),
    DB.from("scores")
      .select("id,answer_sheet_id,layout_box_id,question_id,score,status")
      .eq("answer_sheet_id", answerSheetId)
      .eq("status", "marked")
  ]);

  if (pageResult.error) throw pageResult.error;
  if (markResult.error) throw markResult.error;
  if (scoreResult.error) throw scoreResult.error;

  pages = pageResult.data || [];
  regions = [];
  marks = markResult.data || [];
  scores = scoreResult.data || [];

  let boxQuery = DB.from("layout_boxes")
    .select("id,subject_id,page_no,box_type,box_role,parent_box_id,major_no,subtotal_group,question_id,label,points,x,y,width,height,sort_order")
    .eq("test_id", currentTestId);
  if (currentSubjectId) boxQuery = boxQuery.eq("subject_id", currentSubjectId);
  const { data: boxData, error: boxError } = await boxQuery
    .order("page_no", { ascending: true })
    .order("sort_order", { ascending: true });
  if (boxError) throw boxError;
  boxes = boxData || [];
  const templateResult = await DB.from("test_pages")
    .select("page_no,width_px,height_px")
    .eq("test_id", currentTestId);
  if (templateResult.error) throw templateResult.error;
  templatePages = new Map((templateResult.data || []).map(item => [Number(item.page_no), item]));
}

/* =========================================================
   RENDER
========================================================= */

async function renderPreview() {

  preview.innerHTML =
    "";


  preview.style.display =
    "block";


  if (!pages.length) {

    preview.innerHTML = `

      <div class="return-empty">
        答案ページがありません。
      </div>

    `;

    return;

  }


  for (
    const page
    of pages
  ) {

    const canvas =
      await createReturnedCanvas(
        page
      );


    canvas.style.display =
      "block";


    canvas.style.width =
      "100%";


    canvas.style.height =
      "auto";


    canvas.style.marginBottom =
      "20px";


    preview.appendChild(
      canvas
    );

  }

}


/* =========================================================
   CANVAS
========================================================= */

async function createReturnedCanvas(
  page
) {

  if (!page.file_path) {

    throw new Error(
      `答案${page.page_no}ページの画像がありません。`
    );

  }


  const { data: sourceBlob, error } = await DB
    .storage
    .from("test-files")
    .download(page.file_path);

  if (error || !sourceBlob) {
    throw new Error(`答案${page.page_no}ページの画像を取得できませんでした。`);
  }

  // Blob URLで元画像を読み込み、CanvasのCORS汚染を防ぐ。
  // 元画像のnaturalWidth/naturalHeightをそのまま維持する。
  const sourceUrl = URL.createObjectURL(sourceBlob);
  let image;
  try {
    image = await loadImage(sourceUrl);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }


  const canvas =
    document.createElement(
      "canvas"
    );


  canvas.width =
    image.naturalWidth;


  canvas.height =
    image.naturalHeight;


  const context =
    canvas.getContext(
      "2d"
    );


  context.drawImage(
    image,
    0,
    0
  );


  const template = templatePages.get(Number(page.page_no));
  const templateWidth = Number(template?.width_px) || Number(page.width_px) || image.naturalWidth;
  const templateHeight = Number(template?.height_px) || Number(page.height_px) || image.naturalHeight;
  const scaleX = image.naturalWidth / templateWidth;
  const scaleY = image.naturalHeight / templateHeight;
  const pageBoxes = boxes.filter(box => Number(box.page_no) === Number(page.page_no)).map(box => ({
    ...box,
    x: Number(box.x) * scaleX,
    y: Number(box.y) * scaleY,
    width: Number(box.width) * scaleX,
    height: Number(box.height) * scaleY
  }));
  const answerBoxes = pageBoxes.filter(box =>
    String(box.box_type || "answer") === "answer" &&
    ["answer", "minor"].includes(String(box.box_role || "answer").trim())
  );

  answerBoxes.forEach(box => {
    marks.filter(mark => mark.layout_box_id === box.id)
      .forEach(mark => drawMark(context, mark, box));
  });

  pageBoxes.filter(box => ["subtotal", "total"].includes(String(box.box_role || "").trim()))
    .forEach(box => {
      const value = calculateConfiguredBoxScore(box);
      if (value != null) drawScore(context, value, box);
    });

  return canvas;

}


/* =========================================================
   MARK
========================================================= */

function drawMark(context, mark, box) {
  const boxX = Number(box.x) || 0;
  const boxY = Number(box.y) || 0;
  const boxWidth = Number(box.width) || 0;
  const boxHeight = Number(box.height) || 0;
  if (boxWidth <= 0 || boxHeight <= 0) return;

  const rawX = Number(mark.x) || 0;
  const rawY = Number(mark.y) || 0;
  const rawWidth = Number(mark.width) || 40;
  const rawHeight = Number(mark.height) || rawWidth;
  const normalized = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1 &&
    rawWidth > 0 && rawWidth <= 1.5 && rawHeight > 0 && rawHeight <= 1.5;

  let x, y, width, height, fontSize;
  if (normalized) {
    x = boxX + rawX * boxWidth;
    y = boxY + rawY * boxHeight;
    width = rawWidth * boxWidth;
    height = rawHeight * boxHeight;
    fontSize = Math.max(12, Math.min(width, height, boxHeight * 0.82));
  } else if (mark.points != null && !Array.isArray(mark.points)) {
    // 旧一括採点の固定座標は、解答欄中央に配置する。
    x = boxX + boxWidth / 2;
    y = boxY + boxHeight / 2;
    width = boxWidth * 0.94;
    height = boxHeight * 0.94;
    fontSize = Math.max(12, Math.min(width, height, boxHeight * 0.82));
  } else {
    const cropWidth = 220;
    const cropHeight = cropWidth * boxHeight / boxWidth;
    x = boxX + rawX / cropWidth * boxWidth;
    y = boxY + rawY / cropHeight * boxHeight;
    width = rawWidth / cropWidth * boxWidth;
    height = rawHeight / cropHeight * boxHeight;
    fontSize = Math.max(12, Math.min(width, height));
  }

  context.save();
  context.fillStyle = mark.color || "#d00000";
  context.strokeStyle = mark.color || "#d00000";
  context.lineWidth = Math.max(2, (Number(mark.stroke_width) || 3) * boxWidth / 220);
  context.lineCap = "round";
  context.lineJoin = "round";

  if (mark.object_type === "pen") {
    let points = mark.points;
    if (typeof points === "string") {
      try { points = JSON.parse(points); } catch (_) { points = []; }
    }
    if (Array.isArray(points) && points.length > 1) {
      context.beginPath();
      points.forEach((point, index) => {
        const px = boxX + Math.max(0, Math.min(1, Number(point.x) || 0)) * boxWidth;
        const py = boxY + Math.max(0, Math.min(1, Number(point.y) || 0)) * boxHeight;
        if (index === 0) context.moveTo(px, py); else context.lineTo(px, py);
      });
      context.stroke();
    }
    context.restore();
    return;
  }

  const symbols = { circle: "○", x: "×", triangle: "△" };
  const value = mark.object_type === "text" ? (mark.text_value || "") : (symbols[mark.object_type] || "");
  if (value) {
    context.font = `bold ${fontSize}px ${mark.font_family || "sans-serif"}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(value, x, y, Math.max(1, boxWidth * 0.9));
  }
  context.restore();
}

function calculateConfiguredBoxScore(targetBox) {
  const role = String(targetBox.box_role || "").trim();
  const answerBoxes = boxes.filter(box => ["answer", "minor"].includes(String(box.box_role || "answer").trim()));
  if (role === "total") {
    const answerIds = new Set(answerBoxes.map(box => box.id));
    return scores.filter(row => answerIds.has(row.layout_box_id))
      .reduce((sum, row) => sum + (Number(row.score) || 0), 0);
  }
  if (role !== "subtotal") return null;

  let groupIds = new Set();
  if (targetBox.subtotal_group != null) {
    groupIds = new Set(answerBoxes.filter(box =>
      Number(box.subtotal_group) === Number(targetBox.subtotal_group)
    ).map(box => box.id));
    if (!groupIds.size) return 0;
  }
  if (!groupIds.size && targetBox.major_no != null) {
    groupIds = new Set(answerBoxes.filter(box =>
      Number(box.major_no) === Number(targetBox.major_no)
    ).map(box => box.id));
  }
  if (groupIds.size) {
    return scores.filter(row => groupIds.has(row.layout_box_id))
      .reduce((sum, row) => sum + (Number(row.score) || 0), 0);
  }

  const childIds = new Set([targetBox.id]);
  let changed = true;
  while (changed) {
    changed = false;
    boxes.forEach(box => {
      if (box.parent_box_id && childIds.has(box.parent_box_id) && !childIds.has(box.id)) {
        childIds.add(box.id);
        changed = true;
      }
    });
  }
  if (childIds.size === 1) return null;
  return scores.filter(row => childIds.has(row.layout_box_id))
    .reduce((sum, row) => sum + (Number(row.score) || 0), 0);
}

function drawScore(context, score, box) {
  const x = Number(box.x) || 0;
  const y = Number(box.y) || 0;
  const width = Number(box.width) || 0;
  const height = Number(box.height) || 0;
  if (width <= 0 || height <= 0) return;

  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  context.fillStyle = "#d00000";
  let fontSize = Math.max(8, Math.min(height * 0.94, width * 0.94));
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = "bold " + fontSize + "px sans-serif";
    const scoreText = String(Number(score) || 0);
    while (fontSize > 8 && context.measureText(scoreText).width > width * 0.94) {
      fontSize -= 1;
      context.font = "bold " + fontSize + "px sans-serif";
    }
  context.font = `bold ${fontSize}px sans-serif`;
  context.fillText(scoreText, x + width / 2, y + height / 2, Math.max(1, width * 0.96));
  context.restore();
}

/* =========================================================
   PDF
========================================================= */

async function downloadPdf() {

  if (!pages.length) {

    setStatus(
      "答案がありません。",
      true
    );

    return;

  }


  const JsPDF =
    window.jspdf?.jsPDF;


  if (!JsPDF) {

    throw new Error(
      "PDFライブラリを読み込めませんでした。"
    );

  }


  const first =
    await createReturnedCanvas(
      pages[0]
    );


  const pdf =
    new JsPDF({

      orientation:
        first.width >=
        first.height
          ? "landscape"
          : "portrait",

      unit:
        "px",

      format:
        [
          first.width,
          first.height
        ],

      compress:
        true

    });


  addCanvasToPdf(
    pdf,
    first
  );


  for (
    let index = 1;
    index <
    pages.length;
    index++
  ) {

    const canvas =
      await createReturnedCanvas(
        pages[index]
      );


    pdf.addPage(
      [
        canvas.width,
        canvas.height
      ],
      canvas.width >=
        canvas.height
        ? "landscape"
        : "portrait"
    );


    addCanvasToPdf(
      pdf,
      canvas
    );

  }


  pdf.save(
    "答案_採点済み.pdf"
  );

}


function addCanvasToPdf(
  pdf,
  canvas
) {

  pdf.addImage(
    canvas.toDataURL(
      "image/png"
    ),
    "PNG",
    0,
    0,
    canvas.width,
    canvas.height,
    undefined,
    "NONE"
  );

}


/* =========================================================
   PRINT
========================================================= */

async function printAnswer() {

  if (!pages.length) {

    setStatus(
      "答案がありません。",
      true
    );

    return;

  }


  const printWindow =
    window.open(
      "",
      "_blank"
    );


  if (!printWindow) {

    setStatus(
      "印刷画面を開けませんでした。",
      true
    );

    return;

  }


  printWindow.document.write(`

    <!doctype html>

    <html>

    <head>

      <meta charset="UTF-8">

      <title>
        答案
      </title>

      <style>

        @page {
          margin:0;
        }

        html,
        body {
          margin:0;
          padding:0;
        }

        img {
          display:block;
          width:100%;
          height:auto;
          page-break-after:always;
        }

        img:last-child {
          page-break-after:auto;
        }

      </style>

    </head>

    <body></body>

    </html>

  `);


  printWindow.document.close();


  for (
    const page
    of pages
  ) {

    const canvas =
      await createReturnedCanvas(
        page
      );


    const image =
      printWindow.document
        .createElement(
          "img"
        );


    image.src =
      canvas.toDataURL(
        "image/png"
      );


    printWindow.document.body
      .appendChild(
        image
      );

  }


  await wait(
    500
  );


  printWindow.focus();

  printWindow.print();

}


/* =========================================================
   PNG
========================================================= */

async function downloadPng() {

  if (!pages.length) {

    setStatus(
      "答案がありません。",
      true
    );

    return;

  }


  for (
    const page
    of pages
  ) {

    const canvas =
      await createReturnedCanvas(
        page
      );


    const link =
      document.createElement(
        "a"
      );


    link.href =
      canvas.toDataURL(
        "image/png"
      );


    link.download =
      `答案_採点済み_${String(
        page.page_no
      ).padStart(
        3,
        "0"
      )}.png`;


    document.body.appendChild(
      link
    );


    link.click();


    link.remove();


    await wait(
      120
    );

  }

}


/* =========================================================
   MULTI-STUDENT RETURN EXPORT
========================================================= */

function renderReturnStudentChecks() {
  if (!returnStudentChecks) return;
  returnStudentChecks.innerHTML = students.map(answer => {
    const student = answer.students || {};
    const label = [student.student_no, student.name].filter(Boolean).join(" / ") || "生徒";
    return '<label class="return-student-check"><input type="checkbox" data-return-student="' +
      escapeHtml(answer.student_id) + '"><span>' + escapeHtml(label) + '</span></label>';
  }).join("");
  if (returnSelectAll) returnSelectAll.checked = false;
  updateReturnSelectionCount();
}

function updateReturnSelectionCount() {
  const selected = returnStudentChecks?.querySelectorAll("[data-return-student]:checked").length || 0;
  const total = returnStudentChecks?.querySelectorAll("[data-return-student]").length || 0;
  if (returnSelectionCount) returnSelectionCount.textContent = selected + "人選択 / 全" + total + "人";
  const hasSelection = selected > 0;
  ["returnExportSelectedPdf", "returnExportSelectedZip"].forEach(id => {
    const button = document.getElementById(id);
    if (button) button.disabled = !hasSelection;
  });
}

function selectedReturnAnswers(all = false) {
  if (all) return [...students];
  const ids = new Set([...returnStudentChecks.querySelectorAll("[data-return-student]:checked")].map(input => input.dataset.returnStudent));
  return students.filter(student => ids.has(student.student_id));
}

async function loadAnswerBundleForExport(student) {
  const canvases = [];
  const orderedAnswers = [...(student.answers || [])].sort((a, b) => String(a.subject_id || "").localeCompare(String(b.subject_id || "")));
  for (const answer of orderedAnswers) {
    answerSheetId = answer.id;
    currentStudentId = answer.student_id;
    currentSubjectId = answer.subject_id || null;
    await loadAnswerData();
    for (const page of pages) canvases.push(await createReturnedCanvas(page));
  }
  return { student, canvases };
}


function createAnswerPdf(canvases) {
  const JsPDF = window.jspdf?.jsPDF;
  if (!JsPDF) throw new Error("PDF出力ライブラリを読み込めませんでした。");
  if (!canvases.length) throw new Error("出力できる答案ページがありません。");
  // A4用紙に10mmの余白を確保し、答案全体を縦横比を保って収める。
  const pdf = new JsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const pageWidth = 210, pageHeight = 297, margin = 10;
  canvases.forEach((canvas, index) => {
    if (index > 0) pdf.addPage("a4", "portrait");
    const sourceWidth = Math.max(1, canvas.width), sourceHeight = Math.max(1, canvas.height);
    const scale = Math.min((pageWidth - margin * 2) / sourceWidth, (pageHeight - margin * 2) / sourceHeight);
    const drawWidth = sourceWidth * scale, drawHeight = sourceHeight * scale;
    const x = (pageWidth - drawWidth) / 2, y = (pageHeight - drawHeight) / 2;
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.94), "JPEG", x, y, drawWidth, drawHeight, undefined, "FAST");
  });
  return pdf;
}

function safeExportName(value) {
  return String(value || "生徒").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);
}

function createReturnCoverCanvas(student) {
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 1754;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("答案表紙を作成できませんでした。");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#1f2937";
  context.textAlign = "center";
  context.font = "bold 54px sans-serif";
  context.fillText("採点済み答案", canvas.width / 2, 420);
  context.strokeStyle = "#64748b";
  context.lineWidth = 3;
  context.beginPath(); context.moveTo(150, 480); context.lineTo(1090, 480); context.stroke();
  context.textAlign = "left";
  context.font = "bold 38px sans-serif";
  context.fillText("氏名", 170, 610);
  context.font = "36px sans-serif";
  context.fillText(String(student.students?.name || "—"), 390, 610);
  context.font = "bold 38px sans-serif";
  context.fillText("生徒番号", 170, 710);
  context.font = "36px sans-serif";
  context.fillText(String(student.students?.student_no || "—"), 390, 710);
  context.font = "bold 38px sans-serif";
  context.fillText("テスト", 170, 810);
  context.font = "36px sans-serif";
  context.fillText(String(tests.find(test => test.id === currentTestId)?.name || "—"), 390, 810, 680);
  context.textAlign = "center";
  context.fillStyle = "#64748b";
  context.font = "26px sans-serif";
  context.fillText("定期テスト対策プリント運営事務局", canvas.width / 2, 1510);
  return canvas;
}

async function exportAnswerBatch(format, all) {
  const targets = selectedReturnAnswers(all);
  if (!targets.length) { setStatus("出力する生徒を選択してください。", true); return; }
  const buttons = ["returnExportSelectedPdf", "returnExportAllPdf", "returnExportSelectedZip", "returnExportAllZip"].map(id => document.getElementById(id)).filter(Boolean);
  buttons.forEach(button => button.disabled = true);
  const previousStudentId = currentStudentId;
  const previousTestId = currentTestId;
  if (format === "zip" && !window.JSZip) { setStatus("ZIP出力ライブラリを読み込めませんでした。", true); return; }
  const zip = format === "zip" ? new window.JSZip() : null;
  const combinedCanvases = [];
  let completed = 0;
  try {
    for (const student of targets) {
      const bundle = await loadAnswerBundleForExport(student);
      if (!bundle.canvases.length) throw new Error((student.students?.name || "生徒") + "さんの答案ページがありません。");
      const baseName = safeExportName([student.students?.student_no, student.students?.name].filter(Boolean).join("_"));
      const studentCanvases = [createReturnCoverCanvas(student), ...bundle.canvases];
      if (format === "zip") zip.file(baseName + "_採点済み答案.pdf", createAnswerPdf(studentCanvases).output("blob"));
      else combinedCanvases.push(...studentCanvases);
      completed++;
      setStatus("答案を準備しています " + completed + " / " + targets.length + "人");
    }
    if (format === "pdf") {
      createAnswerPdf(combinedCanvases).save(safeExportName(tests.find(test => test.id === currentTestId)?.name || "答案返却") + (all ? "_全員" : "_選択者") + "_採点済み答案.pdf");
    } else {
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 5 } });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = safeExportName(tests.find(test => test.id === currentTestId)?.name || "答案返却") + (all ? "_全員" : "_選択者") + "_採点済み答案.zip";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    setStatus(targets.length + "人分の答案を出力しました。");
  } catch (error) {
    console.error("batch answer export:", error);
    showError(error.message || "複数答案の出力に失敗しました。");
  } finally {
    currentTestId = previousTestId;
    if (previousStudentId) {
      currentStudentId = previousStudentId;
      try { await loadAnswer(); } catch (error) { console.warn("preview restore:", error); }
    } else clearPreview();
    buttons.forEach(button => button.disabled = false);
    updateReturnSelectionCount();
  }
}



/* =========================================================
   UI
========================================================= */

function resetStudentSelect() {

  studentSelect.innerHTML = `

    <option value="">
      生徒を選択してください
    </option>

  `;


  studentSelect.disabled =
    true;


  studentArea.style.display =
    "none";

}


function enableActions() {

  printButton.disabled =
    false;

  pdfButton.disabled =
    false;

  pngButton.disabled =
    false;

}


function clearPreview() {

  answerSheetId =
    null;

  pages =
    [];

  regions =
    [];

  marks =
    [];

  scores =
    [];

  boxes =
    [];


  preview.innerHTML =
    "";


  preview.style.display =
    "none";


  printButton.disabled =
    true;

  pdfButton.disabled =
    true;

  pngButton.disabled =
    true;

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
      ? "return-status error"
      : "return-status";

}


function showError(
  text
) {

  setStatus(
    text,
    true
  );

}


/* =========================================================
   HELPERS
========================================================= */

function loadImage(
  src
) {

  return new Promise(
    (
      resolve,
      reject
    ) => {

      const image =
        new Image();

      image.crossOrigin = "anonymous";

      image.onload =
        () =>
          resolve(
            image
          );


      image.onerror =
        () =>
          reject(
            new Error(
              "画像を読み込めませんでした。"
            )
          );


      image.src =
        src;

    }
  );

}


function wait(
  milliseconds
) {

  return new Promise(
    resolve =>
      setTimeout(
        resolve,
        milliseconds
      )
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
