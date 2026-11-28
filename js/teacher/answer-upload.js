"use strict";

/* =========================================================
   答案アップロード

   重要仕様
   ---------------------------------------------------------
   1. テストを選択してからアップロード
   2. ?test=UUID があれば自動選択
   3. PDF / 画像 / ZIP
   4. 1ファイル = 1答案
   5. QRは答案全体を読まない
   6. layout_boxes の box_type = "qr" の範囲だけ読む
   7. QRが読めなければ unmatched
   8. QRが読めれば matched
   9. 手動紐付けも unmatched → matched
========================================================= */


/* =========================================================
   STATE
========================================================= */

let DB = null;

let tests = [];

let selectedTestId = null;

let uploading = false;
let authUserId = null;


/* =========================================================
   DOM
========================================================= */

const teacherName =
  document.getElementById(
    "teacherName"
  );

const testSelect =
  document.getElementById(
    "test"
  );

const modelAnswerLink =
  document.getElementById("modelAnswerLink");

const fileInput =
  document.getElementById(
    "files"
  );

const fileList =
  document.getElementById(
    "fileList"
  );

const uploadButton =
  document.getElementById(
    "uploadButton"
  );

const clearButton =
  document.getElementById(
    "clearButton"
  );

const messageElement =
  document.getElementById(
    "message"
  );

const processingArea =
  document.getElementById(
    "processingArea"
  );

const processingTitle =
  document.getElementById(
    "processingTitle"
  );

const progressBar =
  document.getElementById(
    "progressBar"
  );

const progressText =
  document.getElementById(
    "progressText"
  );

const processingLog =
  document.getElementById(
    "processingLog"
  );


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


    authUserId = auth.user?.id || null;

    if (!authUserId) {
      throw new Error("ログインユーザーIDを取得できません。再ログインしてください。");
    }

    if (teacherName) {

      teacherName.textContent =
        auth.profile?.name ||
        "先生";

    }


    setupEvents();


    await loadTests();


    selectTestFromUrl();
    updateModelAnswerLink();

    updateState();


  } catch (error) {

    console.error(
      "answer-upload initialize:",
      error
    );


    showMessage(
      error.message ||
      "答案アップロード画面を読み込めませんでした。",
      true
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {

  testSelect?.addEventListener(
    "change",
    () => {

      selectedTestId =
        testSelect.value ||
        null;

      updateModelAnswerLink();
      updateState();

    }
  );



  fileInput?.addEventListener(
    "change",
    renderFileList
  );


  uploadButton?.addEventListener(
    "click",
    uploadFiles
  );


  clearButton?.addEventListener(
    "click",
    clearFiles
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
        test_date,
        status
        `
      )
      .order(
        "created_at",
        {
          ascending: false
        }
      );


  if (error) {

    throw error;

  }


  tests =
    data || [];


  if (!testSelect) {

    throw new Error(
      "テスト選択欄が見つかりません。"
    );

  }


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
                formatTestName(
                  test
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
   URL TEST
========================================================= */

function selectTestFromUrl() {

  const params =
    new URLSearchParams(
      location.search
    );


  const testId =
    params.get(
      "test"
    );


  if (!testId) {

    return;

  }


  const exists =
    tests.some(
      test =>
        test.id ===
        testId
    );


  if (!exists) {

    showMessage(
      "URLで指定されたテストが見つかりません。",
      true
    );

    return;

  }


  selectedTestId =
    testId;


  testSelect.value =
    testId;

  updateModelAnswerLink();
}


function updateModelAnswerLink() {
  if (!modelAnswerLink) return;
  modelAnswerLink.href = selectedTestId
    ? `/teacher/tests/model-answer?test=${encodeURIComponent(selectedTestId)}`
    : "/teacher/tests";
  modelAnswerLink.textContent = selectedTestId
    ? "このテストの模範解答を登録する"
    : "模範解答を登録する（テスト選択後）";
}

/* =========================================================
   FILE LIST
========================================================= */

function renderFileList() {

  const files =
    [
      ...(fileInput?.files || [])
    ];


  if (
    !fileList
  ) {

    return;

  }


  if (!files.length) {

    fileList.hidden =
      true;

    fileList.innerHTML =
      "";

    updateState();

    return;

  }


  fileList.hidden =
    false;


  fileList.innerHTML = `

    <div
      style="
        padding:10px;
        margin-top:10px;
        background:#f5f6f7;
        border:1px solid #d5dbe0;
      "
    >

      <strong>
        選択ファイル ${files.length}件
      </strong>

      <div
        style="
          margin-top:7px;
          line-height:1.7;
        "
      >

        ${
          files
            .map(
              (
                file,
                index
              ) => `

                <div>
                  ${index + 1}.
                  ${escapeHtml(
                    file.name
                  )}
                </div>

              `
            )
            .join("")
        }

      </div>

    </div>

  `;


  updateState();

}


/* =========================================================
   STATE
========================================================= */

function updateState() {

  if (!uploadButton) {

    return;

  }


  const ready =
    Boolean(
      selectedTestId
    ) &&
    Boolean(
      fileInput?.files?.length
    ) &&
    !uploading;


  uploadButton.disabled =
    !ready;

}


/* =========================================================
   UPLOAD
========================================================= */

async function uploadFiles() {

  if (uploading) {

    return;

  }


  if (!selectedTestId) {

    showMessage(
      "テストを選択してください。",
      true
    );

    return;

  }


  const files =
    [
      ...(fileInput?.files || [])
    ];


  if (!files.length) {

    showMessage(
      "答案ファイルを選択してください。",
      true
    );

    return;

  }


  uploading =
    true;


  updateState();


  showProcessing();

  clearMessage();


  let success =
    0;

  let failed =
    0;


  try {

    for (
      let index = 0;
      index <
      files.length;
      index++
    ) {

      const file =
        files[index];


      setProgress(
        index,
        files.length,
        `処理中: ${file.name}`
      );


      try {

        await processStudentAnswer(
          file
        );


        success++;


        addLog(
          `完了: ${file.name}`
        );


      } catch (error) {

        failed++;


        console.error(
          file.name,
          error
        );


        addLog(
          `失敗: ${file.name} - ${
            error.message
          }`,
          true
        );

      }


      await nextFrame();

    }


    setProgress(
      files.length,
      files.length,
      "処理完了"
    );


    if (processingTitle) {

      processingTitle.textContent =
        "処理完了";

    }


    if (failed) {

      showMessage(
        `${success}件完了、${failed}件失敗しました。`,
        true
      );

    } else {

      showMessage(
        `${success}件の答案を登録しました。`
      );

    }


  } finally {

    uploading =
      false;


    updateState();

  }

}


/* =========================================================
   PROCESS ONE ANSWER
========================================================= */

async function processStudentAnswer(
  file
) {
  const parsed = await parseInputFile(file);
  if (!parsed?.length) {
    throw new Error("答案ページを取得できませんでした。");
  }

  // 元PDF/画像もStorageへ保存し、DBには実在するStorageパスを記録する。
  const safeName = String(file.name || "answer")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .slice(0, 100) || "answer";
  const token = window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const originalPath = [
    selectedTestId,
    "originals",
    `${token}-${safeName}`
  ].join("/");

  const { error: originalUploadError } = await DB
    .storage
    .from("test-files")
    .upload(originalPath, file, {
      contentType: file.type || "application/octet-stream",
      cacheControl: "3600",
      upsert: false
    });

  if (originalUploadError) throw originalUploadError;

  const {
    data: answer,
    error: answerError
  } = await DB
    .from("answer_sheets")
    .insert({
      test_id: selectedTestId,
      uploaded_by: authUserId,
      uploaded_at: new Date().toISOString(),
      page_count: parsed.length,
      status: "unmatched",
      original_file_path: originalPath,
      qr_value: null
    })
    .select("id,test_id,status")
    .single();

  if (answerError) {
    await DB.storage.from("test-files").remove([originalPath]);
    throw answerError;
  }

  // 元ファイルも含め、途中失敗時にアップロード分をすべてロールバックする。
  const uploadedPaths = [originalPath];

  try {
    for (let index = 0; index < parsed.length; index++) {
      const page = parsed[index];
      const pageNo = index + 1;
      const path = [
        selectedTestId,
        answer.id,
        `page-${String(pageNo).padStart(3, "0")}.png`
      ].join("/");

      const { error } = await DB
        .storage
        .from("test-files")
        .upload(path, page.blob, {
          contentType: "image/png",
          cacheControl: "3600",
          upsert: false
        });

      if (error) throw error;
      uploadedPaths.push(path);

      const { error: pageError } = await DB
        .from("answer_sheet_pages")
        .insert({
          answer_sheet_id: answer.id,
          page_no: pageNo,
          file_path: path,
          file_type: "image/png",
          original_name: file.name,
          width_px: Number(page.width) || null,
          height_px: Number(page.height) || null
        });

      if (pageError) throw pageError;
    }

    // QR判定失敗は答案登録全体を取り消さない。未紐付けとして必ず残す。
    let qrValues = [];
    let qrReadWarning = null;
    try {
      qrValues = await readQrOnlyFromConfiguredRegions(parsed);
    } catch (qrError) {
      qrReadWarning = qrError;
      console.warn("QR読取のみ失敗。答案は未紐付けで保持します。", qrError);
    }

    if (qrValues.length) {
      await matchAnswerByQr(answer.id, qrValues);
    } else {
      const { error: unmatchedError } = await DB
        .from("answer_sheets")
        .update({ status: "unmatched", qr_value: null })
        .eq("id", answer.id);
      if (unmatchedError) throw unmatchedError;
      if (qrReadWarning) console.warn("QR読取エラー:", qrReadWarning.message);
    }
  } catch (error) {
    // 途中失敗でも答案本体・保存済みページ・Storageファイルは削除しない。
    // 手動紐付け画面から復旧できるよう、必ず未紐付けとして残す。
    const { error: keepError } = await DB
      .from("answer_sheets")
      .update({ status: "unmatched" })
      .eq("id", answer.id);

    if (keepError) {
      console.error("答案を未紐付け状態に保持できませんでした。", keepError);
    }

    console.error("答案処理は途中で停止しましたが、既存データは削除していません。", {
      answerId: answer.id,
      uploadedPaths,
      cause: error
    });
    throw new Error(`答案は未紐付けとして保存しました。処理を完了できなかったため、手動紐付け画面で確認してください。詳細: ${error.message || error}`);
  }
}

/* =========================================================
   QR REGIONS
========================================================= */

async function ensureJsQR() {
  if (typeof window.jsQR === "function") return window.jsQR;
  const sources = [
    "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js",
    "https://cdnjs.cloudflare.com/ajax/libs/jsQR/1.4.0/jsQR.min.js",
    "https://unpkg.com/jsqr@1.4.0/dist/jsQR.js"
  ];
  for (const src of sources) {
    const loaded = await new Promise(resolve => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve(typeof window.jsQR === "function");
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
    if (loaded) return window.jsQR;
  }
  throw new Error("QR読み取りライブラリを読み込めません。CDN接続を確認してください。");
}

async function readQrOnlyFromConfiguredRegions(pages) {
  await ensureJsQR();
  const { data: qrBoxes, error: boxError } = await DB.from("layout_boxes")
    .select("id,page_no,box_type,x,y,width,height")
    .eq("test_id", selectedTestId)
    .eq("box_type", "qr");
  if (boxError) throw boxError;
  if (!qrBoxes?.length) {
    console.warn("このテストにはQR読み取り枠が設定されていません。答案は未紐付けで保存します。");
    return [];
  }
  if (typeof jsQR !== "function") throw new Error("QR読み取りライブラリ(jsQR)を読み込めませんでした。");

  const { data: templatePages, error: templateError } = await DB.from("test_pages")
    .select("page_no,width_px,height_px")
    .eq("test_id", selectedTestId);
  if (templateError) throw templateError;

  const decodedValues = [];
  const seenValues = new Set();

  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    const pageNo = index + 1;
    const image = await blobToImage(page.blob);
    const sourceWidth = image.naturalWidth;
    const sourceHeight = image.naturalHeight;
    if (!sourceWidth || !sourceHeight) continue;

    const template = (templatePages || []).find(row => Number(row.page_no) === pageNo);
    const templateWidth = Number(template?.width_px) || sourceWidth;
    const templateHeight = Number(template?.height_px) || sourceHeight;
    const scaleX = sourceWidth / templateWidth;
    const scaleY = sourceHeight / templateHeight;

    const pageBoxes = (qrBoxes || []).filter(box => Number(box.page_no) === pageNo);
    for (const box of pageBoxes) {
      const x = Number(box.x), y = Number(box.y);
      const width = Number(box.width), height = Number(box.height);
      if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;

      // 枠設定時とアップロード時で縦横が入れ替わっていても、
      // 元ページ座標を0/90/180/270度の各向きに変換して読み取る。
      const orientations = [
        { x, y, width, height, pageWidth: templateWidth, pageHeight: templateHeight },
        { x: templateHeight - (y + height), y: x, width: height, height: width, pageWidth: templateHeight, pageHeight: templateWidth },
        { x: templateWidth - (x + width), y: templateHeight - (y + height), width, height, pageWidth: templateWidth, pageHeight: templateHeight },
        { x: y, y: templateWidth - (x + width), width: height, height: width, pageWidth: templateHeight, pageHeight: templateWidth }
      ];

      // 通常向きを先に試し、寸法比が異なる場合は90/270度回転も検査。
      const sourceRatio = sourceWidth / sourceHeight;
      const templateRatio = templateWidth / templateHeight;
      const needsQuarterTurn = Math.abs(sourceRatio - templateRatio) > 0.02;
      const candidates = needsQuarterTurn
        ? orientations
        : orientations.slice(0, 3);

      for (const candidate of candidates) {
        const scaledBox = {
          ...box,
          x: candidate.x * sourceWidth / candidate.pageWidth,
          y: candidate.y * sourceHeight / candidate.pageHeight,
          width: candidate.width * sourceWidth / candidate.pageWidth,
          height: candidate.height * sourceHeight / candidate.pageHeight
        };
        const value = await readQrFromRegion(page, scaledBox);
        const normalized = normalizeQr(value || "");
        if (normalized && !seenValues.has(normalized)) {
          seenValues.add(normalized);
          decodedValues.push(normalized);
        }
      }
    }

    // 1ページに複数のQRがある場合も、全ての登録枠と回転候補を検査する。
  }
  return decodedValues;
}

/* =========================================================
   QR REGION
========================================================= */

async function readQrFromRegion(page, box) {
  if (typeof jsQR !== "function") return null;
  const image = await blobToImage(page.blob);
  const sourceWidth = image.naturalWidth;
  const sourceHeight = image.naturalHeight;
  if (!sourceWidth || !sourceHeight) return null;

  const rawX = Number(box.x), rawY = Number(box.y);
  const rawWidth = Number(box.width), rawHeight = Number(box.height);
  if (![rawX, rawY, rawWidth, rawHeight].every(Number.isFinite) || rawWidth <= 0 || rawHeight <= 0) return null;

  const x = Math.max(0, Math.min(sourceWidth - 1, Math.floor(rawX)));
  const y = Math.max(0, Math.min(sourceHeight - 1, Math.floor(rawY)));
  const right = Math.max(x + 1, Math.min(sourceWidth, Math.ceil(rawX + rawWidth)));
  const bottom = Math.max(y + 1, Math.min(sourceHeight, Math.ceil(rawY + rawHeight)));
  const cropWidth = right - x, cropHeight = bottom - y;
  if (cropWidth <= 0 || cropHeight <= 0) return null;

  const padding = Math.round(Math.min(cropWidth, cropHeight) * 0.05);
  const cropX = Math.max(0, x - padding), cropY = Math.max(0, y - padding);
  const cropRight = Math.min(sourceWidth, right + padding);
  const cropBottom = Math.min(sourceHeight, bottom + padding);
  const actualWidth = cropRight - cropX, actualHeight = cropBottom - cropY;
  if (actualWidth <= 0 || actualHeight <= 0) return null;

  const scale = Math.min(4, Math.max(1, 800 / Math.max(actualWidth, actualHeight)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(actualWidth * scale));
  canvas.height = Math.max(1, Math.round(actualHeight * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("QR読み取り用Canvasを作成できませんでした。");
  context.imageSmoothingEnabled = false;
  context.drawImage(image, cropX, cropY, actualWidth, actualHeight, 0, 0, canvas.width, canvas.height);
  return normalizeQr(scanQrCanvasEnhanced(canvas) || scanQrCanvasEnhanced(canvas, true) || "");
}

/* =========================================================
   QR SCAN - MULTI PASS
========================================================= */

// 通常読取に加えて、拡大・回転・コントラスト補正・二値化を試す。
function scanQrCanvasEnhanced(sourceCanvas, forceInvert = false) {
  if (!sourceCanvas || sourceCanvas.width < 1 || sourceCanvas.height < 1) return null;
  const attempts = [];
  const add = (canvas) => {
    if (canvas && canvas.width > 0 && canvas.height > 0) attempts.push(canvas);
  };
  add(sourceCanvas);

  // QRが小さい場合に備えて最大2.5倍まで拡大
  for (const factor of [1.5, 2, 2.5]) {
    const scaled = document.createElement("canvas");
    scaled.width = Math.max(1, Math.round(sourceCanvas.width * factor));
    scaled.height = Math.max(1, Math.round(sourceCanvas.height * factor));
    const ctx = scaled.getContext("2d", { willReadFrequently: true });
    if (!ctx) continue;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sourceCanvas, 0, 0, scaled.width, scaled.height);
    add(scaled);
  }

  // 90度単位の回転。スキャン画像の向きが違っても読み取る。
  for (const angle of [90, 180, 270]) {
    const rotated = document.createElement("canvas");
    const swap = angle === 90 || angle === 270;
    rotated.width = swap ? sourceCanvas.height : sourceCanvas.width;
    rotated.height = swap ? sourceCanvas.width : sourceCanvas.height;
    const ctx = rotated.getContext("2d", { willReadFrequently: true });
    if (!ctx) continue;
    ctx.translate(rotated.width / 2, rotated.height / 2);
    ctx.rotate(angle * Math.PI / 180);
    ctx.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2);
    add(rotated);
  }

  for (const canvas of attempts) {
    let value = scanQrCanvas(canvas, forceInvert);
    if (value) return value;
    value = scanQrCanvas(canvas, !forceInvert);
    if (value) return value;

    // 薄い印刷・グレー背景・コピー機の濃淡に対応する閾値処理
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) continue;
    let data;
    try {
      data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    } catch (error) {
      console.warn("QR画像データを取得できません。", error);
      continue;
    }
    const thresholds = [96, 128, 160, 192, 216];
    for (const threshold of thresholds) {
      const copy = new Uint8ClampedArray(data.data);
      for (let i = 0; i < copy.length; i += 4) {
        const gray = Math.round(copy[i] * 0.299 + copy[i + 1] * 0.587 + copy[i + 2] * 0.114);
        const bit = gray < threshold ? 0 : 255;
        copy[i] = copy[i + 1] = copy[i + 2] = forceInvert ? 255 - bit : bit;
        copy[i + 3] = 255;
      }
      try {
        const result = jsQR(copy, data.width, data.height, { inversionAttempts: "dontInvert" });
        if (result?.data) return result.data;
      } catch (error) {
        console.warn("QR二値化スキャン失敗", error);
      }
    }
  }
  return null;
}

/* =========================================================
   QR SCAN
========================================================= */

function scanQrCanvas(canvas, invert = false) {
  if (!canvas || !Number.isFinite(canvas.width) || !Number.isFinite(canvas.height) || canvas.width < 1 || canvas.height < 1) return null;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  let imageData;
  try {
    imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  } catch (error) {
    console.warn("QR Canvas読取をスキップしました。", error);
    return null;
  }
  if (!imageData.width || !imageData.height || !imageData.data?.length) return null;
  const pixels = imageData.data;
  if (invert) {
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 255 - pixels[i];
      pixels[i + 1] = 255 - pixels[i + 1];
      pixels[i + 2] = 255 - pixels[i + 2];
    }
  }
  const result = jsQR(pixels, imageData.width, imageData.height, {
    inversionAttempts: invert ? "dontInvert" : "attemptBoth"
  });
  return result?.data || null;
}

/* =========================================================
   MATCH BY QR
========================================================= */

async function matchAnswerByQr(answerId, qrValues) {
  // 複数QRが検出された場合、答案識別コードではなく、
  // students.student_no と完全一致する値を優先して採用する。
  const candidates = [...new Set(
    (Array.isArray(qrValues) ? qrValues : [qrValues])
      .map(value => normalizeQr(value || ""))
      .map(value => value.replace(/^STUDENT:/i, "").trim())
      .filter(Boolean)
  )];

  if (!candidates.length) {
    throw new Error("QRコードに有効な値がありません。");
  }

  let matchedStudent = null;
  let matchedStudentNo = null;

  for (const studentNo of candidates) {
    const { data: matches, error: studentError } = await DB
      .from("students")
      .select("id,student_no,name,active")
      .eq("active", true)
      .eq("student_no", studentNo)
      .limit(2);

    if (studentError) throw studentError;

    if (matches?.length > 1) {
      throw new Error(`生徒番号「${studentNo}」が重複しています。生徒管理で番号を確認してください。`);
    }

    if (matches?.length === 1) {
      matchedStudent = matches[0];
      matchedStudentNo = studentNo;
      break;
    }
  }

  if (!matchedStudent) {
    const { error } = await DB
      .from("answer_sheets")
      .update({
        student_id: null,
        qr_value: candidates.join(" | ").slice(0, 200),
        status: "unmatched"
      })
      .eq("id", answerId);
    if (error) throw error;
    return false;
  }

  const { data: updated, error: updateError } = await DB
    .from("answer_sheets")
    .update({
      student_id: matchedStudent.id,
      qr_value: matchedStudentNo,
      status: "matched"
    })
    .eq("id", answerId)
    .select("id")
    .single();

  if (updateError) throw updateError;
  if (!updated) throw new Error("答案への生徒紐付けを確認できませんでした。");
  return true;
}


/* =========================================================
   FILE PARSER
========================================================= */

async function parseInputFile(
  file
) {

  if (
    window.TEST_SCORE_FILES?.parseFile
  ) {

    return await window.TEST_SCORE_FILES
      .parseFile(
        file
      );

  }


  throw new Error(
    "ファイル解析ライブラリが読み込まれていません。"
  );

}


/* =========================================================
   UI
========================================================= */

function showProcessing() {

  if (
    !processingArea
  ) {

    return;

  }


  processingArea.hidden =
    false;


  if (processingTitle) {

    processingTitle.textContent =
      "処理中";

  }


  if (processingLog) {

    processingLog.innerHTML =
      "";

  }


  setProgress(
    0,
    1,
    "開始しています..."
  );

}


function setProgress(
  current,
  total,
  text
) {

  const percent =
    total > 0
      ? Math.round(
          current /
          total *
          100
        )
      : 0;


  if (progressBar) {

    progressBar.style.width =
      `${percent}%`;

  }


  if (progressText) {

    progressText.textContent =
      text;

  }

}


function addLog(
  text,
  error = false
) {

  if (
    !processingLog
  ) {

    return;

  }


  const element =
    document.createElement(
      "div"
    );


  element.textContent =
    text;


  if (error) {

    element.style.color =
      "#b42318";

  }


  processingLog.appendChild(
    element
  );


  processingLog.scrollTop =
    processingLog.scrollHeight;

}


/* =========================================================
   CLEAR
========================================================= */

function clearFiles() {

  if (fileInput) {

    fileInput.value =
      "";

  }


  if (fileList) {

    fileList.hidden =
      true;

    fileList.innerHTML =
      "";

  }


  if (processingArea) {

    processingArea.hidden =
      true;

  }


  clearMessage();


  updateState();

}


/* =========================================================
   MESSAGE
========================================================= */

function showMessage(
  text,
  error = false
) {

  if (!messageElement) {

    return;

  }


  messageElement.textContent =
    text;


  messageElement.style.color =
    error
      ? "#b42318"
      : "#16834b";

}


function clearMessage() {

  if (
    messageElement
  ) {

    messageElement.textContent =
      "";

  }

}


/* =========================================================
   HELPERS
========================================================= */

function normalizeQr(
  value
) {

  return String(
    value ||
    ""
  )
    .trim();

}


function clamp(
  value,
  min,
  max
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

    return min;

  }


  return Math.max(
    min,
    Math.min(
      max,
      number
    )
  );

}


function blobToImage(blob) {
  if (!(blob instanceof Blob) || blob.size === 0) return Promise.reject(new Error("画像データが空です。"));
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (!image.naturalWidth || !image.naturalHeight) {
        reject(new Error("画像サイズが0です。ファイルを開ける画像形式か確認してください。"));
        return;
      }
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("画像を読み込めませんでした。"));
    };
    image.src = url;
  });
}

function formatTestName(
  test
) {

  return [
    test.name,
    test.subject,
    test.grade,
    test.class_name
  ]
    .filter(Boolean)
    .join(
      " / "
    );

}


function nextFrame() {

  return new Promise(
    resolve =>
      setTimeout(
        resolve,
        0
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
