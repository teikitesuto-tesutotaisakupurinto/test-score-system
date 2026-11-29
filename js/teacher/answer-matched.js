
"use strict";

/* =========================================================
   答案確認・生徒紐付け

   ・QR自動紐付け済み答案を確認
   ・未紐付け答案を手動紐付け
   ・紐付け変更時は既存answer_regionsを削除
   ・再クロップを実行
   ・生徒情報はこの管理画面では確認可能
   ・採点画面には生徒情報を渡さない
========================================================= */

let DB = null;

let tests = [];

let students = [];

let answers = [];

let selectedTestId = null;

let selectedStatus = "all";


const $ = id =>
  document.getElementById(id);


document.addEventListener(
  "DOMContentLoaded",
  initialize
);


/* =========================================================
   INIT
========================================================= */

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


    $("teacherName").textContent =
      auth.profile?.name ||
      "先生";


    setupEvents();

    await loadTests();

    await loadStudents();


    const params =
      new URLSearchParams(
        location.search
      );


    const requested =
      params.get(
        "test"
      );


    selectedTestId =
      requested && tests.some(test => test.id === requested)
        ? requested
        : "all";

    $("testSelect").value = selectedTestId;
    selectedStatus = $("statusSelect")?.value || "unmatched";
    await loadAnswers();

  } catch (error) {

    console.error(
      "answer-matched:",
      error
    );


    showError(
      error.message ||
      "答案確認画面を読み込めませんでした。"
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {

  $("testSelect")
    ?.addEventListener(
      "change",
      async event => {

        selectedTestId =
          String(
            event.target.value ||
            ""
          ).trim() ||
          null;


        selectedStatus =
          $("statusSelect")?.value ||
          "all";


        await loadAnswers();

      }
    );


  $("statusSelect")
    ?.addEventListener(
      "change",
      () => {

        selectedStatus =
          $("statusSelect").value ||
          "all";


        renderAnswers();

      }
    );


  $("reloadButton")
    ?.addEventListener(
      "click",
      loadAnswers
    );


  $("logoutButton")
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
        created_at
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


  $("testSelect").innerHTML = `

    <option value="all">
      すべてのテスト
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

async function loadStudents() {

  const {
    data,
    error
  } =
    await DB
      .from(
        "students"
      )
      .select(
        `
        id,
        student_no,
        name,
        active
        `
      )
      .order(
        "student_no",
        {
          ascending:true
        }
      );


  if (error) {

    throw error;

  }


  students =
    data || [];

}


/* =========================================================
   ANSWERS
========================================================= */

async function loadAnswers() {

  if (!selectedTestId) {

    answers =
      [];

    renderAnswers();

    setStatus(
      "テストを選択してください。"
    );

    return;

  }


  setStatus(
    "答案を読み込んでいます..."
  );


  let answerQuery = DB
    .from("answer_sheets")
    .select(`
      id,
      test_id,
      student_id,
      qr_value,
      status,
      created_at,
      uploaded_at
    `);

  if (selectedTestId && selectedTestId !== "all") {
    answerQuery = answerQuery.eq("test_id", selectedTestId);
  }

  const { data, error } = await answerQuery.order(
    "created_at",
    { ascending: false }
  );


  if (error) {

    throw error;

  }


  answers =
    data || [];


  renderAnswers();


  const matched =
    answers.filter(
      answer =>
        ["matched"].includes(answer.status) &&
        answer.student_id
    ).length;


  const unmatched =
    answers.filter(
      answer =>
        answer.status ===
        "unmatched" ||
        !answer.student_id
    ).length;


  setStatus(
    `答案 ${answers.length}件 / 紐付け済み ${matched}件 / 未紐付け ${unmatched}件`
  );

}


/* =========================================================
   RENDER
========================================================= */

function renderAnswers() {

  const tbody =
    $("answerTableBody");


  if (!tbody) {

    return;

  }


  let visible =
    answers;


  if (
    selectedStatus ===
    "matched"
  ) {

    visible =
      answers.filter(
        answer =>
          ["matched"].includes(answer.status) &&
          !!answer.student_id
      );

  }


  if (
    selectedStatus ===
    "unmatched"
  ) {

    visible =
      answers.filter(
        answer =>
          answer.status ===
            "unmatched" ||
          !answer.student_id
      );

  }


  if (!visible.length) {

    tbody.innerHTML = `

      <tr>

        <td
          colspan="6"
          class="empty"
        >
          該当する答案はありません。
        </td>

      </tr>

    `;

    return;

  }


  tbody.innerHTML =
    "";


  visible.forEach(
    answer => {

      tbody.appendChild(
        createAnswerRow(
          answer
        )
      );

    }
  );

}


/* =========================================================
   ROW
========================================================= */

function createAnswerRow(
  answer
) {

  const row =
    document.createElement(
      "tr"
    );


  /* 状態 */

  const statusCell =
    document.createElement(
      "td"
    );


  const badge =
    document.createElement(
      "span"
    );


  const matched =
    ["matched"].includes(answer.status) &&
    !!answer.student_id;


  badge.className =
    matched
      ? "status-badge status-matched"
      : "status-badge status-unmatched";


  badge.textContent =
    matched
      ? "紐付け済み"
      : "未紐付け";


  statusCell.appendChild(
    badge
  );


  /* 生徒 */

  const studentCell =
    document.createElement(
      "td"
    );


  const select =
    createStudentSelect(
      answer
    );


  studentCell.appendChild(
    select
  );


  /* QR */

  const qrCell =
    document.createElement(
      "td"
    );


  qrCell.className =
    "qr-value";


  qrCell.title =
    answer.qr_value ||
    "";


  qrCell.textContent =
    answer.qr_value ||
    "-";


  /* ID */

  const idCell =
    document.createElement(
      "td"
    );


  idCell.className =
    "answer-id";


  idCell.title =
    answer.id;


  idCell.textContent =
    answer.id;


  /* 日時 */

  const dateCell =
    document.createElement(
      "td"
    );


  dateCell.textContent =
    formatDate(
      answer.created_at ||
      answer.uploaded_at
    );


  /* 操作 */

  const actionCell =
    document.createElement(
      "td"
    );


  const actions =
    document.createElement(
      "div"
    );


  actions.className =
    "actions";


  const saveButton =
    document.createElement(
      "button"
    );


  saveButton.type =
    "button";


  saveButton.className =
    "btn btn-primary";


  saveButton.textContent =
    "紐付け保存";


  saveButton.addEventListener(
    "click",
    async () => {

      await saveStudent(
        answer,
        select.value ||
        null
      );

    }
  );


  actions.appendChild(
    saveButton
  );


  if (
    answer.student_id
  ) {

    const removeButton =
      document.createElement(
        "button"
      );


    removeButton.type =
      "button";


    removeButton.className =
      "btn";


    removeButton.textContent =
      "解除";


    removeButton.addEventListener(
      "click",
      async () => {

        await unmatchAnswer(
          answer.id
        );

      }
    );


    actions.appendChild(
      removeButton
    );

  }


  const processingLink =
    document.createElement(
      "a"
    );


  processingLink.className =
    "btn";


  processingLink.href =
    `/teacher/answers/processing?answer=${encodeURIComponent(
      answer.id
    )}`;


  processingLink.textContent =
    "処理状況";


  actions.appendChild(
    processingLink
  );


  actionCell.appendChild(
    actions
  );


  row.append(
    statusCell,
    studentCell,
    qrCell,
    idCell,
    dateCell,
    actionCell
  );


  return row;

}


/* =========================================================
   STUDENT SELECT
========================================================= */

function createStudentSelect(
  answer
) {

  const select =
    document.createElement(
      "select"
    );


  select.className =
    "student-select";


  const empty =
    document.createElement(
      "option"
    );


  empty.value =
    "";


  empty.textContent =
    "生徒を選択";


  select.appendChild(
    empty
  );


  students.forEach(
    student => {

      const option =
        document.createElement(
          "option"
        );


      option.value =
        student.id;


      option.textContent =
        `${student.student_no || ""} / ${student.name || ""}${student.active === false ? "（在籍外）" : ""}`;


      option.selected =
        student.id ===
        answer.student_id;


      select.appendChild(
        option
      );

    }
  );


  return select;

}


/* =========================================================
   SAVE
========================================================= */

async function saveStudent(answer, studentId) {
  if (!studentId) {
    setStatus("生徒を選択してください。", true);
    return;
  }

  if (answer.student_id === studentId && answer.status === "matched") {
    setStatus("この答案はすでにその生徒へ紐付いています。");
    return;
  }

  if (!window.confirm("この答案を選択した生徒へ紐付けますか？")) {
    return;
  }

  try {
    setStatus("生徒を紐付けています...");

    const {
      data: existingRegions,
      error: regionsError
    } = await DB
      .from("answer_regions")
      .select("id")
      .eq("answer_sheet_id", answer.id)
      .limit(1);

    if (regionsError) throw regionsError;

    const { error } = await DB
      .from("answer_sheets")
      .update({
        student_id: studentId,
        status: "matched"
      })
      .eq("id", answer.id);

    if (error) throw error;

    let cropWarning = false;
    if (!existingRegions?.length) {
      try {
        await recropAnswer(answer.id);
      } catch (cropError) {
        cropWarning = true;
        console.warn("answer crop regeneration:", cropError);
      }
    }

    setStatus(
      cropWarning
        ? "生徒の紐付けは完了しました。クロップ生成は失敗しましたが、元答案画像で採点できます。"
        : "生徒の紐付けが完了しました。"
    );

    await loadAnswers();

  } catch (error) {
    console.error("save student:", error);
    showError(error.message || "紐付けに失敗しました。");
  }
}


/* =========================================================
   UNMATCH
========================================================= */

async function unmatchAnswer(answerId) {
  const confirmed = window.confirm("この答案の生徒紐付けを解除しますか？");
  if (!confirmed) return;

  try {
    const { data: regions, error: readError } = await DB
      .from("answer_regions")
      .select("image_path")
      .eq("answer_sheet_id", answerId);
    if (readError) throw readError;

    const { error: updateError } = await DB
      .from("answer_sheets")
      .update({ student_id: null, status: "unmatched" })
      .eq("id", answerId);
    if (updateError) throw updateError;

    const { error: deleteError } = await DB
      .from("answer_regions")
      .delete()
      .eq("answer_sheet_id", answerId);
    if (deleteError) throw deleteError;

    const paths = (regions || []).map(row => row.image_path).filter(Boolean);
    if (paths.length) {
      const { error: storageError } = await DB.storage
        .from("student-answers")
        .remove(paths);
      if (storageError) console.warn("答案クロップ画像の削除に失敗しました:", storageError);
    }

    await loadAnswers();
  } catch (error) {
    showError(error.message || "紐付け解除に失敗しました。");
  }
}

/* =========================================================
   RECROP
========================================================= */

async function recropAnswer(answerSheetId) {
  const { data: answer, error: answerError } = await DB.from("answer_sheets")
    .select("id,test_id").eq("id", answerSheetId).single();
  if (answerError) throw answerError;
  const { data: answerPages, error: pageError } = await DB.from("answer_sheet_pages")
    .select("id,page_no,file_path,width_px,height_px").eq("answer_sheet_id", answerSheetId).order("page_no", { ascending: true });
  if (pageError) throw pageError;
  const { data: templatePages, error: templateError } = await DB.from("test_pages")
    .select("page_no,width_px,height_px").eq("test_id", answer.test_id);
  if (templateError) throw templateError;
  const { data: layoutBoxes, error: boxError } = await DB.from("layout_boxes")
    .select("id,page_no,box_type,box_role,x,y,width,height")
    .eq("test_id", answer.test_id).eq("box_type", "answer");
  if (boxError) throw boxError;

  const answerOnlyBoxes = (layoutBoxes || []).filter(box => !["major", "minor"].includes(box.box_role));
  if (!answerPages?.length) throw new Error("答案ページ画像がありません。");
  if (!answerOnlyBoxes.length) throw new Error("採点対象の解答欄が設定されていません。");

  const newPaths = [], newRows = [];
  try {
    for (const answerPage of answerPages) {
      const pageBoxes = answerOnlyBoxes.filter(box => Number(box.page_no) === Number(answerPage.page_no));
      if (!pageBoxes.length) continue;
      const { data: downloaded, error: downloadError } = await DB.storage.from("test-files").download(answerPage.file_path);
      if (downloadError) throw downloadError;
      const image = await blobToImage(downloaded);
      const template = (templatePages || []).find(row => Number(row.page_no) === Number(answerPage.page_no));
      const templateWidth = Number(template?.width_px) || Number(answerPage.width_px) || image.naturalWidth;
      const templateHeight = Number(template?.height_px) || Number(answerPage.height_px) || image.naturalHeight;
      if (!templateWidth || !templateHeight) throw new Error("解答用紙の基準画像サイズを取得できません。");
      for (const box of pageBoxes) {
        const rect = mapTemplateRectToScan(
          { x: Number(box.x), y: Number(box.y), width: Number(box.width), height: Number(box.height) },
          templateWidth, templateHeight, image.naturalWidth, image.naturalHeight
        );
        const crop = cropImage(image, rect);
        if (!crop) {
          console.warn("空の答案クロップをスキップしました。", { pageNo: answerPage.page_no, boxId: box.id, rect });
          continue;
        }
        const blob = await canvasToBlob(crop);
        const path = [answer.test_id, answerSheetId, box.id + ".png"].join("/");
        const { error: uploadError } = await DB.storage.from("student-answers")
          .upload(path, blob, { contentType: "image/png", upsert: true });
        if (uploadError) throw uploadError;
        newPaths.push(path);
        newRows.push({
          answer_sheet_id: answerSheetId, layout_box_id: box.id, page_no: answerPage.page_no,
          image_path: path, x: rect.x, y: rect.y, width: rect.width, height: rect.height
        });
      }
    }
    if (!newRows.length) throw new Error("有効な答案クロップがありません。解答用紙と答案のサイズ・枠位置を確認してください。");
    const { error: insertError } = await DB.from("answer_regions").insert(newRows);
    if (insertError) throw insertError;
  } catch (error) {
    if (newPaths.length) {
      const { error: cleanupError } = await DB.storage.from("student-answers").remove(newPaths);
      if (cleanupError) console.warn("答案クロップの後処理に失敗しました。", cleanupError);
    }
    throw error;
  }
}

/* =========================================================
   IMAGE
========================================================= */

function blobToImage(blob) {
  if (!(blob instanceof Blob) || blob.size === 0) return Promise.reject(new Error("答案画像データが空です。"));
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob), image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (!image.naturalWidth || !image.naturalHeight) return reject(new Error("答案画像の幅または高さが0です。"));
      resolve(image);
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("答案画像を読み込めませんでした。")); };
    image.src = url;
  });
}

function mapTemplateRectToScan(rect, templateWidth, templateHeight, imageWidth, imageHeight) {
  const x = Number(rect.x), y = Number(rect.y), width = Number(rect.width), height = Number(rect.height);
  if (![x, y, width, height, templateWidth, templateHeight, imageWidth, imageHeight].every(Number.isFinite) ||
      templateWidth <= 0 || templateHeight <= 0 || imageWidth <= 0 || imageHeight <= 0 || width <= 0 || height <= 0) {
    throw new Error("枠または画像の座標・サイズが不正です。");
  }
  const directError = Math.abs(Math.log((imageWidth / imageHeight) / (templateWidth / templateHeight)));
  const rotatedError = Math.abs(Math.log((imageWidth / imageHeight) / (templateHeight / templateWidth)));
  if (rotatedError + 0.015 < directError) {
    const sx = imageWidth / templateHeight, sy = imageHeight / templateWidth;
    return { x: (templateHeight - y - height) * sx, y: x * sy, width: height * sx, height: width * sy };
  }
  const sx = imageWidth / templateWidth, sy = imageHeight / templateHeight;
  return { x: x * sx, y: y * sy, width: width * sx, height: height * sy };
}

function cropImage(image, rect) {
  if (!image?.naturalWidth || !image?.naturalHeight) return null;
  const x = Math.max(0, Math.floor(Number(rect.x) || 0));
  const y = Math.max(0, Math.floor(Number(rect.y) || 0));
  if (x >= image.naturalWidth || y >= image.naturalHeight) return null;
  const width = Math.min(image.naturalWidth - x, Math.floor(Number(rect.width) || 0));
  const height = Math.min(image.naturalHeight - y, Math.floor(Number(rect.height) || 0));
  if (width < 1 || height < 1) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("答案切り出し用Canvasを作成できませんでした。");
  context.drawImage(image, x, y, width, height, 0, 0, width, height);
  return canvas;
}

function canvasToBlob(
  canvas
) {

  return new Promise(
    (
      resolve,
      reject
    ) => {

      canvas.toBlob(
        blob => {

          if (!blob) {

            reject(
              new Error(
                "クロップ画像を生成できませんでした。"
              )
            );

            return;

          }


          resolve(
            blob
          );

        },
        "image/png",
        1
      );

    }
  );

}


/* =========================================================
   STATUS
========================================================= */

function setStatus(
  text,
  error = false
) {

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


/* =========================================================
   DATE
========================================================= */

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
