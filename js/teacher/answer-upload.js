"use strict";

/* =========================================================
   答案アップロード

   重要仕様
   ---------------------------------------------------------
   1. テストを選択してからアップロード
   2. ?test=UUID があれば自動選択
   3. PDF / 画像 / ZIP
   4. 1ファイル = 1答案
   5. QRは答案全体・全ページを走査する
   6. 氏名・答案本文・生徒番号欄は本人確認に使わない
   7. QRが読めなければ unmatched
   8. QRが読めれば matched
   9. QRで本人確認できない答案は登録しない
========================================================= */


/* =========================================================
   STATE
========================================================= */

let DB = null;

let tests = [];
let students = [];
let stagedFiles = [];
let preparing = false;
let selectedTestId = null;
let testSubjects = [];
let selectedSubjectId = null;
let testQrMappings = [];

let uploading = false;
let authUserId = null;
let answerCropConfigCache = new Map();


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
const subjectSelect = document.getElementById("subject");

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
    await loadUploadStudents();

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
  fileInput?.addEventListener("change", () => {
    stagedFiles = [...(fileInput.files || [])].map(file => ({ file, parsed: null, qrValues: [], student: null, testId: "", subjectId: "", test: null, errorText: "" }));
    renderUploadQueue();
    updateState();
    clearMessage();
  });
  uploadButton?.addEventListener("click", uploadFiles);
  clearButton?.addEventListener("click", clearFiles);
  document.getElementById("logoutButton")?.addEventListener("click", async () => await logout());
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


  tests = data || [];
  const { data: mappings, error: mappingError } = await DB.from("test_subjects")
    .select("id,test_id,subject_name,subject_code,qr_value")
    .not("qr_value", "is", null);
  if (mappingError) throw mappingError;
  testQrMappings = mappings || [];
}

async function loadSubjectsForSelectedTest() {
  if (!subjectSelect) return;
  subjectSelect.disabled = true;
  subjectSelect.replaceChildren(new Option("教科を読み込み中...", ""));
  testSubjects = [];
  if (!selectedTestId) { subjectSelect.replaceChildren(new Option("先にテストを選択してください", "")); return; }
  const { data, error } = await DB.from("test_subjects").select("id,subject_name,sort_order").eq("test_id", selectedTestId).order("sort_order", { ascending: true });
  if (error) throw error;
  testSubjects = data || [];
  subjectSelect.replaceChildren(new Option("教科を選択してください", ""));
  testSubjects.forEach(row => subjectSelect.add(new Option(row.subject_name, row.id)));
  subjectSelect.disabled = false;
  const requested = new URLSearchParams(location.search).get("subject");
  if (requested && testSubjects.some(row => row.id === requested)) subjectSelect.value = requested;
  else if (testSubjects.length === 1) subjectSelect.value = testSubjects[0].id;
  selectedSubjectId = subjectSelect.value || null;
  updateState();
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


  selectedTestId = testId;
  testSelect.value = testId;

  updateModelAnswerLink();
  loadSubjectsForSelectedTest().catch(error => showMessage(error.message, true));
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

async function renderFileList() {
  await prepareSelectedFiles();
}



/* =========================================================
   STATE
========================================================= */

function updateState() {
  const busy = uploading || preparing;
  const ready = (fileInput?.files?.length || stagedFiles.length) > 0 && !busy;
  if (uploadButton) {
    uploadButton.disabled = !ready;
    uploadButton.textContent = preparing ? "QR照合中..." : uploading ? "アップロード中..." : "アップロード開始";
  }
  if (fileInput) fileInput.disabled = busy;
  if (clearButton) clearButton.disabled = busy;
}



/* =========================================================
   UPLOAD
========================================================= */

function renderUploadQueue() {
  if (!fileList) return;
  const files = [...(fileInput?.files || [])];
  fileList.hidden = !files.length;
  fileList.innerHTML = files.map(file => `<div class="upload-queue-item"><span>${escapeHtml(file.name)}</span><small>${(file.size / 1024 / 1024).toFixed(1)} MB</small></div>`).join("");
}

async function prepareFilesForUpload(testId, subjectId) {
  const files = [...(fileInput?.files || [])];
  const results = new Array(files.length);
  let cursor = 0;
  let completed = 0;
  const worker = async () => {
    while (cursor < files.length) {
      const index = cursor++;
      const file = files[index];
      let parsed = [], qrValues = [], student = null, errorText = "", originalPath = null;
      try {
        parsed = await parseInputFile(file);
        if (!parsed?.length) throw new Error("答案ページを読み込めませんでした。");
        const identity = await identifyStudentFromWholeAnswer(parsed);
        qrValues = identity.qrValues || [];
        student = identity.student || null;
        if (!student) throw new Error(identity.reason || "QRコードから本人を特定できませんでした。");
        originalPath = await uploadOriginalSource(file, testId);
        if (!originalPath) throw new Error("原本ファイルの保存先を取得できませんでした。");
      } catch (error) {
        errorText = error?.message || String(error) || "答案の解析に失敗しました。";
        if (originalPath) {
          try {
            const { error: cleanupError } = await DB.storage.from("test-files").remove([originalPath]);
            if (cleanupError) console.error("一時原本の削除に失敗しました。", cleanupError);
          } catch (cleanupError) {
            console.error("一時原本の削除処理自体に失敗しました。", cleanupError);
          }
        }
        originalPath = null;
        student = null;
      }
      results[index] = {
        file, parsed, qrValues, student, originalPath,
        testId, subjectId,
        test: tests.find(t => t.id === testId) || null,
        errorText
      };
      completed++;
      setProgress(completed, files.length, "QR照合・原本保存: " + completed + "/" + files.length + "件");
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
  stagedFiles = results;
  return results;
}

async function uploadFiles() {
  if (uploading || preparing) return;
  const files = [...(fileInput?.files || [])];
  if (!files.length) { showMessage("答案ファイルを選択してください。", true); return; }
  uploading = true; preparing = true; updateState(); showProcessing(); clearMessage();
  let success = 0, failed = 0;
  try {
    await ensureJsQR();
    setProgress(0, files.length, "答案ファイルを順番に処理します。");
    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      let parsed = [], originalPath = null, registrationStarted = false, identity = null;
      setProgress(index, files.length, `答案解析・QR自動判定中: ${index + 1}/${files.length}件（${file.name}）`);
      try {
        parsed = await parseInputFile(file);
        if (!parsed?.length) throw new Error("答案ページを読み込めませんでした。");
        identity = await identifyStudentFromWholeAnswer(parsed);
        const student = identity.student || null;
        if (!student) throw new Error(identity.reason || "生徒番号QRを確認できませんでした。");
        if (!identity.testId || !identity.subjectId) throw new Error(identity.reason || "テスト識別QRを確認できませんでした。");
        const detectedTest = tests.find(t => t.id === identity.testId);
        const detectedSubject = testQrMappings.find(row => row.id === identity.subjectId);
        if (!detectedTest || !detectedSubject) throw new Error("QRに対応するテストまたは教科が見つかりません。");
        setProgress(index, files.length, `原本保存中: ${index + 1}/${files.length}件（${file.name}）`);
        originalPath = await uploadOriginalSource(file, identity.testId);
        if (!originalPath) throw new Error("原本ファイルの保存先を取得できませんでした。");
        setProgress(index, files.length, `答案ページ登録中: ${index + 1}/${files.length}件（${file.name}）`);
        registrationStarted = true;
        await processStudentAnswer(file, identity.testId, parsed, identity.qrValues || [], student, originalPath, identity.subjectId);
        originalPath = null; success++;
        addLog(`完了: ${file.name} / ${student.name} / ${formatTestName(detectedTest)} / ${detectedSubject.subject_name}`);
      } catch (error) {
        failed++; console.error("答案ファイル処理失敗:", file.name, error);
        addLog(`失敗: ${file.name} — ${error?.message || String(error)}`, true);
        if (!registrationStarted) {
          try {
            const errorId = await saveQrReadError(file, error, identity, originalPath);
            addLog(errorId ? "QRエラー管理に記録しました。" : "QRエラー記録に失敗しました。", !errorId);
            if (errorId) originalPath = null;
          } catch (logError) {
            console.error("QRエラー記録失敗:", logError);
            addLog("QRエラー記録に失敗しました。", true);
          }
        }
        if (originalPath && !registrationStarted) {
          try {
            const { error: cleanupError } = await DB.storage.from("test-files").remove([originalPath]);
            if (cleanupError) console.error("一時原本の削除に失敗しました。", cleanupError);
          } catch (cleanupError) { console.error("一時原本の削除処理自体に失敗しました。", cleanupError); }
        }
      } finally { parsed = null; }
      setProgress(index + 1, files.length, `答案登録: ${index + 1}/${files.length}件（成功 ${success}・失敗 ${failed}）`);
      await nextFrame();
    }
    if (processingTitle) processingTitle.textContent = "処理完了";
    const summary = `${success}件登録、${failed}件失敗`;
    showMessage(summary + (failed ? "。失敗答案はログを確認し、そのファイルだけ再登録してください。" : ""), failed > 0);
    setProgress(files.length, files.length, "処理完了");
  } catch (error) {
    console.error("答案一括登録エラー:", error);
    showMessage(error.message || "答案の解析に失敗しました。", true);
    if (processingTitle) processingTitle.textContent = "処理を中止しました";
  } finally { uploading = false; preparing = false; updateState(); }
}


/* =========================================================
   PROCESS ONE ANSWER
========================================================= */

function isRetryableStorageError(error) {
  const status = Number(error?.statusCode || error?.status || error?.context?.status || 0);
  if ([408, 425, 429].includes(status) || status >= 500) return true;
  const message = String(error?.message || error || "").toLowerCase();
  return error instanceof TypeError ||
    /failed to fetch|network|timeout|timed out|connection|temporar|load failed/.test(message);
}

async function uploadStorageWithRetry(path, blob, options, label) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { error } = await DB.storage.from("test-files").upload(path, blob, { ...options, upsert: true });
      if (!error) { await syncGoogleDriveFile("test-files", path); return; }
      lastError = error;
      if (!isRetryableStorageError(error) || attempt === 3) throw error;
    } catch (error) {
      lastError = error;
      if (!isRetryableStorageError(error) || attempt === 3) {
        throw new Error(`${label || "ファイル"}の保存に失敗しました: ${error?.message || error}`);
      }
    }
    const delay = 800 * (2 ** attempt) + Math.floor(Math.random() * 300);
    setProgress(0, 1, `${label || "ファイル"}の通信を再試行中（${attempt + 1}/3）...`);
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  throw lastError || new Error("ファイル保存に失敗しました。");
}

async function uploadOriginalSource(file, testId) {
  const safeName = String(file.name || "answer").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100) || "answer";
  const token = window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const originalPath = [testId, "originals", `${token}-${safeName}`].join("/");
  await uploadStorageWithRetry(originalPath, file, {
    contentType: file.type || "application/octet-stream", cacheControl: "3600"
  }, "原本PDF");
  return originalPath;
}

async function saveQrReadError(file, error, identity = null, existingPath = null) {
  const errorId = window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const safeName = String(file?.name || "answer")
    .replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100) || "answer";
  let originalPath = existingPath || null;
  if (!originalPath && file) {
    originalPath = `qr-errors/${errorId}/${safeName}`;
    try {
      await uploadStorageWithRetry(originalPath, file, {
        contentType: file.type || "application/octet-stream", cacheControl: "3600"
      }, "QRエラー原本");
    } catch (storageError) {
      console.error("QRエラー原本の保存に失敗しました。", storageError);
      originalPath = null;
    }
  }
  const message = String(error?.message || error || "QR読取に失敗しました。").slice(0, 2000);
  const values = Array.isArray(identity?.qrValues) ? identity.qrValues : [];
  let errorCode = "QR_IDENTIFICATION_ERROR";
  if (/答案ページを読み込めません|解析|PDF|画像/.test(message) && !identity) errorCode = "FILE_PARSE_ERROR";
  else if (!values.length) errorCode = "QR_NOT_FOUND";
  else if (/登録されていない生徒番号/.test(message)) errorCode = "UNKNOWN_STUDENT_QR";
  else if (/生徒番号.*重複/.test(message)) errorCode = "DUPLICATE_STUDENT_QR";
  else if (/異なる生徒番号/.test(message)) errorCode = "MULTIPLE_STUDENT_QR";
  else if (identity && !identity.student) errorCode = "STUDENT_QR_NOT_FOUND";
  else if (identity?.student && !identity?.testId) errorCode = "TEST_QR_NOT_FOUND";
  else if (/異なるテスト識別QR/.test(message)) errorCode = "MULTIPLE_TEST_QR";
  else if (/テストまたは教科/.test(message)) errorCode = "UNKNOWN_TEST_OR_SUBJECT";

  const { error: insertError } = await DB.from("qr_read_errors").insert({
    id: errorId,
    uploaded_by: authUserId,
    file_name: String(file?.name || "answer").slice(0, 255),
    file_size: Number(file?.size) || null,
    content_type: file?.type || null,
    original_file_path: originalPath,
    test_id: identity?.testId || null,
    subject_id: identity?.subjectId || null,
    qr_values: values.map(value => String(value).slice(0, 300)).slice(0, 30),
    error_code: errorCode,
    error_message: message,
    status: "open"
  });
  if (insertError) {
    if (originalPath && !existingPath) {
      const { error: removeError } = await DB.storage.from("test-files").remove([originalPath]);
      if (removeError) console.error("孤立したQRエラー原本を削除できませんでした。", removeError);
    }
    throw insertError;
  }
  return errorId;
}

async function getAnswerCropConfig(testId, subjectId) {
  const key = testId + ":" + subjectId;
  if (answerCropConfigCache.has(key)) return answerCropConfigCache.get(key);
  const pending = (async () => {
    const [boxResult, pageResult] = await Promise.all([
      DB.from("layout_boxes")
        .select("id,page_no,box_type,box_role,label,x,y,width,height,question_id")
        .eq("test_id", testId).eq("subject_id", subjectId).eq("box_type", "answer"),
      DB.from("test_pages")
        .select("page_no,width_px,height_px")
        .eq("test_id", testId).eq("subject_id", subjectId)
    ]);
    if (boxResult.error) throw boxResult.error;
    if (pageResult.error) throw pageResult.error;
    const excluded = new Set(["QR", "氏名", "生徒番号", "合計", "小計"]);
    const boxesByPage = new Map();
    (boxResult.data || []).filter(box =>
      ["answer", "minor"].includes(String(box.box_role || "answer").trim()) &&
      !excluded.has(String(box.label || "").trim())
    ).forEach(box => {
      const pageNo = Number(box.page_no) || 1;
      if (!boxesByPage.has(pageNo)) boxesByPage.set(pageNo, []);
      boxesByPage.get(pageNo).push(box);
    });
    const templates = new Map((pageResult.data || []).map(page => [Number(page.page_no), page]));
    return { boxesByPage, templates };
  })();
  answerCropConfigCache.set(key, pending);
  try { return await pending; }
  catch (error) { answerCropConfigCache.delete(key); throw error; }
}

async function openCropSource(blob) {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("答案ページ画像を開けませんでした。"));
      image.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function mapCropRect(box, template, imageWidth, imageHeight) {
  const x = Number(box.x), y = Number(box.y), width = Number(box.width), height = Number(box.height);
  const templateWidth = Number(template?.width_px) || imageWidth;
  const templateHeight = Number(template?.height_px) || imageHeight;
  if (![x,y,width,height,templateWidth,templateHeight,imageWidth,imageHeight].every(Number.isFinite) ||
      templateWidth <= 0 || templateHeight <= 0 || imageWidth <= 0 || imageHeight <= 0) {
    throw new Error("答案枠の座標または画像サイズが不正です。");
  }
  const directError = Math.abs(Math.log((imageWidth / imageHeight) / (templateWidth / templateHeight)));
  const rotatedError = Math.abs(Math.log((imageWidth / imageHeight) / (templateHeight / templateWidth)));
  if (rotatedError + 0.015 < directError) {
    const sx = imageWidth / templateHeight, sy = imageHeight / templateWidth;
    return { x:(templateHeight-y-height)*sx, y:x*sy, width:height*sx, height:width*sy };
  }
  const sx = imageWidth / templateWidth, sy = imageHeight / templateHeight;
  return { x:x*sx, y:y*sy, width:width*sx, height:height*sy };
}

async function makeAnswerCropBlob(cropSource, rect) {
  const sx = Math.max(0, Math.floor(rect.x));
  const sy = Math.max(0, Math.floor(rect.y));
  const sw = Math.max(1, Math.min(cropSource.width - sx, Math.ceil(rect.width)));
  const sh = Math.max(1, Math.min(cropSource.height - sy, Math.ceil(rect.height)));
  if (sx >= cropSource.width || sy >= cropSource.height || sw < 2 || sh < 2) {
    throw new Error("答案枠が画像範囲外です。枠設定を確認してください。");
  }
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("クロップ画像を作成できません。");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, sw, sh);
  context.drawImage(cropSource.source, sx, sy, sw, sh, 0, 0, sw, sh);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.88));
  if (blob && blob.size) return blob;
  const fallback = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!fallback || !fallback.size) throw new Error("クロップ画像を書き出せません。");
  return fallback;
}

async function prepareAnswerCrops(answerId, testId, subjectId, parsed, uploadedPaths) {
  const config = await getAnswerCropConfig(testId, subjectId);
  const regionRows = [];
  let completed = 0;
  const jobs = [];
  for (let index = 0; index < parsed.length; index++) {
    const pageNo = index + 1;
    const boxes = config.boxesByPage.get(pageNo) || [];
    if (boxes.length) jobs.push({ pageNo, page: parsed[index], boxes });
  }
  for (const job of jobs) {
    const blob = job.page?.blob;
    if (!blob) continue;
    const source = await openCropSource(blob);
    try {
      const template = config.templates.get(job.pageNo);
      let cropSource = source;
      try {
        const normalized = await window.AnswerCornerNormalizer?.normalize(source, template);
        if (normalized) {
          cropSource = normalized;
          console.info("四隅マーカーを検出し、答案ページを補正しました。", { answerId, pageNo: job.pageNo });
        } else {
          console.info("四隅マーカーを確認できないため、従来の切り抜き方式を使用します。", { answerId, pageNo: job.pageNo });
        }
      } catch (alignmentError) {
        console.warn("答案ページの補正に失敗したため、従来の切り抜き方式を使用します。", { answerId, pageNo: job.pageNo, error: alignmentError });
      }
      const tasks = job.boxes.slice();
      const workers = Array.from({ length: Math.min(3, tasks.length) }, async () => {
        while (tasks.length) {
          const box = tasks.shift();
          try {
            const rect = mapCropRect(box, template, cropSource.width, cropSource.height);
            const cropBlob = await makeAnswerCropBlob(cropSource, rect);
            const extension = cropBlob.type === "image/webp" ? "webp" : "png";
            const path = [testId, answerId, "crops", box.id + "." + extension].join("/");
            await uploadStorageWithRetry(path, cropBlob, {
              contentType: cropBlob.type || "image/png", cacheControl: "31536000"
            }, "答案クロップ画像");
            uploadedPaths.push(path);
            regionRows.push({
              answer_sheet_id: answerId,
              layout_box_id: box.id,
              question_id: box.question_id || null,
              page_no: job.pageNo,
              image_path: path,
              x: Number(box.x) || 0,
              y: Number(box.y) || 0,
              width: Number(box.width) || 0,
              height: Number(box.height) || 0
            });
            completed++;
          } catch (error) {
            console.warn("答案クロップを準備できませんでした。採点時の原本フォールバックを使用します。", {
              answerId, pageNo: job.pageNo, layoutBoxId: box.id, error
            });
          }
        }
      });
      await Promise.all(workers);
    } finally {
      source.close();
    }
  }
  if (regionRows.length) {
    const { error } = await DB.from("answer_regions").insert(regionRows);
    if (error) {
      await DB.storage.from("student-answers").remove(uploadedPaths.filter(path => path.includes("/crops/")));
      throw error;
    }
  }
  return { completed, expected: jobs.reduce((sum, job) => sum + job.boxes.length, 0) };
}

async function sha256File(file) {
  if (!window.crypto?.subtle) throw new Error("原本のSHA-256検証に必要な暗号機能を利用できません。");
  const digest = await window.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function processStudentAnswer(file, testId, parsed, qrValues, student, preuploadedOriginalPath = null, subjectId = null) {
  if (!parsed?.length) throw new Error("答案ページを取得できませんでした。");
  if (!subjectId) throw new Error("教科が選択されていません。");
  const originalPath = preuploadedOriginalPath || await uploadOriginalSource(file, testId);

  const { data: answer, error: answerError } = await DB.from("answer_sheets").insert({
    test_id: testId, subject_id: subjectId, student_id: student.id, uploaded_by: authUserId,
    uploaded_at: new Date().toISOString(), page_count: parsed.length,
    status: "unmatched", original_file_path: originalPath,
    qr_value: student.student_no || null
  }).select("id,test_id,status").single();
  if (answerError) {
    await DB.storage.from("test-files").remove([originalPath]);
    throw answerError;
  }

  const uploadedPaths = [originalPath];
  try {
    const originalHash = await sha256File(file);
    const { error: integrityError } = await DB.from("answer_original_integrity").insert({
      answer_sheet_id: answer.id,
      original_file_path: originalPath,
      sha256_hex: originalHash,
      byte_size: Number(file.size) || null,
      recorded_by: authUserId
    });
    if (integrityError) throw integrityError;
    const pageRows = new Array(parsed.length);
    // Chromebookのメモリ負荷を抑えながら、ページ画像を最大3件ずつ並列保存する。
    // 同時アップロード数を固定し、ページ数に比例して通信を増やさない。
    const pageTasks = parsed.map((page, index) => ({ page, index }));
    let pageTaskIndex = 0;
    let pageUploadError = null;
    const pageUploadWorkers = Array.from(
      { length: Math.min(3, pageTasks.length) },
      async () => {
        while (!pageUploadError) {
          const taskIndex = pageTaskIndex++;
          if (taskIndex >= pageTasks.length) return;
          const { page, index } = pageTasks[taskIndex];
          const pageNo = index + 1;
          try {
            const mimeType = page.mimeType || page.blob?.type || "image/png";
            const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : mimeType === "image/gif" ? "gif" : mimeType === "image/bmp" ? "bmp" : "png";
            const reuseOriginal = parsed.length === 1 && page.type === "image" && page.blob === file;
            const path = reuseOriginal
              ? originalPath
              : [testId, answer.id, `page-${String(pageNo).padStart(3, "0")}.${extension}`].join("/");
            if (!reuseOriginal) {
              await uploadStorageWithRetry(path, page.blob, {
                contentType: mimeType, cacheControl: "3600"
              }, `答案ページ ${pageNo}/${parsed.length}`);
              uploadedPaths.push(path);
            }
            pageRows[index] = {
              answer_sheet_id: answer.id, page_no: pageNo, file_path: path,
              file_type: mimeType, original_name: page.sourcePath || page.name || file.name,
              width_px: Number(page.width) || null, height_px: Number(page.height) || null
            };
          } catch (error) {
            pageUploadError = error;
          }
        }
      }
    );
    await Promise.all(pageUploadWorkers);
    if (pageUploadError) throw pageUploadError;

    const { error: pageRowsError } = await DB.from("answer_sheet_pages").insert(pageRows);
    if (pageRowsError) throw pageRowsError;

    // 採点画面を開く前に、全ページの全解答枠を切り抜いて専用保存する。
    // 以後の採点画面では原本PDFの取得・クロップを繰り返さない。
    try {
      addLog("採点用の解答枠画像をバックグラウンド準備中...");
      const cropResult = await prepareAnswerCrops(answer.id, testId, subjectId, parsed, uploadedPaths);
      console.info("答案クロップ事前生成:", { answerId: answer.id, ...cropResult });
    } catch (cropError) {
      // クロップ準備だけの失敗で答案自体を消さない。採点画面は原本からの互換表示へフォールバックする。
      console.error("答案クロップ事前生成に失敗しました。原本表示へフォールバックします。", cropError);
    }

    // ページと事前生成画像の登録が完了してからmatchedへ変更する。
    const { error: matchError } = await DB.from("answer_sheets").update({ status: "matched" }).eq("id", answer.id).eq("status", "unmatched");
    if (matchError) throw matchError;
  } catch (error) {
    // ページ保存に失敗した答案を採点対象・手動紐付け対象として残さない。
    const { error: pageDeleteError } = await DB.from("answer_sheet_pages").delete().eq("answer_sheet_id", answer.id);
    if (pageDeleteError) console.error("途中作成した答案ページを削除できませんでした。", pageDeleteError);
    const { error: regionDeleteError } = await DB.from("answer_regions").delete().eq("answer_sheet_id", answer.id);
    if (regionDeleteError) console.error("途中作成したクロップ情報を削除できませんでした。", regionDeleteError);
    const testFilePaths = uploadedPaths.filter(path => !path.includes("/crops/"));
    const cropPaths = uploadedPaths.filter(path => path.includes("/crops/"));
    const { error: storageDeleteError } = await DB.storage.from("test-files").remove(testFilePaths);
    if (storageDeleteError) console.error("途中アップロードした原本・ページ画像を削除できませんでした。", storageDeleteError);
    if (cropPaths.length) {
      const { error: cropDeleteError } = await DB.storage.from("student-answers").remove(cropPaths);
      if (cropDeleteError) console.error("途中アップロードしたクロップ画像を削除できませんでした。", cropDeleteError);
    }
    const { error: answerDeleteError } = await DB.from("answer_sheets").delete().eq("id", answer.id);
    if (answerDeleteError) console.error("途中作成した答案レコードを削除できませんでした。", answerDeleteError);
    console.error("答案処理は途中で停止し、採点対象への登録を取り消しました。", { answerId: answer.id, cause: error });
    throw new Error(`答案の登録を取り消しました。QR本人確認後に再アップロードしてください。詳細: ${error.message || error}`);
  }
}




/* =========================================================
   UPLOAD PREPARATION: QR -> STUDENT -> TEST
========================================================= */
async function loadUploadStudents() {
  const { data, error } = await DB.from("students")
    .select("id,student_no,name,active,grade,class_name,class_id")
    .eq("active", true)
    .order("student_no", { ascending: true });
  if (error) throw error;
  students = data || [];
}

async function prepareSelectedFiles() {
  if (preparing || uploading) return;
  const files = [...(fileInput?.files || [])];
  stagedFiles = [];
  if (!files.length) {
    if (fileList) { fileList.hidden = true; fileList.replaceChildren(); }
    updateState();
    return;
  }
  preparing = true;
  updateState();
  showMessage("答案全体・全ページを読み取り、QRコードだけで本人確認しています。");
  try {
    await ensureJsQR();
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      let parsed = [], qrValues = [], student = null, errorText = "";
      try {
        parsed = await parseInputFile(file);
        if (!parsed?.length) throw new Error("答案ページを読み込めませんでした。");
        const identity = await identifyStudentFromWholeAnswer(parsed);
        qrValues = identity.qrValues;
        student = identity.student;
        errorText = identity.reason || "";
        stagedFiles.push({ file, parsed, qrValues, student, testId: identity.testId || "", subjectId: identity.subjectId || "", test: tests.find(t => t.id === identity.testId) || null, errorText });
      } catch (e) {
        errorText = e.message || "答案を解析できませんでした。";
        stagedFiles.push({ file, parsed, qrValues, student, testId: "", subjectId: "", test: null, errorText });
      }
    }
    renderStagedFiles();
  } finally {
    preparing = false;
    updateState();
  }
}

let nativeQrDetectorPromise = null;

async function getNativeQrDetector() {
  if (!("BarcodeDetector" in window)) return null;
  if (!nativeQrDetectorPromise) {
    nativeQrDetectorPromise = (async () => {
      try {
        const supported = typeof window.BarcodeDetector.getSupportedFormats === "function"
          ? await window.BarcodeDetector.getSupportedFormats()
          : ["qr_code"];
        if (!supported.includes("qr_code")) return null;
        return new window.BarcodeDetector({ formats: ["qr_code"] });
      } catch (_) {
        return null;
      }
    })();
  }
  return nativeQrDetectorPromise;
}

async function detectNativeQrValues(source) {
  const detector = await getNativeQrDetector();
  if (!detector || !source) return [];
  try {
    const results = await detector.detect(source);
    return [...new Set((results || [])
      .map(item => normalizeQr(item.rawValue || ""))
      .map(value => value.replace(/^STUDENT:/i, "").trim())
      .filter(Boolean))];
  } catch (error) {
    console.warn("高速QR検出を利用できないため互換読取へ切り替えます。", error);
    return [];
  }
}

async function scanQrAcrossPages(pages) {
  await ensureJsQR();
  const decoded = [], seen = new Set();
  const addValue = value => {
    const normalized = normalizeQr(value || "").replace(/^STUDENT:/i, "").trim();
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      decoded.push(normalized);
    }
  };

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    let pageFound = false;
    const page = pages[pageIndex];
    const image = page.image || await blobToImage(page.blob);
    page.image = null;
    const maxSide = 1600;
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const base = document.createElement("canvas");
    base.width = Math.max(1, Math.round(image.naturalWidth * scale));
    base.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const baseContext = base.getContext("2d", { willReadFrequently: true });
    if (!baseContext) continue;
    baseContext.imageSmoothingEnabled = true;
    baseContext.imageSmoothingQuality = "high";
    baseContext.drawImage(image, 0, 0, base.width, base.height);

    // Chromiumのネイティブ検出器が利用できる場合はページ全体を一括検出する。
    // BarcodeDetectorは複数QRも配列で返すため、全コードを照合してから採用する。
    const pageValuesBefore = decoded.length;
    const nativeValues = await detectNativeQrValues(base);
    nativeValues.forEach(addValue);
    if (nativeValues.length) pageFound = true;

    // ネイティブ検出が利用できない／検出できない場合だけjsQRで全体・分割走査する。
    if (nativeValues.length === 0) {
      try {
        const fullData = baseContext.getImageData(0, 0, base.width, base.height);
        const fullResult = window.jsQR(fullData.data, fullData.width, fullData.height, { inversionAttempts: "attemptBoth" });
        if (fullResult?.data) { pageFound = true; addValue(fullResult.data); }
      } catch (error) {
        console.warn("QR全体スキャンをスキップしました。", error);
      }
    }

    // 小さなQRや余白の多い答案に対応。ネイティブ検出できなかったページだけ
    // 重なりを持たせた3×3領域で検出する。
    // 各領域は個別に拡大・回転・反転・濃淡補正して読む。
    const tileWidth = Math.max(1, Math.ceil(base.width * 0.56));
    const tileHeight = Math.max(1, Math.ceil(base.height * 0.56));
    const xPositions = [...new Set([0, Math.round((base.width - tileWidth) / 2), Math.max(0, base.width - tileWidth)])];
    const yPositions = [...new Set([0, Math.round((base.height - tileHeight) / 2), Math.max(0, base.height - tileHeight)])];

    if ((decoded.length - pageValuesBefore) < 2) for (const y of yPositions) {
      for (const x of xPositions) {
        const tile = document.createElement("canvas");
        tile.width = Math.min(tileWidth, base.width - x);
        tile.height = Math.min(tileHeight, base.height - y);
        const ctx = tile.getContext("2d", { willReadFrequently: true });
        if (!ctx || tile.width < 20 || tile.height < 20) continue;
        ctx.drawImage(base, x, y, tile.width, tile.height, 0, 0, tile.width, tile.height);
        try {
          const tileValue = scanQrCanvasFast(tile);
          if (tileValue) { pageFound = true; addValue(tileValue); }
        } catch (error) {
          console.warn("QR分割スキャンをスキップしました。", { page: pageIndex + 1, x, y, error });
        }
      }
    }

    // 高速読取で1つも見つからなかったページだけ、重い補正処理を追加する。
    if ((decoded.length - pageValuesBefore) < 2) {
      for (const y of yPositions) {
        for (const x of xPositions) {
          const tile = document.createElement("canvas");
          tile.width = Math.min(tileWidth, base.width - x);
          tile.height = Math.min(tileHeight, base.height - y);
          const ctx = tile.getContext("2d", { willReadFrequently: true });
          if (!ctx || tile.width < 20 || tile.height < 20) continue;
          ctx.drawImage(base, x, y, tile.width, tile.height, 0, 0, tile.width, tile.height);
          try {
            const value = scanQrCanvasEnhanced(tile);
            if (value) addValue(value);
          } catch (error) {
            console.warn("QR補正読取をスキップしました。", { page: pageIndex + 1, x, y, error });
          }
        }
      }
    }
  }
  return decoded;
}

async function identifyStudentFromWholeAnswer(pages) {
  const qrValues = await scanQrAcrossPages(pages);
  try {
    const student = findStudentByQr(qrValues);
    const testSubject = findTestSubjectByQr(qrValues);
    if (!student) return { student: null, testId: testSubject?.test_id || null, subjectId: testSubject?.id || null, qrValues, reason: "生徒番号QRを確認できませんでした。" };
    if (!testSubject) return { student, testId: null, subjectId: null, qrValues, reason: "テスト識別QRを確認できませんでした。答案にテスト識別QRを印刷してください。" };
    return { student, testId: testSubject.test_id, subjectId: testSubject.id, qrValues, reason: "" };
  } catch (error) {
    return { student: null, testId: null, subjectId: null, qrValues, reason: error.message || String(error) };
  }
}

function findTestSubjectByQr(values) {
  const found = new Map();
  for (const raw of values || []) {
    const row = testQrMappings.find(item => item.qr_value === String(raw || "").trim());
    if (row) found.set(row.id, row);
  }
  if (found.size > 1) throw new Error("答案内に異なるテスト識別QRが複数あります。誤登録防止のため停止しました。");
  return found.size ? [...found.values()][0] : null;
}

function findStudentByQr(values) {
  const matched = new Map();
  for (const raw of values || []) {
    const value = String(raw || "").replace(/^STUDENT:/i, "").trim();
    if (!value) continue;
    if (testQrMappings.some(item => item.qr_value === value)) continue;
    const found = students.filter(s => s.active === true && String(s.student_no || "").trim() === value);
    if (!found.length) throw new Error(`登録されていない生徒番号のQRコード「${value}」を検出しました。登録を停止しました。`);
    if (found.length > 1) throw new Error(`生徒番号「${value}」が重複しています。生徒管理で重複を解消してください。`);
    if (found.length === 1) matched.set(found[0].id, found[0]);
  }
  if (matched.size > 1) throw new Error("答案内に異なる生徒番号のQRコードが複数あります。誤紐付け防止のため登録を停止しました。");
  return matched.size === 1 ? [...matched.values()][0] : null;
}

function testsForStudent(student) {
  if (!student) return [];
  const norm = value => String(value ?? "").trim().replace(/\s+/g, "").toLocaleLowerCase();
  return tests.filter(test => {
    const gradeMatch = !norm(test.grade) || !norm(student.grade) || norm(test.grade) === norm(student.grade);
    const classMatch = !norm(test.class_name) || !norm(student.class_name) || norm(test.class_name) === norm(student.class_name);
    return gradeMatch && classMatch;
  });
}

function renderStagedFiles() {
  if (!fileList) return;
  fileList.hidden = false;
  fileList.replaceChildren();
  stagedFiles.forEach((item, index) => {
    const card = document.createElement("section");
    card.style.cssText = "padding:14px;margin:10px 0;border:1px solid #d5dbe0;border-radius:6px;background:#fff";
    const heading = document.createElement("strong");
    heading.textContent = `${index + 1}. ${item.file.name}`;
    card.append(heading);

    // 生徒の手動選択は不可。QR自動認識できた場合のみ本人を確定する。
    if (!item.student) {
      const failed = document.createElement("p");
      failed.style.cssText = "margin:10px 0 0;padding:10px 12px;background:#fff4f2;border:1px solid #efc2bc;color:#9f1d16";
      failed.textContent = item.errorText || "QRコードを自動認識できませんでした。手動で生徒を指定せず、画像補正を含む自動再解析を行ってください。";
      card.append(failed);
    } else {
      const identified = document.createElement("p");
      identified.style.cssText = "margin:10px 0 0;padding:9px 11px;background:#edf8ef;border:1px solid #b7d9c0;color:#176b3a";
      identified.textContent = `QR確認済み：${item.student.student_no} / ${item.student.name}`;
      card.append(identified);
    }

    const testLabel = document.createElement("label");
    testLabel.textContent = "この生徒が受けるテスト";
    testLabel.style.cssText = "display:block;margin-top:10px;font-weight:600";
    const testSelect = document.createElement("select");
    testSelect.dataset.fileIndex = String(index);
    testSelect.dataset.kind = "test";
    testSelect.style.cssText = "display:block;width:100%;margin-top:5px;padding:9px";
    testSelect.add(new Option("対象テストを選択してください", ""));
    const candidates = selectedTestId ? tests.filter(test => test.id === selectedTestId) : testsForStudent(item.student);
    if (item.student) {
      testSelect.replaceChildren(new Option(candidates.length ? "対象テストを選択してください" : "該当するテストがありません", ""));
      candidates.forEach(test => {
        const option = new Option(formatTestName(test), test.id);
        option.selected = test.id === item.testId;
        testSelect.add(option);
      });
    }
    testLabel.append(testSelect);
    card.append(testLabel);

    const note = document.createElement("p");
    note.className = "small muted";
    note.style.marginTop = "8px";
    note.textContent = item.student
      ? `QR確認済み：${item.student.name}（${item.student.student_no}）。候補 ${candidates.length}件`
       : item.errorText || "QRを自動認識できませんでした。手動選択は使用できません。";
    card.append(note);
    fileList.append(card);
  });
  updateState();
}

function handleStagedSelectionChange(event) {
  const select = event.target.closest("select[data-file-index]");
  if (!select) return;
  const index = Number(select.dataset.fileIndex);
  const item = stagedFiles[index];
  if (!item) return;
  if (select.dataset.kind === "test") {
    item.testId = select.value || "";
    item.test = tests.find(t => t.id === item.testId) || null;
    updateState();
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
    console.warn("QR枠が未設定のため、答案全体からQRを自動検出します。");
    return await scanQrAcrossPages(pages);
  }
  if (typeof window.jsQR !== "function") throw new Error("QR読み取りライブラリ(jsQR)を読み込めませんでした。");

  const { data: templatePages, error: templateError } = await DB.from("test_pages")
    .select("page_no,width_px,height_px")
    .eq("test_id", selectedTestId);
  if (templateError) throw templateError;

  const decodedValues = [];
  const seenValues = new Set();

  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    const pageNo = index + 1;
    const pageDecodedStart = decodedValues.length;
    const image = await blobToImage(page.blob);
    const sourceWidth = image.naturalWidth;
    const sourceHeight = image.naturalHeight;
    if (!sourceWidth || !sourceHeight) continue;

    const template = (templatePages || []).find(row => Number(row.page_no) === pageNo);
    const templateWidth = Number(template?.width_px) || sourceWidth;
    const templateHeight = Number(template?.height_px) || sourceHeight;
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
      const candidates = [orientations[0], ...orientations.slice(1)];
      for (const candidate of candidates) {
        const scaledBox = {
          ...box,
          x: candidate.x * sourceWidth / candidate.pageWidth,
          y: candidate.y * sourceHeight / candidate.pageHeight,
          width: candidate.width * sourceWidth / candidate.pageWidth,
          height: candidate.height * sourceHeight / candidate.pageHeight
        };
        const value = await readQrFromRegion(page, scaledBox, image);
        const normalized = normalizeQr(value || "");
        if (normalized && !seenValues.has(normalized)) {
          seenValues.add(normalized);
          decodedValues.push(normalized);
        }
        // このページで登録済み生徒番号を認識できたら、残りの回転候補は省略する。
        const currentPageHasKnownStudent = decodedValues.slice(pageDecodedStart).some(value => students.some(student => student.active === true && String(student.student_no || "").trim() === value));
        if (currentPageHasKnownStudent) break;
      }
    }

    // 各ページの本人番号を確認し、異なる生徒のQRが混在していないか検査する。
  }
  // 指定範囲で読めない場合も、枠の微妙なズレやスキャン倍率差を考慮して
  // ページ全体を自動再走査する。手動で生徒を選ばせる運用には戻さない。
  if (!decodedValues.length) {
    console.warn("QR枠内で未検出。答案全体の自動再走査へ移行します。");
    return await scanQrAcrossPages(pages);
  }
  return decodedValues;
}

/* =========================================================
   QR REGION
========================================================= */

async function readQrFromRegion(page, box, cachedImage = null) {
  if (typeof window.jsQR !== "function") return null;
  const image = cachedImage || await blobToImage(page.blob);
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

  // QRのクワイエットゾーンが枠ぎりぎりでも欠けないよう、周囲を広めに含める。
  // 印刷・スキャン時の微妙な位置ずれも吸収する。
  const padding = Math.max(18, Math.round(Math.min(cropWidth, cropHeight) * 0.22));
  const cropX = Math.max(0, x - padding), cropY = Math.max(0, y - padding);
  const cropRight = Math.min(sourceWidth, right + padding);
  const cropBottom = Math.min(sourceHeight, bottom + padding);
  const actualWidth = cropRight - cropX, actualHeight = cropBottom - cropY;
  if (actualWidth <= 0 || actualHeight <= 0) return null;

  const scale = Math.min(5, Math.max(1, 1200 / Math.max(actualWidth, actualHeight)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(actualWidth * scale));
  canvas.height = Math.max(1, Math.round(actualHeight * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("QR読み取り用Canvasを作成できませんでした。");
  context.imageSmoothingEnabled = false;
  context.drawImage(image, cropX, cropY, actualWidth, actualHeight, 0, 0, canvas.width, canvas.height);
  const nativeValues = await detectNativeQrValues(canvas);
  if (nativeValues.length) return nativeValues[0];
  const fastValue = scanQrCanvasFast(canvas);
  if (fastValue) return normalizeQr(fastValue);
  return normalizeQr(scanQrCanvasEnhanced(canvas) || scanQrCanvasEnhanced(canvas, true) || "");
}

function scanQrCanvasFast(sourceCanvas) {
  if (!sourceCanvas) return null;
  const read = canvas => {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    try {
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return window.jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" })?.data || null;
    } catch (_) { return null; }
  };
  const direct = read(sourceCanvas);
  if (direct) return direct;
  const enlarged = document.createElement("canvas");
  const factor = Math.min(3, Math.max(1.5, 900 / Math.max(sourceCanvas.width, sourceCanvas.height)));
  enlarged.width = Math.round(sourceCanvas.width * factor);
  enlarged.height = Math.round(sourceCanvas.height * factor);
  const ctx = enlarged.getContext("2d", { willReadFrequently: true });
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sourceCanvas, 0, 0, enlarged.width, enlarged.height);
    const enlargedValue = read(enlarged);
    if (enlargedValue) return enlargedValue;
  }
  return null;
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
        const result = window.jsQR(copy, data.width, data.height, { inversionAttempts: "dontInvert" });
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
  const result = window.jsQR(pixels, imageData.width, imageData.height, {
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

  if (fileInput) fileInput.value = "";


  stagedFiles = [];
  if (fileList) { fileList.hidden = true; fileList.replaceChildren(); }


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
