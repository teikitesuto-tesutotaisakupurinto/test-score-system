
/* =========================================================
   テスト成績システム
   PDF Loader

   PDF.jsを固定バージョンでロード。
========================================================= */

(function () {

  "use strict";


  const PDFJS_VERSION =
    "4.10.38";


  const PDFJS_URL =
    `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.mjs`;


  const PDFJS_WORKER_URL =
    `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.mjs`;


  let loadingPromise =
    null;


  /* =======================================================
     PDF.jsロード
  ======================================================= */

  async function loadPdfJs() {

    if (
      window.TEST_SCORE_PDFJS
    ) {

      return window.TEST_SCORE_PDFJS;

    }


    if (
      loadingPromise
    ) {

      return loadingPromise;

    }


    loadingPromise =
      import(
        PDFJS_URL
      )
      .then(
        pdfjsLib => {

          pdfjsLib
            .GlobalWorkerOptions
            .workerSrc =
              PDFJS_WORKER_URL;


          window.TEST_SCORE_PDFJS =
            pdfjsLib;


          return pdfjsLib;

        }
      )
      .catch(
        error => {

          console.error(
            "PDF.js load error:",
            error
          );


          loadingPromise =
            null;


          throw new Error(
            "PDF.jsの読み込みに失敗しました。"
          );

        }
      );


    return loadingPromise;

  }


  /* =======================================================
     PDFロード
  ======================================================= */

  async function loadPdf(
    blob
  ) {

    if (!blob) {

      throw new Error(
        "PDFファイルがありません。"
      );

    }


    const pdfjsLib =
      await loadPdfJs();


    const buffer =
      await blob.arrayBuffer();


    const loadingTask =
      pdfjsLib.getDocument({

        data:
          buffer

      });


    return loadingTask.promise;

  }


  /* =======================================================
     1ページ描画
  ======================================================= */

  async function renderPdfPage(
    pdf,
    pageNumber,
    scale = 2
  ) {

    const page =
      await pdf.getPage(
        pageNumber
      );


    const viewport =
      page.getViewport({
        scale
      });


    const canvas =
      document.createElement(
        "canvas"
      );


    canvas.width =
      Math.ceil(
        viewport.width
      );


    canvas.height =
      Math.ceil(
        viewport.height
      );


    const context =
      canvas.getContext(
        "2d"
      );


    /*
     * PDF背景を白にする。
     */

    context.fillStyle =
      "#ffffff";


    context.fillRect(
      0,
      0,
      canvas.width,
      canvas.height
    );


    await page.render({

      canvasContext:
        context,

      viewport

    }).promise;


    const blob =
      await canvasToPng(
        canvas
      );


    return {

      blob,

      width:
        canvas.width,

      height:
        canvas.height

    };

  }


  /* =======================================================
     PDF → ページ画像
  ======================================================= */

  async function pdfToPages(blob, scale = 2) {
    const pdf = await loadPdf(blob);
    const pages = new Array(pdf.numPages);
    let cursor = 0;
    const worker = async () => {
      while (cursor < pdf.numPages) {
        const index = cursor++;
        const page = await renderPdfPage(pdf, index + 1, scale);
        pages[index] = {
          pageNo: index + 1,
          blob: page.blob,
          width: page.width,
          height: page.height
        };
      }
    };
    // 同時描画数を3に制限し、ページ順を保ったまま並列化する。
    await Promise.all(Array.from({ length: Math.min(3, pdf.numPages) }, worker));
    return pages;
  }


  /* =======================================================
     Canvas → PNG
  ======================================================= */

  async function canvasToPng(canvas) {
    if (!canvas || !(canvas instanceof HTMLCanvasElement)) throw new Error("PDFページ画像を作成できませんでした。");
    if (!canvas.width || !canvas.height) throw new Error("PDFページの画像サイズが不正です。");
    if (typeof canvas.toBlob === "function") {
      const blob = await new Promise((resolve, reject) => {
        try {
          canvas.toBlob(result => {
            if (result && result.size > 0) resolve(result);
            else resolve(null);
          }, "image/png");
        } catch (error) { reject(error); }
      });
      if (blob && blob.size > 0) return blob;
    }
    try {
      const dataUrl = canvas.toDataURL("image/png");
      if (dataUrl && dataUrl.startsWith("data:image/png;base64,")) {
        const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
        if (bytes.length) return new Blob([bytes], { type: "image/png" });
      }
    } catch (error) {
      console.warn("Canvasの代替画像変換に失敗しました。", error);
    }
    if (typeof canvas.convertToBlob === "function") {
      const blob = await canvas.convertToBlob({ type: "image/png" });
      if (blob && blob.size > 0) return blob;
    }
    throw new Error("このブラウザではPDFページ画像を保存できません。");
  }


  /* =======================================================
     公開
  ======================================================= */

  window.TEST_SCORE_PDF = {

    loadPdf,

    renderPdfPage,

    pdfToPages,

    version:
      PDFJS_VERSION

  };


})();
