
"use strict";

function setDownloadButtonLabel(value) { const label = document.getElementById("downloadPdfButtonLabel"); if (label) label.textContent = value; }


/* =========================================================
   生徒用 成績・採点済み答案

   公開条件
   ---------------------------------------------------------
   tests.results_published = true

   表示
   ---------------------------------------------------------
   ・テスト情報
   ・合計点
   ・満点
   ・得点率
   ・設問別点数
   ・採点済み答案

   生徒本人
   ---------------------------------------------------------
   requireStudent()
   ↓
   students.id
========================================================= */


(function () {

  let student = null;

  let test = null;

  let answer = null;
  let answerSheets = [];
  let answerSubjectRows = [];
  let activeSubjectId = null;
  let subjectSwitchToken = 0;
  let itemStatistics = [];
  let questionDetails = [];

  let pages = [];

  let scores = [];

  let marks = [];

  let boxes = [];

  let answerRegions = [];

  let standardStats = null;
  let reportStats = null;
  let multiSubjectReport = null;
  let reportDistributions = null;
  let reportHistory = [];


  const params =
    new URLSearchParams(
      window.location.search
    );


  const testId =
    params.get(
      "test"
    );


  const STUDENT_OFFLINE_DB = "test-score-student-offline-v1";
  const STUDENT_OFFLINE_DB_VERSION = 1;
  let studentOfflineDbPromise = null;
  let studentOfflineImageUrls = [];
  let studentOfflineMode = false;
  let studentOfflineSubjectSnapshots = new Map();

  function openStudentOfflineDb() {
    if (studentOfflineDbPromise) return studentOfflineDbPromise;
    studentOfflineDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(STUDENT_OFFLINE_DB, STUDENT_OFFLINE_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("snapshots")) db.createObjectStore("snapshots", { keyPath: "key" });
        if (!db.objectStoreNames.contains("assets")) db.createObjectStore("assets", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("オフライン保存領域を開けません。"));
    });
    return studentOfflineDbPromise;
  }

  async function studentOfflinePut(storeName, value) {
    const db = await openStudentOfflineDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error("オフラインデータを保存できません。"));
      tx.onabort = () => reject(tx.error || new Error("オフライン保存が中断されました。"));
    });
  }

  async function studentOfflineGet(storeName, key) {
    const db = await openStudentOfflineDb();
    return new Promise((resolve, reject) => {
      const request = db.transaction(storeName, "readonly").objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("オフラインデータを読み込めません。"));
    });
  }

  function studentOfflineSnapshotKey(userId) {
    return "result:" + String(userId) + ":" + String(testId);
  }

  async function registerStudentOfflineShell() {
    if (!("serviceWorker" in navigator)) {
      throw new Error("このブラウザーではオフライン保存を利用できません。");
    }
    try {
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const installing = registration.installing || registration.waiting;
      if (installing && installing.state !== "activated") {
        await new Promise(resolve => {
          const finish = () => {
            if (installing.state === "activated" || installing.state === "redundant") {
              installing.removeEventListener("statechange", finish);
              resolve();
            }
          };
          installing.addEventListener("statechange", finish);
          finish();
        });
      }
      await navigator.serviceWorker.ready;
    } catch (error) {
      console.warn("Student offline shell registration:", error);
      throw new Error("オフライン画面の保存に失敗しました。ブラウザーのサイトデータ利用設定を確認してください。");
    }
  }

  async function cacheStudentAnswerImages() {
    const imageAssets = [];
    let cropAssetCount = 0;
    for (const page of pages) {
      if (!page?.id || !page.signedUrl) throw new Error("答案画像の保存先URLがありません。");
      const response = await fetch(page.signedUrl, { cache: "no-store", credentials: "omit" });
      if (!response.ok) throw new Error("答案画像を端末に保存できませんでした（" + response.status + "）。");
      const blob = await response.blob();
      if (!blob.size) throw new Error("答案画像が空のため保存できません。");
      const key = "page:" + String(answer.id) + ":" + String(page.id);
      await studentOfflinePut("assets", { key, blob, savedAt: Date.now() });
      imageAssets.push({ key, pageId: page.id, pageNo: page.page_no });
      // クロップ画像も端末に保存する。表示時の切り出し座標は現在の答案枠設定から再現する。
      try {
        const bitmap = await createImageBitmap(blob);
        const rects = boxes.filter(box => Number(box.page_no) === Number(page.page_no) &&
          ["answer","minor","subtotal","total"].includes(String(box.box_role || "").toLowerCase()));
        for (const box of rects) {
          const rect = mapStudentCropRect(box, page);
          const sx = Math.max(0, Math.floor(rect.x));
          const sy = Math.max(0, Math.floor(rect.y));
          const sw = Math.min(bitmap.width - sx, Math.ceil(rect.width));
          const sh = Math.min(bitmap.height - sy, Math.ceil(rect.height));
          if (sw <= 0 || sh <= 0) continue;
          const canvas = document.createElement("canvas");
          canvas.width = sw; canvas.height = sh;
          const context = canvas.getContext("2d");
          if (!context) continue;
          context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
          const cropBlob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
          if (cropBlob?.size) {
            await studentOfflinePut("assets", {
              key: "crop:" + String(answer.id) + ":" + String(box.id),
              blob: cropBlob,
              savedAt: Date.now()
            });
            cropAssetCount++;
          }
        }
        bitmap.close?.();
      } catch (cropError) {
        throw new Error("答案クロップ画像を端末に保存できませんでした: " + (cropError?.message || cropError));
      }
    }
    const expectedCrops = boxes.filter(box => ["answer","minor","subtotal","total"].includes(String(box.box_role || "").toLowerCase())).length;
    if (cropAssetCount < expectedCrops) throw new Error("クロップ画像の保存が不足しています（" + cropAssetCount + "/" + expectedCrops + "）。");
    return { imageAssets, cropAssetCount };
  }

  async function saveStudentOfflineSnapshot(auth) {
    if (!student || !test || !testId) return false;
    const originalSubjectId = answerSheets.some(sheet =>
      String(sheet.subject_id || "__default__") === String(activeSubjectId || "")
    ) ? String(activeSubjectId) : String(answerSheets[0]?.subject_id || "__default__");
    const subjectSnapshots = [];
    let imageCache = { imageAssets: [], cropAssetCount: 0 };
    if (answerSheets.length) {
      for (const sheet of answerSheets) {
        const subjectId = String(sheet.subject_id || "__default__");
        if (String(activeSubjectId || "") !== subjectId) await selectAnswerSubject(subjectId);
        if (!answer || String(answer.id) !== String(sheet.id)) throw new Error("教科別答案を読み込めなかったため、オフライン保存を中止しました。");
        const cached = await cacheStudentAnswerImages();
        if (!cached.imageAssets.length || cached.imageAssets.length !== pages.length) {
          throw new Error("教科別答案画像をすべて端末に保存できませんでした。");
        }
        const subjectSnapshot = {
          subjectId,
          answer,
          pages: pages.map(({ signedUrl, ...page }) => page),
          imageAssets: cached.imageAssets,
          cropAssetCount: cached.cropAssetCount,
          scores: [...scores], marks: [...marks], boxes: [...boxes],
          answerRegions: [...answerRegions],
          itemStatistics: [...itemStatistics],
          questionDetails: [...questionDetails]
        };
        subjectSnapshots.push(subjectSnapshot);
        if (subjectId === String(originalSubjectId || "")) imageCache = cached;
      }
      if (originalSubjectId && String(activeSubjectId || "") !== String(originalSubjectId)) {
        await selectAnswerSubject(String(originalSubjectId));
      }
      if (!imageCache.imageAssets.length && subjectSnapshots.length) {
        imageCache = subjectSnapshots[0];
      }
    } else if (answer) {
      imageCache = await cacheStudentAnswerImages();
    }
    const imageAssets = imageCache.imageAssets;
    if (answer && (!imageAssets.length || (pages.length && imageAssets.length !== pages.length))) {
      throw new Error("答案画像をすべて端末に保存できなかったため、オフライン準備を完了できません。");
    }
    let logoBlob = null;
    try {
      const { data, error } = await supabaseClient.storage.from("test-files").download("qr-branding/qr-logo");
      if (!error && data?.size) {
        logoBlob = data;
        await studentOfflinePut("assets", {
          key: "logo:" + String(testId),
          blob: data,
          savedAt: Date.now()
        });
      }
    } catch (logoError) {
      throw new Error("成績表PDFに必要な塾ロゴを端末に保存できませんでした: " + (logoError?.message || logoError));
    }
    if (!logoBlob) throw new Error("成績表PDFに必要な塾ロゴが保存されていません。");
    const snapshot = {
      key: studentOfflineSnapshotKey(auth?.user?.id || auth?.userId || student.id),
      userId: auth?.user?.id || auth?.userId || null,
      student,
      test,
      answer,
      answerSheets,
      answerSubjectRows,
      activeSubjectId,
      pages: pages.map(({ signedUrl, ...page }) => page),
      imageAssets,
      cropAssetCount: imageCache.cropAssetCount,
      subjectSnapshots,
      scores, marks, boxes, answerRegions,
      itemStatistics, questionDetails,
      multiSubjectReport, standardStats,
      reportDistributions, reportHistory,
      savedAt: Date.now(),
      offlineReady: true
    };
    await studentOfflinePut("snapshots", snapshot);
    const status = document.getElementById("studentOfflineStatus");
    if (status) status.textContent = "オフライン準備完了：成績表PDF用データ・答案原本・クロップ画像をこの端末に保存しました。";
    return true;
  }

  async function applyStudentOfflineSubjectSnapshot(subjectId) {
    const snapshot = studentOfflineSubjectSnapshots.get(String(subjectId));
    if (!snapshot) return false;
    studentOfflineImageUrls.forEach(url => { try { URL.revokeObjectURL(url); } catch (_) {} });
    studentOfflineImageUrls = [];
    activeSubjectId = snapshot.subjectId;
    answer = snapshot.answer;
    scores = snapshot.scores || [];
    marks = snapshot.marks || [];
    boxes = snapshot.boxes || [];
    answerRegions = snapshot.answerRegions || [];
    itemStatistics = snapshot.itemStatistics || [];
    questionDetails = snapshot.questionDetails || [];
    pages = [];
    for (const page of snapshot.pages || []) {
      const asset = await studentOfflineGet("assets", "page:" + String(answer.id) + ":" + String(page.id));
      if (!asset?.blob) return false;
      const url = URL.createObjectURL(asset.blob);
      studentOfflineImageUrls.push(url);
      pages.push({ ...page, signedUrl: url });
    }
    if (answer && !pages.length) return false;
    renderAnswerSubjectTabs();
    if (answer && pages.length) {
      renderQuestionResults();
      await renderMarkedPages();
    } else {
      showNoResult();
    }
    return true;
  }

  async function restoreStudentOfflineSnapshot(session) {
    const userId = session?.user?.id;
    if (!userId) return false;
    const snapshot = await studentOfflineGet("snapshots", studentOfflineSnapshotKey(userId));
    if (!snapshot?.offlineReady || String(snapshot.userId) !== String(userId)) return false;
    const savedSubjects = Array.isArray(snapshot.subjectSnapshots) ? snapshot.subjectSnapshots : [];
    for (const subjectSnapshot of savedSubjects) {
      const answerId = subjectSnapshot.answer?.id;
      for (const page of subjectSnapshot.pages || []) {
        const pageAsset = await studentOfflineGet("assets", "page:" + String(answerId) + ":" + String(page.id));
        if (!pageAsset?.blob) return false;
      }
      const expectedCrops = (subjectSnapshot.boxes || []).filter(box => ["answer","minor","subtotal","total"].includes(String(box.box_role || "").toLowerCase()));
      for (const box of expectedCrops) {
        const crop = await studentOfflineGet("assets", "crop:" + String(answerId) + ":" + String(box.id));
        if (!crop?.blob) return false;
      }
    }
    if (!savedSubjects.length && snapshot.answer) {
      const expectedCrops = (snapshot.boxes || []).filter(box => ["answer","minor","subtotal","total"].includes(String(box.box_role || "").toLowerCase()));
      for (const box of expectedCrops) {
        const crop = await studentOfflineGet("assets", "crop:" + String(snapshot.answer.id) + ":" + String(box.id));
        if (!crop?.blob) return false;
      }
    }
    studentOfflineMode = true;
    studentOfflineSubjectSnapshots = new Map(savedSubjects.map(item => [String(item.subjectId), item]));
    student = snapshot.student;
    test = snapshot.test;
    answer = snapshot.answer;
    answerSheets = snapshot.answerSheets || [];
    answerSubjectRows = snapshot.answerSubjectRows || [];
    activeSubjectId = snapshot.activeSubjectId || null;
    scores = snapshot.scores || [];
    marks = snapshot.marks || [];
    boxes = snapshot.boxes || [];
    answerRegions = snapshot.answerRegions || [];
    itemStatistics = snapshot.itemStatistics || [];
    questionDetails = snapshot.questionDetails || [];
    multiSubjectReport = snapshot.multiSubjectReport || null;
    standardStats = snapshot.standardStats || null;
    reportDistributions = snapshot.reportDistributions || null;
    reportHistory = snapshot.reportHistory || [];
    pages = [];
    if (studentOfflineSubjectSnapshots.size) {
      const wantedSubject = String(snapshot.activeSubjectId || studentOfflineSubjectSnapshots.keys().next().value);
      if (!await applyStudentOfflineSubjectSnapshot(wantedSubject)) return false;
    } else if (answer) {
      for (const page of snapshot.pages || []) {
        const asset = await studentOfflineGet("assets", "page:" + String(answer.id) + ":" + String(page.id));
        if (!asset?.blob) return false;
        const url = URL.createObjectURL(asset.blob);
        studentOfflineImageUrls.push(url);
        pages.push({ ...page, signedUrl: url });
      }
      if (!pages.length) return false;
    }
    document.getElementById("studentName").textContent = student.name || "生徒";
    setText("testName", test.name || "テスト名未設定");
    setText("testMeta", [
      test.subject ? "教科：" + test.subject : "",
      test.grade ? "学年：" + test.grade : "",
      test.class_name ? "クラス：" + test.class_name : "",
      test.test_date ? "実施日：" + formatDate(test.test_date) : ""
    ].filter(Boolean).join(" ／ "));
    renderSummary();
    if (!studentOfflineSubjectSnapshots.size) {
      renderAnswerSubjectTabs();
      if (answer && pages.length) {
        renderQuestionResults();
        await renderMarkedPages();
      } else {
        showNoResult();
      }
    }
    const reportDownloadButton = document.getElementById("downloadPdfButton");
    const allowed = test.student_report_download_enabled === true && !!multiSubjectReport && !!reportDistributions;
    if (reportDownloadButton) {
      reportDownloadButton.disabled = !allowed;
      reportDownloadButton.setAttribute("aria-disabled", String(!allowed));
      reportDownloadButton.classList.toggle("download-disabled", !allowed);
      reportDownloadButton.title = allowed ? "保存済みデータから成績表PDFを作成" : "オフライン用の成績表データが不足しています";
    }
    const status = document.getElementById("studentOfflineStatus");
    if (status) status.textContent = "オフライン表示中：保存済みの成績・答案原本・クロップ画像を使用しています。";
    return true;
  }

  async function loadJsPdfLibrary() {
    if (window.jspdf?.jsPDF) return window.jspdf.jsPDF;
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/vendor/jspdf-4.2.1.js";
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error("端末内のPDF作成ライブラリーを読み込めませんでした。"));
      document.head.appendChild(script);
    });
    if (window.jspdf?.jsPDF) return window.jspdf.jsPDF;
    throw new Error("PDF作成ライブラリーの初期化に失敗しました。");
  }

  async function loadQrStickerLogoDataUrl() {
    try {
      if (studentOfflineMode || navigator.onLine === false) {
        const cachedLogo = await studentOfflineGet("assets", "logo:" + String(testId));
        if (!cachedLogo?.blob) throw new Error("端末に保存されたロゴがありません。");
        const bitmap = await createImageBitmap(cachedLogo.blob);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width; canvas.height = bitmap.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("ロゴ画像を変換できませんでした。");
        context.drawImage(bitmap, 0, 0); bitmap.close?.();
        return canvas.toDataURL("image/png");
      }
      const { data, error } = await supabaseClient.storage.from("test-files").download("qr-branding/qr-logo");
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

  async function loadHtml2CanvasLibrary() {
    if (typeof window.html2canvas === "function") return window.html2canvas;
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/vendor/html2canvas-1.4.1.js";
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error("PDF画像化ライブラリーを読み込めませんでした。"));
      document.head.appendChild(script);
    });
    if (typeof window.html2canvas !== "function") throw new Error("PDF画像化ライブラリーを初期化できませんでした。");
    return window.html2canvas;
  }

  async function downloadStudentReportRasterPdf(jsPDF) {
    const html2canvas = await loadHtml2CanvasLibrary();
    const logoDataUrl = await loadQrStickerLogoDataUrl();
    const wrapper = document.createElement("div");
    wrapper.style.cssText = "position:fixed;left:-12000px;top:0;width:1100px;padding:34px;background:#fff;box-sizing:border-box;z-index:-1;";
    const header = document.createElement("div");
    header.style.cssText = "height:78px;display:flex;justify-content:flex-end;align-items:flex-start;background:#fff;";
    const logo = document.createElement("img");
    logo.src = logoDataUrl;
    logo.alt = "塾ロゴ";
    logo.style.cssText = "max-width:190px;max-height:68px;object-fit:contain;";
    header.appendChild(logo);
    const report = buildStudentReportElement();
    report.style.cssText += ";width:100%;max-width:none;margin:0;background:#fff;";
    wrapper.append(header, report);
    document.body.appendChild(wrapper);
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      const canvas = await html2canvas(wrapper, {
        scale: 2,
        backgroundColor: "#ffffff",
        useCORS: false,
        logging: false,
        width: wrapper.scrollWidth,
        height: wrapper.scrollHeight,
        windowWidth: Math.max(window.innerWidth, wrapper.scrollWidth)
      });
      if (!canvas.width || !canvas.height) throw new Error("成績表画像を作成できませんでした。");
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
      const pageWidth = 200;
      const pageHeight = 285;
      const mmPerPixel = pageWidth / canvas.width;
      const sliceHeight = Math.max(1, Math.floor(pageHeight / mmPerPixel));
      let pageIndex = 0;
      for (let top = 0; top < canvas.height; top += sliceHeight) {
        const height = Math.min(sliceHeight, canvas.height - top);
        const slice = document.createElement("canvas");
        slice.width = canvas.width;
        slice.height = height;
        const context = slice.getContext("2d");
        if (!context) throw new Error("成績表PDFのページを作成できませんでした。");
        context.drawImage(canvas, 0, top, canvas.width, height, 0, 0, canvas.width, height);
        if (pageIndex > 0) doc.addPage();
        doc.addImage(slice.toDataURL("image/png"), "PNG", 5, 6, pageWidth, height * mmPerPixel, undefined, "FAST");
        pageIndex++;
      }
      const safe = value => String(value || "成績表").replace(/[\\/:*?"<>|]/g, "_");
      doc.save(safe(test.name) + "_" + safe(student.name || "生徒") + "_成績表.pdf");
    } finally {
      wrapper.remove();
    }
  }

  async function downloadStudentReportPdf() {
    const button = document.getElementById("downloadPdfButton");
    if (!test || !student || test.student_report_download_enabled !== true) return;
    if (button) { button.disabled = true; setDownloadButtonLabel("PDFを作成しています..."); }
    try {
      if (!multiSubjectReport) await loadMultiSubjectReport();
      if (navigator.onLine !== false) {
        try { await loadReportSupplementalData(); }
        catch (reportLoadError) {
          if (!reportDistributions) throw reportLoadError;
          console.warn("Using cached student report supplements:", reportLoadError);
        }
      } else if (!reportDistributions) {
        throw new Error("オフライン用の成績表データが保存されていません。オンラインで一度成績表を開いてください。");
      }
      if (!multiSubjectReport || !multiSubjectReport.overall) throw new Error("成績データを取得できませんでした。");
      await loadJsPdfLibrary();
      if (studentOfflineMode || navigator.onLine === false) {
        await downloadStudentReportRasterPdf(window.jspdf.jsPDF);
        return;
      }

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
        console.warn("Noto Sans JP download failed; creating a browser-rendered PDF:", fontErrors);
        await downloadStudentReportRasterPdf(window.jspdf.jsPDF);
        return;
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
      doc.setProperties({ title: (test.name || "成績表") + " 成績表", subject: "成績表", creator: "テスト成績システム" });

      const pageW = 210, pageH = 297, left = 5, right = 5, usable = pageW - left - right;
      let y = 18;
      const ink = [30, 41, 59], blue = [86, 184, 214], grid = [65, 75, 85];
      const overall = multiSubjectReport.overall || {};
      const subjectList = Array.isArray(multiSubjectReport.subjects) ? multiSubjectReport.subjects : [];
      const total = Number(overall.score || 0);
      const max = Number(overall.max_score || test.max_score || 0);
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
        ["教場", ""], ["学年", student.grade || test.grade || ""],
        ["クラス", student.class_name || test.class_name || ""],
        ["氏名", student.name || ""], ["性別", ""], ["在学校", student.school_name || ""]
      ];
      const idW = usable / identity.length, idY = y;
      identity.forEach((item, i) => {
        cell(left + i * idW, idY, idW, 6, item[0], true, 6.6);
        cell(left + i * idW, idY + 6, idW, 10, item[1], false, 7.1);
      });
      y += 20;
      text("テスト名　" + (test.name || ""), left + 3, y + 2, 9);
      y += 7;
      text("実施日　" + dateText(test.test_date), left + 3, y + 2, 7.5);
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
      const subjectDistributions = Array.isArray(reportDistributions?.subjects) ? reportDistributions.subjects : [];
      const panels = subjectDistributions.map(item=>({title:item.subject_name,max:Number(item.max_score||0),own:item.own_score==null?null:Number(item.own_score),buckets:Array.isArray(item.distribution)?item.distribution:[]}));
      const overallDist = reportDistributions?.overall;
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
      const historyRows=(Array.isArray(reportHistory)?reportHistory:[]).slice(0,4).map(row=>{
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

      const safe = value => String(value || "成績表").replace(/[\\/:*?"<>|]/g, "_");
      doc.save(safe(test.name) + "_" + safe(student.name || "生徒") + "_成績表.pdf");
    } catch (error) {
      console.error("student report PDF:", error);
      showError(error && error.message ? error.message : "成績表PDFを作成できませんでした。");
    } finally {
      if (button) {
        const allowed = test?.student_report_download_enabled === true;
        button.disabled = !allowed;
        button.setAttribute("aria-disabled", String(!allowed));
        button.classList.toggle("download-disabled", !allowed);
        setDownloadButtonLabel("成績表PDF");
      }
    }
  }

  async function loadReportSupplementalData() {
    const [distributionResult, historyResult] = await Promise.all([
      supabaseClient.rpc("get_student_test_report_distributions", { p_test_id: testId }),
      supabaseClient.rpc("get_student_test_report_history", { p_test_id: testId })
    ]);
    if (distributionResult.error) throw distributionResult.error;
    if (historyResult.error) throw historyResult.error;
    reportDistributions = distributionResult.data || null;
    reportHistory = Array.isArray(historyResult.data) ? historyResult.data : [];
  }

  function buildStudentReportElement() {
    const report = document.createElement("article");
    report.className = "formal-student-report";
    report.style.cssText = "display:block;box-sizing:border-box;width:100%;max-width:none;margin:0;padding:0;background:#fff;color:#111;font-family:'Noto Sans JP','Yu Gothic',Meiryo,sans-serif;font-size:12px;line-height:1.25;";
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
    const overall = multiSubjectReport?.overall || {};
    const subjectList = Array.isArray(multiSubjectReport?.subjects) ? multiSubjectReport.subjects : [];
    const total = Number(overall.score || 0);
    const max = Number(overall.max_score || test.max_score || 0);
    const subjects = subjectList.map(row => {
      const rank = row.student_rank == null ? "" : fmt(row.student_rank) + " / " + fmt(row.examinee_count);
      return "<tr><td>" + safe(row.subject_name) + "</td><td>(" + fmt(row.max_score) + ")</td><td>" + fmt(row.score) + "</td><td>" + fmt(row.average_score) + "</td><td>" + fmt(row.standard_score) + "</td><td>" + rank + "</td></tr>";
    }).join("");
    const overallRank = overall.student_rank == null ? "" : fmt(overall.student_rank) + " / " + fmt(overall.examinee_count);
    const subjectDistributions = Array.isArray(reportDistributions?.subjects) ? reportDistributions.subjects : [];
    const panels = subjectDistributions.map(item => ({
      title: item.subject_name,
      max: Number(item.max_score || 0),
      own: item.own_score == null ? null : Number(item.own_score),
      buckets: Array.isArray(item.distribution) ? item.distribution : []
    }));
    const overallDist = reportDistributions?.overall;
    if (overallDist) panels.push({
      title: "総合",
      max: Number(overallDist.max_score || max),
      own: overallDist.own_score == null ? null : Number(overallDist.own_score),
      buckets: Array.isArray(overallDist.distribution) ? overallDist.distribution : []
    });
    const distributionHtml = panels.map(panel => {
      const buckets = panel.buckets.slice().sort((a,b) => Number(b.bucket_no)-Number(a.bucket_no));
      const peak = Math.max(1, ...buckets.map(row => Number(row.count || 0)));
      const rows = buckets.map(row => {
        const n = Number(row.bucket_no);
        const lo = Math.floor(n * panel.max / 10);
        const hi = Math.ceil((n + 1) * panel.max / 10);
        const count = Number(row.count || 0);
        const ownBucket = panel.max > 0 && panel.own != null ? Math.min(9, Math.max(0, Math.floor(panel.own / panel.max * 10))) : -1;
        const isOwn = ownBucket === n;
        const star = isOwn ? "<span class='report-star'>★</span>" : "";
        const barWidth = count > 0 ? Math.max(2, count / peak * 100) : 0;
        return "<tr><td class='range'>" + lo + " ～ " + hi + "</td><td class='count'>" + count + star + "</td><td class='bar-cell'><div class='report-bar-track'><i class='report-bar' style='width:" + barWidth + "%'></i></div></td></tr>";
      }).join("");
      return "<section class='report-distribution'><div class='report-distribution-title'>【" + safe(panel.title) + "】</div><table class='report-dist-table'><thead><tr><th class='range'>得点</th><th class='count'>人数</th><th class='bar-cell'>0　20　40　60 (%)</th></tr></thead><tbody>" + rows + "</tbody></table></section>";
    }).join("");
    const subjectOrder = ["国語","数学","社会","理科","英語"];
    const seenSubjects = new Set(subjectOrder);
    subjectList.forEach(row => { if (row.subject_name && !seenSubjects.has(row.subject_name)) { subjectOrder.push(row.subject_name); seenSubjects.add(row.subject_name); } });
    reportHistory = Array.isArray(reportHistory) ? reportHistory : [];
    const historyRows = reportHistory.slice(0,4).map(row => {
      const data = row.subjects || {};
      const cells = subjectOrder.map(name => {
        const item = data[name];
        return "<td>" + (item?.standard_score == null ? "" : fmt(item.standard_score)) + "</td>";
      }).join("");
      const rank = row.overall?.student_rank == null ? "" : fmt(row.overall.student_rank) + " / " + fmt(row.overall.examinee_count);
      return "<tr><td>" + date(row.test_date) + "</td><td class='history-name'>" + safe(row.name) + "<br>" + safe(row.class_name || "") + "</td>" + cells + "<td>" + (row.overall?.standard_score == null ? "" : fmt(row.overall.standard_score)) + "</td><td>" + rank + "</td></tr>";
    });
    while (historyRows.length < 4) historyRows.push("<tr class='report-history-empty'>" + new Array(subjectOrder.length + 4).fill("<td>&nbsp;</td>").join("") + "</tr>");
    const issued = new Date().toLocaleDateString("ja-JP",{year:"numeric",month:"long",day:"numeric",weekday:"long"});
    const identity = [
      ["教場",student.school_location || student.branch_name || ""],["学年",student.grade || test.grade || ""],["クラス",student.class_name || test.class_name || ""],
      ["氏名",student.name || ""],["性別",student.gender || ""],["在学校",student.school_name || ""]
    ];
    const identityHtml = identity.map(item => "<th>" + safe(item[0]) + "</th>").join("");
    const identityValues = identity.map(item => "<td>" + safe(item[1]) + "</td>").join("");
    report.innerHTML = "<div class='report-issued'>" + safe(issued) + "</div>" +
      "<table class='report-identity'><thead><tr>" + identityHtml + "</tr></thead><tbody><tr>" + identityValues + "</tr></tbody></table>" +
      "<div class='report-test-name'>テスト名　" + safe(test.name) + "</div>" +
      "<div class='report-test-date'>実施日　" + date(test.test_date) + "</div>" +
      "<div class='report-section-title'>●今回の成績</div>" +
      "<table class='report-main-table'><thead><tr><th style='width:19%'>科目</th><th style='width:12%'>配点</th><th style='width:12%'>得点</th><th style='width:19%'>受験者平均点</th><th style='width:13%'>偏差値</th><th style='width:25%'>順位 / 受験者数</th></tr></thead><tbody>" +
      subjects + "<tr class='total-row'><td>総合計</td><td>(" + fmt(max) + ")</td><td>" + fmt(total) + "</td><td>" + fmt(overall.average_score) + "</td><td>" + fmt(overall.standard_score) + "</td><td>" + overallRank + "</td></tr></tbody></table>" +
      "<div class='report-section-title'>●度数分布表　（あなたの得点の位置を★で表示しています）</div>" +
      "<div class='report-distribution-grid'>" + distributionHtml + "</div>" +
      "<div class='report-history-title'>◆過去の成績推移（偏差値）◆</div>" +
      "<table class='report-history-table'><thead><tr><th style='width:13%'>実施日</th><th style='width:25%'>テスト名称</th>" +
      subjectOrder.map(name => "<th>" + safe(name) + "</th>").join("") +
      "<th>総合偏差値</th><th style='width:13%'>位 / 人中</th></tr></thead><tbody>" + historyRows.join("") + "</tbody></table>";
    const reportStyle = document.createElement("style");
    reportStyle.textContent = `
      .formal-student-report *{box-sizing:border-box}
      .formal-student-report .report-issued{text-align:right;height:18px;font-size:10px;color:#111;padding-right:2px}
      .formal-student-report table{border-collapse:collapse;table-layout:fixed;width:100%;margin:0}
      .formal-student-report th,.formal-student-report td{border:1px solid #333;padding:3px 3px;text-align:center;vertical-align:middle;overflow-wrap:anywhere}
      .formal-student-report th{background:#50b8d5;color:#fff;font-weight:700}
      .formal-student-report .report-identity{font-size:10px;margin-bottom:8px}
      .formal-student-report .report-identity th{height:21px}
      .formal-student-report .report-identity td{height:29px;font-weight:600}
      .formal-student-report .report-test-name{font-size:15px;font-weight:750;margin:5px 0 3px;padding-left:22px}
      .formal-student-report .report-test-date{font-size:11px;margin:0 0 8px;padding-left:22px;text-decoration:underline;text-underline-offset:3px}
      .formal-student-report .report-section-title,.formal-student-report .report-history-title{font-size:12px;font-weight:750;margin:8px 0 4px;color:#111}
      .formal-student-report .report-main-table{font-size:10px;margin:0 0 8px}
      .formal-student-report .report-main-table td:first-child{text-align:center;font-weight:700}
      .formal-student-report .report-main-table .total-row{font-weight:750;background:#f5f5f5}
      .formal-student-report .report-distribution-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:12px;row-gap:7px;align-items:start;width:100%}
      .formal-student-report .report-distribution{min-width:0;break-inside:avoid}
      .formal-student-report .report-distribution-title{font-size:10px;font-weight:750;margin:2px 0}
      .formal-student-report .report-dist-table{font-size:8px;margin:0 0 2px}
      .formal-student-report .report-dist-table th,.formal-student-report .report-dist-table td{padding:2px 2px;height:15px}
      .formal-student-report .report-dist-table .range{width:32%;text-align:center}
      .formal-student-report .report-dist-table .count{width:17%}
      .formal-student-report .report-dist-table .bar-cell{width:51%;background-image:repeating-linear-gradient(to right,transparent 0,transparent calc(20% - 1px),#777 calc(20% - 1px),#777 20%);border-left:1px solid #333}
      .formal-student-report .report-bar-track{height:9px;width:100%;background:transparent;overflow:hidden}
      .formal-student-report .report-bar{display:block;height:7px;margin-top:1px;background:#123fbd;border-radius:0}
      .formal-student-report .report-star{font-weight:900;color:#d00000;font-size:10px;margin-left:2px}
      .formal-student-report .report-history-title{text-align:center;margin-top:9px;margin-bottom:4px}
      .formal-student-report .report-history-table{font-size:8px;margin-top:0}
      .formal-student-report .report-history-table th,.formal-student-report .report-history-table td{padding:3px 2px;height:22px}
      .formal-student-report .report-history-table .history-name{text-align:left}
      .formal-student-report .report-history-empty td{height:20px}
    `;
    report.prepend(reportStyle);
    return report;
  }

  async function initialize() {

    try {

      // 生徒画面ではオフライン準備・端末保存を実行しない。オフライン採点は教師画面側で行う。
      const auth = await requireStudent();
      if (!auth) return;
      student = auth.student;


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

      document.getElementById("downloadPdfButton")?.addEventListener("click", downloadStudentReportPdf);


      if (!testId) {

        location.replace(
          "/student/tests"
        );

        return;

      }


      const published =
        await loadTest();


      if (!published) {

        return;

      }


      await Promise.all([loadMultiSubjectReport(), loadAnswer(), loadStandardScores()]);
      renderSummary();
      await loadReportSupplementalData();


    } catch (error) {

      console.error("student result:", error);
      showError(error.message || "成績を表示できませんでした。");

    }

  }


  /* =======================================================
     TEST
  ======================================================= */

  async function loadTest() {
    // 生徒向け公開テストRPCを正とし、testsテーブルの直接参照がRLSで拒否されても
    // 本人に公開されているテスト名・教科・学年を表示できるようにする。
    const { data: visibleTests, error: visibleError } =
      await supabaseClient.rpc("get_student_visible_tests");
    if (visibleError) throw visibleError;

    const visible = (visibleTests || []).find(row => String(row.id) === String(testId));
    if (!visible || visible.results_published !== true) {
      setText("testName", "成績を表示できません");
      setText("testMeta", "");
      showError("このテストは現在の生徒アカウントに公開されていません。ログイン中の生徒情報と答案の登録先を確認してください。");
      return false;
    }

    test = {
      ...visible,
      student_report_download_enabled: false
    };
    const answerSubjectTab = document.getElementById("answerSubjectTab");
    if (answerSubjectTab) answerSubjectTab.textContent = test.subject || "答案";

    // ダウンロード許可は、生徒本人向けの専用RPCで取得する。testsテーブルのRLSに依存しない。
    const { data: downloadPermission, error: permissionError } = await supabaseClient
      .rpc("get_student_report_download_permission", { p_test_id: testId });
    if (permissionError) {
      console.warn("成績表ダウンロード許可を確認できません。安全のため無効にします。", permissionError);
      test.student_report_download_enabled = false;
    } else {
      test.student_report_download_enabled = downloadPermission === true;
    }

    const reportDownloadButton = document.getElementById("downloadPdfButton");
    if (reportDownloadButton) {
      const allowed = test.student_report_download_enabled === true;
      reportDownloadButton.disabled = !allowed;
      reportDownloadButton.setAttribute("aria-disabled", String(!allowed));
      reportDownloadButton.title = allowed ? "成績表PDFを直接ダウンロード" : "このテストでは成績表のダウンロードが許可されていません";
      reportDownloadButton.classList.toggle("download-disabled", !allowed);
    }

    setText("testName", test.name || "テスト名未設定");
    setText("testMeta", [
      test.subject ? "教科：" + test.subject : "",
      test.grade ? "学年：" + test.grade : "",
      test.class_name ? "クラス：" + test.class_name : "",
      test.test_date ? "実施日：" + formatDate(test.test_date) : ""
    ].filter(Boolean).join(" ／ "));
    return true;
  }

  // 生徒成績画面内で使う安全なテキスト設定関数。
  function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = String(value ?? "");
  }

  // 生徒成績画面の日付表示。YYYY-MM-DD形式は日付のずれを避けて整形する。
  function formatDate(value) {
    if (value == null || value === "") return "";
    const raw = String(value).trim();
    const dateOnly = raw.match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})$/);
    if (dateOnly) return dateOnly[1] + "年" + Number(dateOnly[2]) + "月" + Number(dateOnly[3]) + "日";
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return raw;
    return new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "numeric", day: "numeric" }).format(date);
  }

  // HTML文字列へ安全に埋め込むためのエスケープ関数。
  // 生徒名・教科名・設問名などにHTML記号が含まれていてもタグとして解釈させない。
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // 成績画面内で使用する数値表示関数。
  function formatNumber(value) {
    if (value === null || value === undefined || value === "") return "—";
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    return new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 2 }).format(number);
  }

  // URLまたはBlob URLから画像を読み込み、Canvas描画に使える状態で返す。
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("画像を読み込めませんでした: " + String(src || "")));
      image.src = src;
    });
  }

  function showError(message) {
    const main = document.querySelector(".student-main");
    if (!main) {
      console.error(message);
      return;
    }
    let notice = document.getElementById("studentResultError");
    if (!notice) {
      notice = document.createElement("div");
      notice.id = "studentResultError";
      notice.setAttribute("role", "alert");
      notice.style.cssText = "margin:0 0 14px;padding:12px 15px;border:1px solid #e5a5a5;border-radius:8px;background:#fff4f2;color:#9b2525;font-size:13px;line-height:1.7;white-space:pre-wrap";
      const header = main.querySelector(".page-header");
      if (header?.nextSibling) main.insertBefore(notice, header.nextSibling);
      else main.prepend(notice);
    }
    notice.textContent = String(message || "処理に失敗しました。");
  }

  function showNoResult() {
    const card = document.getElementById("markedAnswerCard");
    const container = document.getElementById("markedPages");
    if (card) card.classList.remove("hidden-before-publish");
    if (container) {
      container.innerHTML = '<div class="empty-state">このテストの採点済み答案はまだ登録されていません。</div>';
    }
  }

  /* =======================================================
     ANSWER
  ======================================================= */

  async function loadAnswer() {
    const { data, error } = await supabaseClient
      .from("answer_sheets")
      .select("id,test_id,student_id,subject_id,status,created_at")
      .eq("test_id", testId)
      .eq("student_id", student.id)
      .eq("status", "published")
      .order("created_at", { ascending: false });
    if (error) throw error;
    const sheets = Array.isArray(data) ? data : [];

    const { data: subjectRows, error: subjectError } = await supabaseClient
      .from("test_subjects")
      .select("id,subject_name,sort_order")
      .eq("test_id", testId)
      .order("sort_order", { ascending: true });
    if (subjectError) throw subjectError;
    answerSubjectRows = Array.isArray(subjectRows) ? subjectRows : [];

    // 同一教科に答案が複数ある場合は、最新の公開答案を1件だけ使用する。
    const latestBySubject = new Map();
    sheets.forEach(sheet => {
      const key = sheet.subject_id || "__default__";
      if (!latestBySubject.has(key)) latestBySubject.set(key, sheet);
    });
    answerSheets = Array.from(latestBySubject.values());

    renderAnswerSubjectTabs();
    const firstSubject = answerSubjectRows[0]?.id || answerSheets[0]?.subject_id || "__default__";
    if (!answerSubjectRows.length && !answerSheets.length) {
      showNoResult();
      return;
    }
    await selectAnswerSubject(firstSubject);
  }

  function renderAnswerSubjectTabs() {
    const nav = document.getElementById("answerSubjectTabs");
    if (!nav) return;
    nav.replaceChildren();
    const subjects = answerSubjectRows.length
      ? answerSubjectRows.map(row => ({ id: row.id, name: row.subject_name }))
      : answerSheets.map(sheet => ({
          id: sheet.subject_id || "__default__",
          name: test.subject || "答案"
        }));
    subjects.forEach(subject => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "student-subject-tab";
      button.textContent = subject.name || "教科";
      button.dataset.subjectId = String(subject.id);
      if (studentOfflineMode && !studentOfflineSubjectSnapshots.has(String(subject.id))) button.disabled = true;
      button.setAttribute("aria-pressed", String(String(subject.id) === String(activeSubjectId || "")));
      button.addEventListener("click", () => selectAnswerSubject(String(subject.id)));
      nav.appendChild(button);
    });
    nav.hidden = subjects.length <= 1;
  }

  async function selectAnswerSubject(subjectId) {
    if (studentOfflineMode) {
      await applyStudentOfflineSubjectSnapshot(subjectId);
      return;
    }
    const sheet = answerSheets.find(row => String(row.subject_id || "__default__") === String(subjectId));
    const token = ++subjectSwitchToken;
    activeSubjectId = subjectId;
    const nav = document.getElementById("answerSubjectTabs");
    nav?.querySelectorAll("button").forEach(button => {
      const active = button.dataset.subjectId === String(subjectId);
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });

    answer = sheet || null;
    pages = [];
    scores = [];
    marks = [];
    boxes = [];
    itemStatistics = [];
    questionDetails = [];
    const pageContainer = document.getElementById("markedPages");
    const questionContainer = document.getElementById("questionResults");
    const questionCard = document.getElementById("questionResultsCard");
    if (!sheet) {
      if (pageContainer) pageContainer.innerHTML = '<div class="empty-state">この教科の答案はまだ公開されていません。</div>';
      if (questionContainer) questionContainer.innerHTML = '<div class="empty-state">この教科の設問別成績はありません。</div>';
      if (questionCard) questionCard.style.display = "block";
      document.getElementById("markedAnswerCard")?.classList.remove("hidden-before-publish");
      return;
    }

    if (pageContainer) pageContainer.innerHTML = '<div class="empty-state">答案画像を読み込んでいます...</div>';
    if (questionCard) questionCard.style.display = "none";
    await loadPages();
    if (token !== subjectSwitchToken) return;
    await loadAnswerRegions();
    const optionalLoads = [
      ["scores", loadScores],
      ["marks", loadMarks],
      ["boxes", loadBoxes],
      ["itemStatistics", loadItemStatistics]
    ];
    for (const [label, loader] of optionalLoads) {
      try {
        await loader();
      } catch (loadError) {
        console.warn("student answer optional data (" + label + "):", loadError);
        if (label === "scores") scores = [];
        if (label === "marks") marks = [];
        if (label === "boxes") boxes = [];
        if (label === "itemStatistics") itemStatistics = [];
      }
      if (token !== subjectSwitchToken) return;
    }
    renderQuestionResults();
    await renderMarkedPages();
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


    pages = data || [];
    const pagePaths = pages.map(page => page.file_path).filter(Boolean);
    const signedByPath = new Map();
    for (let start = 0; start < pagePaths.length; start += 100) {
      const chunk = pagePaths.slice(start, start + 100);
      const { data: signedRows, error: signedError } = await supabaseClient.storage
        .from("test-files").createSignedUrls(chunk, 1800);
      if (signedError) throw signedError;
      (signedRows || []).forEach(item => { if (item.path && item.signedUrl) signedByPath.set(item.path, item.signedUrl); });
    }
    pages = pages.map(page => ({ ...page, signedUrl: signedByPath.get(page.file_path) || null }));

    // answer_sheet_pages.width_px は縮小後の答案画像サイズ。
    // 枠座標の基準はテスト登録時の test_pages の原寸なので、別に取得する。
    const { data: sourcePages, error: sourcePageError } = await supabaseClient
      .rpc("get_student_test_page_dimensions", { p_test_id: answer.test_id });

    if (sourcePageError) throw sourcePageError;
    if (!Array.isArray(sourcePages) || !sourcePages.length) {
      throw new Error("答案枠の元画像サイズを取得できません。テストの公開状態と枠設定を確認してください。");
    }

    const sourceByPage = new Map(
      (sourcePages || []).map(sourcePage => [Number(sourcePage.page_no), sourcePage])
    );

    pages = pages.map(page => {
      const sourcePage = sourceByPage.get(Number(page.page_no));
      return {
        ...page,
        layout_width_px: Number(sourcePage?.width_px) || Number(page.width_px),
        layout_height_px: Number(sourcePage?.height_px) || Number(page.height_px)
      };
    });

  }


  /* =======================================================
     SCORES
  ======================================================= */

  async function loadScores() {

    const {
      data,
      error
    } =
      await supabaseClient
        .from(
          "canonical_answer_scores"
        )
        .select(
          `
          score_id,
          answer_sheet_id,
          layout_box_id,
          question_id,
          score,
          status
          `
        )
        .eq(
          "answer_sheet_id",
          answer.id
        )
        .eq(
          "status",
          "marked"
        );


    if (error) {

      throw error;

    }


    scores =
      data || [];

  }


  /* =======================================================
     MARKS
  ======================================================= */

  async function loadMarks() {

    const {
      data,
      error
    } =
      await supabaseClient
        .from(
          "mark_objects"
        )
        .select(
          `
          id,
          answer_sheet_id,
          layout_box_id,
          question_id,
          object_type,
          text_value,
          color,
          font_size,
          font_family,
          stroke_width,
          x,
          y,
          width,
          height,
          points
          `
        )
        .eq(
          "answer_sheet_id",
          answer.id
        )
        .order(
          "created_at",
          {
            ascending:true
          }
        );


    if (error) {

      throw error;

    }


    marks =
      data || [];

  }


  /* =======================================================
     BOXES
  ======================================================= */

  async function loadBoxes() {

    let boxQuery = supabaseClient
      .from("layout_boxes")
      .select(`
        id,
        subject_id,
        page_no,
        label,
        points,
        x,
        y,
        width,
        height,
        box_type,
        box_role,
        parent_box_id,
        major_no,
        minor_no,
        subtotal_group,
        sort_order
      `)
      .eq("test_id", testId);
    if (answer.subject_id) boxQuery = boxQuery.eq("subject_id", answer.subject_id);
    const { data, error } = await boxQuery
      .order("page_no", { ascending: true })
      .order("sort_order", { ascending: true });


    if (error) {

      throw error;

    }


    const reservedAnswerLabels = new Set(["QR", "氏名", "生徒番号", "小計", "合計"]);
    boxes = (data || []).filter(box => {
        const type = String(box.box_type || "answer").trim().toLowerCase();
        const role = String(box.box_role || "answer").trim().toLowerCase();
        const label = String(box.label || "").trim();
        return type === "answer" &&
          ["answer", "minor", "subtotal", "total"].includes(role) &&
          !(role === "answer" && reservedAnswerLabels.has(label));
      });

  }


  /* =======================================================
     SUMMARY
  ======================================================= */

  function readBoxPoints(value) {
    if (value && typeof value === "object") {
      const candidate = value.value ?? value.points ?? value.score ?? value.max_points;
      const number = Number(candidate);
      return Number.isFinite(number) ? number : 0;
    }
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  function renderSummary() {
    const element = document.getElementById("resultSummary");
    if (!element) return;
    const overall = multiSubjectReport?.overall || null;
    const subjects = multiSubjectReport?.subjects || [];
    const total = Number(overall?.score || 0);
    const max = Number(overall?.max_score || 0);
    const rate = max > 0 ? total / max * 100 : 0;
    const fmt = value => value == null ? "—" : formatNumber(value);
    const rows = subjects.map(row => "<tr><th>" + escapeHtml(row.subject_name) + "</th><td>" + fmt(row.score) + " / " + fmt(row.max_score) + "</td><td>" + fmt(row.average_score) + "</td><td>" + fmt(row.standard_score) + "</td><td>" + (row.student_rank == null ? "—" : fmt(row.student_rank) + "位 / " + fmt(row.examinee_count) + "人") + "</td></tr>").join("");
    element.innerHTML = '<div class="result-score-grid">' +
      '<div class="result-score-card"><div class="result-score-label">総合得点</div><div class="result-score-value">' + fmt(total) + '点</div><div class="result-score-sub">満点 ' + fmt(max) + '点</div></div>' +
      '<div class="result-score-card"><div class="result-score-label">総合得点率</div><div class="result-score-value">' + rate.toFixed(1) + '%</div></div>' +
      '<div class="result-score-card"><div class="result-score-label">総合偏差値</div><div class="result-score-value">' + fmt(overall?.standard_score) + '</div></div>' +
      '<div class="result-score-card"><div class="result-score-label">総合順位</div><div class="result-score-value">' + (overall?.student_rank == null ? "—" : fmt(overall.student_rank) + "位 / " + fmt(overall.examinee_count) + "人") + '</div></div></div>' +
      '<section class="student-result-card" style="margin-top:16px;overflow-x:auto"><h2 style="font-size:16px;margin:0 0 12px">教科別成績</h2><table style="width:100%;border-collapse:collapse;white-space:nowrap"><thead><tr><th>教科</th><th>得点 / 満点</th><th>平均点</th><th>偏差値</th><th>順位</th></tr></thead><tbody>' + (rows || '<tr><td colspan="5">教科別成績はありません。</td></tr>') + '</tbody></table></section>';
  }

  async function loadMultiSubjectReport() {
    const { data, error } = await supabaseClient.rpc("get_student_multi_subject_report", { p_test_id: testId });
    if (error) throw error;
    multiSubjectReport = data || null;
    if (!multiSubjectReport) throw new Error("教科別成績を取得できませんでした。");
    renderSummary();
  }

  async function loadStandardScores() {
    try {
      const { data, error } = await supabaseClient.rpc("get_student_test_standard_scores", { p_test_id: testId });
      if (error) throw error;
      standardStats = Array.isArray(data) ? (data[0] || null) : data;
      renderSummary();
    } catch (error) {
      standardStats = null;
      console.warn("standard score RPC:", error);
      renderSummary();
    }
  }

  async function loadItemStatistics() {
    itemStatistics = [];
    questionDetails = [];
    const questionIds = [...new Set(boxes.map(box => box.question_id).filter(Boolean))];

    const [statsResult, questionsResult] = await Promise.all([
      supabaseClient.from("item_statistics").select("question_id,score_rate").eq("test_id", testId),
      questionIds.length
        ? supabaseClient.from("questions").select("id,question_no,viewpoint").in("id", questionIds)
        : Promise.resolve({ data: [], error: null })
    ]);

    if (statsResult.error) {
      console.warn("item_statistics could not be loaded:", statsResult.error);
    } else {
      itemStatistics = statsResult.data || [];
    }
    if (questionsResult.error) {
      console.warn("question details could not be loaded:", questionsResult.error);
    } else {
      questionDetails = questionsResult.data || [];
    }
  }

  /* =======================================================
     QUESTION RESULTS
  ======================================================= */

  function renderQuestionResults() {
    const container = document.getElementById("questionResults");
    const card = document.getElementById("questionResultsCard");
    if (!container || !card) return;

    const detailBoxes = boxes
      .filter(box => ["answer", "minor"].includes(String(box.box_role || "answer").toLowerCase()))
      .sort((a,b) => Number(a.page_no)-Number(b.page_no) ||
        Number(a.major_no || 0)-Number(b.major_no || 0) ||
        Number(a.minor_no || 0)-Number(b.minor_no || 0) ||
        Number(a.sort_order || 0)-Number(b.sort_order || 0));
    if (!detailBoxes.length) {
      container.innerHTML = '<div class="empty-state">設問別成績はありません。</div>';
      card.style.display = "block";
      return;
    }

    const rateByQuestion = new Map(itemStatistics.map(row => [String(row.question_id), Number(row.score_rate)]));
    const questionById = new Map(questionDetails.map(row => [String(row.id), row]));
    const fmt = value => formatNumber(value);
    const rateBar = (average, own) => {
      const avg = Math.max(0, Math.min(100, Number(average) || 0));
      const ownRate = Math.max(0, Math.min(100, Number(own) || 0));
      return '<div class="question-rate-track"><i class="question-rate-average" style="width:' + avg + '%"></i>' +
        '<b class="question-rate-own" style="left:' + ownRate + '%">★</b></div>';
    };
    const groups = new Map();
    detailBoxes.forEach(box => {
      const major = box.major_no == null ? "—" : String(box.major_no);
      if (!groups.has(major)) groups.set(major, []);
      groups.get(major).push(box);
    });
    const majorRows = Array.from(groups.entries()).map(([major, items]) => {
      const maxPoints = items.reduce((sum, box) => sum + (Number(box.points) || 0), 0);
      const earned = items.reduce((sum, box) => sum + findScore(box.id), 0);
      const avgPoints = items.reduce((sum, box) => {
        const rate = rateByQuestion.get(String(box.question_id));
        return sum + (Number.isFinite(rate) ? (Number(box.points) || 0) * rate / 100 : 0);
      }, 0);
      const averageRate = maxPoints > 0 ? avgPoints / maxPoints * 100 : 0;
      const ownRate = maxPoints > 0 ? earned / maxPoints * 100 : 0;
      return '<tr><td>【' + escapeHtml(major) + '】</td><td class="question-rate-cell">' + rateBar(averageRate, ownRate) +
        '</td><td>' + ownRate.toFixed(1) + '%</td><td>' + fmt(avgPoints) +
        '</td><td>' + fmt(maxPoints) + '</td><td>' + fmt(earned) + '</td></tr>';
    }).join("");

    const detailRows = detailBoxes.map((box, index) => {
      const question = questionById.get(String(box.question_id)) || {};
      const points = Number(box.points) || 0;
      const earned = findScore(box.id);
      const averageRate = rateByQuestion.get(String(box.question_id));
      const ownRate = points > 0 ? earned / points * 100 : 0;
      const average = Number.isFinite(averageRate) ? averageRate : null;
      const number = question.question_no || (box.major_no != null
        ? String(box.major_no) + "（" + (box.minor_no || index + 1) + "）"
        : box.label || "小問" + (index + 1));
      const correct = points > 0 && earned >= points ? "○" : earned > 0 ? "△" : "×";
      return '<tr><td>' + escapeHtml(number) + '</td><td>' + escapeHtml(question.viewpoint || "") +
        '</td><td class="question-rate-cell">' + rateBar(average || 0, ownRate) +
        '</td><td>' + (average == null ? "—" : average.toFixed(1) + "%") +
        '</td><td>' + correct + '</td><td>' + fmt(points) + '</td><td>' + fmt(earned) + '</td></tr>';
    }).join("");

    container.innerHTML =
      '<section class="student-result-card"><h3 class="student-result-card-title">大問別成績</h3>' +
      '<div class="student-result-table-wrap"><table class="student-result-table major-result-table"><thead><tr><th>大問名</th><th>平均得点率グラフ</th><th>本人得点率</th><th>平均得点</th><th>配点</th><th>得点</th></tr></thead><tbody>' + majorRows + '</tbody></table></div></section>' +
      '<section class="student-result-card"><h3 class="student-result-card-title">小問別成績</h3>' +
      '<div class="student-result-table-wrap"><table class="student-result-table minor-result-table"><thead><tr><th>設問番号</th><th>設問内容</th><th>平均得点率グラフ</th><th>平均得点率</th><th>正誤</th><th>配点</th><th>得点</th></tr></thead><tbody>' + detailRows + '</tbody></table></div></section>';
    card.style.display = "block";
  }

  /* =======================================================
     SCORE
  ======================================================= */

  function findScore(
    boxId
  ) {

    const score =
      scores.find(
        item =>
          item.layout_box_id ===
          boxId
      );


    return score
      ? Number(
          score.score
        ) || 0
      : 0;

  }


  /* =======================================================
     MARKED PAGES
  ======================================================= */

  async function loadAnswerRegions() {
    // 採点画面は answer_regions の保存有無に依存せず、答案原本＋layout_boxesから
    // 採点時と同じ解答欄クロップをブラウザー上で再現する。
    answerRegions = [];
  }

  function mapStudentCropRect(box, page) {
    const x=Number(box.x), y=Number(box.y), w=Number(box.width), h=Number(box.height);
    const tw=Number(page.layout_width_px), th=Number(page.layout_height_px);
    const iw=Number(page.width_px), ih=Number(page.height_px);
    if (![x,y,w,h,tw,th,iw,ih].every(Number.isFinite)||tw<=0||th<=0||iw<=0||ih<=0) throw new Error("答案枠の元画像サイズまたは答案画像サイズを取得できません。");
    const direct=Math.abs(Math.log((iw/ih)/(tw/th))), rotated=Math.abs(Math.log((iw/ih)/(th/tw)));
    if(rotated+0.015<direct){const sx=iw/th,sy=ih/tw;return{x:(th-y-h)*sx,y:x*sy,width:h*sx,height:w*sy};}
    const sx=iw/tw,sy=ih/th;return{x:x*sx,y:y*sy,width:w*sx,height:h*sy};
  }

  async function renderMarkedPages() {
    const container = document.getElementById("markedPages");
    if (!container) return;
    container.replaceChildren();
    document.getElementById("markedAnswerCard")?.classList.remove("hidden-before-publish");

    const answerBoxes = boxes.filter(box =>
      ["answer", "minor"].includes(String(box.box_role || "answer").toLowerCase()) &&
      !["QR", "氏名", "生徒番号", "小計", "合計", "総計"].includes(String(box.label || ""))
    );
    const scoreBoxes = boxes.filter(box =>
      ["subtotal", "total"].includes(String(box.box_role || "").toLowerCase())
    );
    if (!answerBoxes.length && !scoreBoxes.length) {
      container.innerHTML = '<div class="empty-state">採点対象の解答欄がありません。</div>';
      return;
    }

    const pageByNo = new Map(pages.map(page => [Number(page.page_no), page]));
    const pageNos = [...new Set([...answerBoxes, ...scoreBoxes].map(box => Number(box.page_no)))].sort((a,b) => a-b);

    for (const pageNo of pageNos) {
      const page = pageByNo.get(pageNo);
      const pageBoxes = answerBoxes.filter(box => Number(box.page_no) === pageNo);
      const pageScoreBoxes = scoreBoxes.filter(box => Number(box.page_no) === pageNo);
      const wrapper = document.createElement("section");
      wrapper.className = "student-answer-full-page";
      wrapper.style.cssText = "margin:0 0 18px;padding:12px;border:1px solid #d9dee3;border-radius:8px;background:#fff;max-width:980px;";
      container.appendChild(wrapper);

      try {
        if (!page?.signedUrl) throw new Error("答案ページ画像のURLを取得できません。");
        const pageWidth = Number(page.width_px);
        const pageHeight = Number(page.height_px);
        if (!(pageWidth > 0 && pageHeight > 0)) throw new Error("答案画像の寸法を取得できません。");

        const frame = document.createElement("div");
        frame.className = "student-full-page-frame";
        frame.style.cssText = "position:relative;width:100%;max-width:920px;aspect-ratio:" + pageWidth + "/" + pageHeight + ";overflow:hidden;background:#fff;";
        const image = document.createElement("img");
        image.src = page.signedUrl;
        image.alt = "答案全体 " + pageNo + "ページ";
        image.draggable = false;
        image.style.cssText = "position:absolute;inset:0;display:block;width:100%;height:100%;max-width:none!important;max-height:none!important;object-fit:fill;";
        frame.appendChild(image);
        wrapper.appendChild(frame);
        await new Promise((resolve,reject) => {
          if (image.complete && image.naturalWidth > 0) return resolve();
          image.onload = resolve;
          image.onerror = () => reject(new Error("答案画像を読み込めませんでした。"));
        });

        for (const box of pageBoxes) {
          const rect = mapStudentCropRect(box, page);
          const left = rect.x / pageWidth;
          const top = rect.y / pageHeight;
          const width = rect.width / pageWidth;
          const height = rect.height / pageHeight;
          if (![left,top,width,height].every(Number.isFinite) ||
              left < 0 || top < 0 || width <= 0 || height <= 0 ||
              left + width > 1.005 || top + height > 1.005) {
            console.warn("答案枠がページ範囲外のため表示をスキップ:", box.label, rect, pageWidth, pageHeight);
            continue;
          }

          const boxMarks = marks.filter(mark => mark.layout_box_id === box.id);
          for (const mark of boxMarks) {
            const mx = Number(mark.x), my = Number(mark.y);
            const mw = Number(mark.width), mh = Number(mark.height);
            const normalized = [mx,my,mw,mh].every(Number.isFinite) &&
              mx >= 0 && mx <= 1 && my >= 0 && my <= 1 &&
              mw > 0 && mw <= 1.5 && mh > 0 && mh <= 1.5;

            if (mark.object_type === "pen") {
              let points = mark.points;
              if (typeof points === "string") {
                try { points = JSON.parse(points); } catch (_) { points = []; }
              }
              if (!Array.isArray(points) || points.length < 2) continue;
              const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
              svg.setAttribute("viewBox","0 0 1000 1000");
              svg.setAttribute("preserveAspectRatio","none");
              svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:3";
              const path = document.createElementNS("http://www.w3.org/2000/svg","path");
              const d = points.map((point,index) => {
                const px = (left + Math.max(0,Math.min(1,Number(point.x)||0))*width)*1000;
                const py = (top + Math.max(0,Math.min(1,Number(point.y)||0))*height)*1000;
                return (index ? "L" : "M") + px + " " + py;
              }).join(" ");
              path.setAttribute("d",d);
              path.setAttribute("fill","none");
              path.setAttribute("stroke",mark.color||"#d00000");
              path.setAttribute("stroke-width",String(Math.max(2,Number(mark.stroke_width)||3)*1000/pageWidth));
              path.setAttribute("stroke-linecap","round");
              path.setAttribute("stroke-linejoin","round");
              svg.appendChild(path);
              frame.appendChild(svg);
              continue;
            }
            if (!normalized) continue;

            const overlay = document.createElement("div");
            overlay.style.cssText = "position:absolute;z-index:4;pointer-events:none;display:flex;align-items:center;justify-content:center;box-sizing:border-box;color:"+(mark.color||"#d00000")+";font-family:"+(mark.font_family||"sans-serif")+";font-weight:700;text-align:center;line-height:1;white-space:nowrap;left:"+((left+mx*width)*100)+"%;top:"+((top+my*height)*100)+"%;width:"+(mw*width*100)+"%;height:"+(mh*height*100)+"%;transform:translate(-50%,-50%);";
            const symbols = {circle:"○",x:"×",triangle:"△"};
            overlay.textContent = mark.object_type === "text" ? (mark.text_value||"") : (symbols[mark.object_type]||"");
            const displayWidth = frame.clientWidth * mw * width;
            const displayHeight = frame.clientHeight * mh * height;
            overlay.style.fontSize = Math.max(8,Math.min(displayWidth,displayHeight)*0.85)+"px";
            frame.appendChild(overlay);
          }
        }
        // 小計・総計は解答欄の採点とは別に、答案上の専用枠へ合算点を表示する。
        for (const box of pageScoreBoxes) {
          const rect = mapStudentCropRect(box, page);
          const left = rect.x / pageWidth;
          const top = rect.y / pageHeight;
          const width = rect.width / pageWidth;
          const height = rect.height / pageHeight;
          if (![left,top,width,height].every(Number.isFinite) ||
              left < 0 || top < 0 || width <= 0 || height <= 0 ||
              left + width > 1.005 || top + height > 1.005) {
            console.warn("小計・総計枠がページ範囲外のため表示をスキップ:", box.label, rect, pageWidth, pageHeight);
            continue;
          }
          const value = calculateConfiguredBoxScore(box);
          if (value == null || !Number.isFinite(Number(value))) continue;
          const overlay = document.createElement("div");
          overlay.className = "student-score-box-overlay";
          overlay.textContent = formatNumber(value);
          overlay.setAttribute("aria-label", String(box.label || (box.box_role === "total" ? "総計" : "小計")) + " " + formatNumber(value) + "点");
          overlay.style.cssText = [
            "position:absolute",
            "z-index:6",
            "pointer-events:none",
            "display:flex",
            "align-items:center",
            "justify-content:center",
            "box-sizing:border-box",
            "overflow:hidden",
            "left:" + (left * 100) + "%",
            "top:" + (top * 100) + "%",
            "width:" + (width * 100) + "%",
            "height:" + (height * 100) + "%",
            "color:#d00000",
            "font-family:'Yu Gothic',Meiryo,sans-serif",
            "font-weight:800",
            "font-size:clamp(9px," + (Math.min(width * frame.clientWidth, height * frame.clientHeight) * 0.72) + "px,42px)",
            "line-height:1",
            "white-space:nowrap",
            "text-align:center"
          ].join(";");
          frame.appendChild(overlay);
        }
      } catch (error) {
        console.error("student full answer render:",pageNo,error);
        const msg = document.createElement("div");
        msg.className = "empty-state";
        msg.textContent = error.message || "答案画像を表示できませんでした。";
        wrapper.appendChild(msg);
      }
    }
  }

  /* =======================================================
     MARK
  ======================================================= */

  function drawMark(context, mark, box) {
    if (!box) return;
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

    let x, y, fontSize;
    if (normalized) {
      x = boxX + rawX * boxWidth;
      y = boxY + rawY * boxHeight;
      fontSize = Math.max(12, Math.min(rawWidth * boxWidth, rawHeight * boxHeight, boxHeight * 0.82));
    } else if (mark.points != null && !Array.isArray(mark.points)) {
      // 旧一括採点データは x=8/y=8 の固定値だったため、解答欄中央へ正規化して表示する。
      x = boxX + boxWidth / 2;
      y = boxY + boxHeight / 2;
      fontSize = Math.max(12, Math.min(boxWidth * 0.94, boxHeight * 0.94, boxHeight * 0.82));
    } else {
      const cropWidth = 220;
      const cropHeight = cropWidth * boxHeight / boxWidth;
      x = boxX + rawX / cropWidth * boxWidth;
      y = boxY + rawY / cropHeight * boxHeight;
      fontSize = Math.max(12, Math.min(rawWidth / cropWidth * boxWidth, rawHeight / cropHeight * boxHeight));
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


  function drawScore(context, box, score) {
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
    const scoreText = String(formatNumber(score));
    while (fontSize > 8 && context.measureText(scoreText).width > width * 0.94) {
      fontSize -= 1;
      context.font = "bold " + fontSize + "px sans-serif";
    }
    context.font = `bold ${fontSize}px sans-serif`;
    context.fillText(scoreText, x + width / 2, y + height / 2, Math.max(1, width * 0.96));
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
      for (const box of boxes) {
        if (box.parent_box_id && childIds.has(box.parent_box_id) && !childIds.has(box.id)) {
          childIds.add(box.id);
          changed = true;
        }
      }
    }
    if (childIds.size === 1) return null;
    return scores.filter(row => childIds.has(row.layout_box_id))
      .reduce((sum, row) => sum + (Number(row.score) || 0), 0);
  }

  initialize();

})();
