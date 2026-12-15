/* =========================================================
   テスト成績システム 共通ファイル解析
   PDF / 画像 / ZIP / Word / Excel / PowerPoint / CSV / TXT
   すべて採点・枠設定で使えるPNGページへ統一
========================================================= */
(function () {
  "use strict";

  const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif", "bmp"];
  const PDF_EXTENSIONS = ["pdf"];
  const ZIP_EXTENSIONS = ["zip"];
  const OFFICE_EXTENSIONS = ["docx", "xlsx", "xls", "pptx", "csv", "txt"];
  const libraryPromises = new Map();

  function ensureLibrary(name, url) {
    if (window[name]) return Promise.resolve(window[name]);
    if (libraryPromises.has(name)) return libraryPromises.get(name);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      const integrity = window.__TEST_SCORE_VENDOR_INTEGRITY__?.[url];
      if (!integrity) { reject(new Error(name + "ライブラリの整合性情報がありません。")); return; }
      script.integrity = integrity;
      script.crossOrigin = "anonymous";
      script.async = true;
      script.onload = () => window[name] ? resolve(window[name]) : reject(new Error(name + "ライブラリを初期化できませんでした。"));
      script.onerror = () => reject(new Error(name + "ライブラリを読み込めませんでした。通信環境を確認してください。"));
      document.head.appendChild(script);
    }).catch(error => { libraryPromises.delete(name); throw error; });
    libraryPromises.set(name, promise);
    return promise;
  }

  const LIBRARY_URLS = {
    JSZip: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
    mammoth: "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js",
    XLSX: "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js",
    html2canvas: "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"
  };

  function getExtension(filename) {
    const clean = String(filename || "").split("?")[0].toLowerCase();
    const parts = clean.split(".");
    return parts.length < 2 ? "" : parts.pop();
  }
  function isImage(filename) { return IMAGE_EXTENSIONS.includes(getExtension(filename)); }
  function isPdf(filename) { return PDF_EXTENSIONS.includes(getExtension(filename)); }
  function isZip(filename) { return ZIP_EXTENSIONS.includes(getExtension(filename)); }
  function isOffice(filename) { return OFFICE_EXTENSIONS.includes(getExtension(filename)); }
  function isSupported(filename) { return isImage(filename) || isPdf(filename) || isZip(filename) || isOffice(filename); }

  function hasBytes(bytes, signature, offset = 0) {
    return signature.every((value, index) => bytes[offset + index] === value);
  }

  async function validateFileSignature(file) {
    if (!file || !file.name || !Number.isFinite(file.size) || file.size <= 0) {
      throw new Error("ファイルが空か、正しくありません。");
    }
    const ext = getExtension(file.name);
    const headPart = file.slice(0, Math.min(file.size ?? file.byteLength, 1024));
    const head = headPart instanceof Uint8Array
      ? new Uint8Array(headPart.buffer, headPart.byteOffset, headPart.byteLength)
      : new Uint8Array(await headPart.arrayBuffer());
    let valid = false;
    if (ext === "pdf") {
      const marker = [0x25, 0x50, 0x44, 0x46, 0x2d];
      outer: for (let i = 0; i <= Math.min(head.length - marker.length, 1024 - marker.length); i++) {
        if (hasBytes(head, marker, i)) { valid = true; break outer; }
      }
    } else if (ext === "jpg" || ext === "jpeg") {
      valid = hasBytes(head, [0xff, 0xd8, 0xff]);
    } else if (ext === "png") {
      valid = hasBytes(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    } else if (ext === "webp") {
      valid = hasBytes(head, [0x52, 0x49, 0x46, 0x46]) && hasBytes(head, [0x57, 0x45, 0x42, 0x50], 8);
    } else if (ext === "gif") {
      valid = hasBytes(head, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || hasBytes(head, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    } else if (ext === "bmp") {
      valid = hasBytes(head, [0x42, 0x4d]);
    } else if (["zip", "docx", "xlsx", "pptx"].includes(ext)) {
      valid = hasBytes(head, [0x50, 0x4b, 0x03, 0x04]) || hasBytes(head, [0x50, 0x4b, 0x05, 0x06]) || hasBytes(head, [0x50, 0x4b, 0x07, 0x08]);
    } else if (ext === "xls") {
      valid = hasBytes(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    } else if (ext === "csv" || ext === "txt") {
      try {
        const samplePart = file.slice(0, Math.min(file.size ?? file.byteLength, 65536));
        const sample = samplePart instanceof Uint8Array
          ? new Uint8Array(samplePart.buffer, samplePart.byteOffset, samplePart.byteLength)
          : new Uint8Array(await samplePart.arrayBuffer());
        let decoded;
        try { decoded = new TextDecoder("utf-8", { fatal: true }).decode(sample); }
        catch { decoded = new TextDecoder("shift_jis", { fatal: true }).decode(sample); }
        valid = !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(decoded);
      } catch { valid = false; }
    }
    if (!valid) throw new Error("拡張子とファイルの実際の形式が一致しません。正しい形式のファイルを選択してください。");
    return true;
  }

  async function parseImage(file) {
    const image = await loadImage(file);
    const corrected = await autoDeskew(image);
    const outputBlob = corrected.blob || file;
    const outputImage = corrected.blob ? await loadImage(outputBlob) : image;
    return [{ type: "image", name: file.name, pageNo: 1, blob: outputBlob, image: outputImage, mimeType: outputBlob.type || file.type || mimeTypeForName(file.name), width: outputImage.naturalWidth, height: outputImage.naturalHeight, correction: corrected.angle || 0 }];
  }

  async function parsePdf(file) {
    if (!window.TEST_SCORE_PDF) throw new Error("PDF処理エンジンが読み込まれていません。");
    const pages = await window.TEST_SCORE_PDF.pdfToPages(file, 2);
    const correctedPages = [];
    for (const page of pages) {
      const image = await loadImage(page.blob);
      const corrected = await autoDeskew(image);
      const blob = corrected.blob || page.blob;
      correctedPages.push({ type: "pdf", name: file.name, pageNo: page.pageNo, blob, width: corrected.width || page.width, height: corrected.height || page.height, correction: corrected.angle || 0 });
    }
    return correctedPages;
  }

  async function autoDeskew(image) {
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    if (!sourceWidth || !sourceHeight) return { angle: 0 };
    const sampleScale = Math.min(1, 720 / Math.max(sourceWidth, sourceHeight));
    const sw = Math.max(160, Math.round(sourceWidth * sampleScale));
    const sh = Math.max(160, Math.round(sourceHeight * sampleScale));
    const sample = document.createElement("canvas");
    sample.width = sw; sample.height = sh;
    const sampleContext = sample.getContext("2d", { willReadFrequently: true });
    if (!sampleContext) return { angle: 0 };
    sampleContext.fillStyle = "#fff"; sampleContext.fillRect(0, 0, sw, sh);
    sampleContext.drawImage(image, 0, 0, sw, sh);
    const pixels = sampleContext.getImageData(0, 0, sw, sh).data;
    const cx = (sw - 1) / 2, cy = (sh - 1) / 2;
    const candidates = [];
    for (let angle = -4; angle <= 4.001; angle += 0.25) candidates.push(Number(angle.toFixed(2)));
    const scores = candidates.map(angle => {
      const rad = angle * Math.PI / 180, sin = Math.sin(rad), cos = Math.cos(rad);
      const rows = new Float32Array(sh + 80);
      for (let y = 8; y < sh - 8; y += 3) for (let x = 8; x < sw - 8; x += 3) {
        const offset = (y * sw + x) * 4;
        const gray = (pixels[offset] * 299 + pixels[offset + 1] * 587 + pixels[offset + 2] * 114) / 1000;
        if (gray < 165) {
          const rotatedY = Math.round(cy + (y - cy) * cos - (x - cx) * sin) + 40;
          if (rotatedY >= 0 && rotatedY < rows.length) rows[rotatedY]++;
        }
      }
      let mean = 0; for (const value of rows) mean += value; mean /= rows.length;
      let variance = 0; for (const value of rows) variance += (value - mean) ** 2;
      return variance / rows.length;
    });
    let bestIndex = 0;
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[bestIndex]) bestIndex = i;
    const angle = candidates[bestIndex];
    const zeroIndex = candidates.indexOf(0);
    if (Math.abs(angle) < 0.35 || scores[bestIndex] < scores[zeroIndex] * 1.035) return { angle: 0 };
    const rad = angle * Math.PI / 180, cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
    const outWidth = Math.ceil(sourceWidth * cos + sourceHeight * sin);
    const outHeight = Math.ceil(sourceHeight * cos + sourceWidth * sin);
    const canvas = document.createElement("canvas");
    canvas.width = outWidth; canvas.height = outHeight;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return { angle: 0 };
    context.fillStyle = "#fff"; context.fillRect(0, 0, outWidth, outHeight);
    context.translate(outWidth / 2, outHeight / 2);
    context.rotate(-rad);
    context.drawImage(image, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight);
    const blob = await canvasToPng(canvas);
    return { angle, blob, width: outWidth, height: outHeight };
  }

  async function validateOfficeArchive(file) {
    await ensureLibrary("JSZip", LIBRARY_URLS.JSZip);
    const zip = await JSZip.loadAsync(file, { checkCRC32: false, createFolders: false });
    const entries = Object.entries(zip.files).filter(([, entry]) => !entry.dir);
    if (!entries.length || entries.length > 500) throw new Error("Officeファイル内の項目数が上限を超えています。");
    let totalBytes = 0;
    for (const [path, entry] of entries) {
      const originalPath = String(entry.unsafeOriginalName || path);
      const normalized = originalPath.replace(/\\/g, "/");
      if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) ||
          normalized.split("/").some(part => part === "." || part === "..") ||
          /[\x00\r\n]/.test(originalPath)) {
        throw new Error("Officeファイル内に危険なパスがあります。");
      }
      const uncompressedSize = Number(entry._data?.uncompressedSize);
      const compressedSize = Number(entry._data?.compressedSize);
      if (!Number.isSafeInteger(uncompressedSize) || uncompressedSize < 0 ||
          !Number.isSafeInteger(compressedSize) || compressedSize < 0 ||
          uncompressedSize > 120 * 1024 * 1024 ||
          (uncompressedSize > 0 && (compressedSize === 0 || uncompressedSize / compressedSize > 200))) {
        throw new Error("Officeファイル内にサイズまたは圧縮率が異常な項目があります。");
      }
      totalBytes += uncompressedSize;
      if (!Number.isSafeInteger(totalBytes) || totalBytes > 500 * 1024 * 1024) {
        throw new Error("Officeファイルの展開予定サイズが500MBを超えています。");
      }
    }
    return true;
  }

  async function parseOffice(file) {
    const ext = getExtension(file.name);
    if (["docx", "xlsx", "pptx"].includes(ext)) await validateOfficeArchive(file);
    if (ext === "docx") {
      await Promise.all([
        ensureLibrary("mammoth", LIBRARY_URLS.mammoth),
        ensureLibrary("html2canvas", LIBRARY_URLS.html2canvas)
      ]);
      const result = await window.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
      if (!result.value || !result.value.trim()) throw new Error("Word文書から本文を読み取れませんでした。");
      return renderHtmlPages(result.value, file.name, "word");
    }
    if (["xlsx", "xls", "csv"].includes(ext)) {
      await Promise.all([
        ensureLibrary("XLSX", LIBRARY_URLS.XLSX),
        ensureLibrary("html2canvas", LIBRARY_URLS.html2canvas)
      ]);
      const workbook = window.XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      const result = [];
      for (const sheetName of workbook.SheetNames) {
        const html = window.XLSX.utils.sheet_to_html(workbook.Sheets[sheetName], { header: "", footer: "" });
        const title = "<h2>" + escapeHtml(sheetName) + "</h2>";
        const pages = await renderHtmlPages(title + html, file.name + " - " + sheetName, "spreadsheet");
        result.push(...pages);
      }
      if (!result.length) throw new Error("Excelファイルに読み取れるシートがありません。");
      return result;
    }
    if (ext === "txt") {
      await ensureLibrary("html2canvas", LIBRARY_URLS.html2canvas);
      const text = await file.text();
      const html = "<pre class='plain-text'>" + escapeHtml(text) + "</pre>";
      return renderHtmlPages(html, file.name, "text");
    }
    if (ext === "pptx") return parsePowerPoint(file);
    throw new Error(file.name + " は未対応のファイル形式です。");
  }

  async function parsePowerPoint(file) {
    await Promise.all([
      ensureLibrary("JSZip", LIBRARY_URLS.JSZip),
      ensureLibrary("html2canvas", LIBRARY_URLS.html2canvas)
    ]);
    const zip = await JSZip.loadAsync(file);
    const names = Object.keys(zip.files).filter(path => /^ppt\/slides\/slide\d+\.xml$/i.test(path));
    names.sort((a, b) => Number(a.match(/slide(\d+)/i)[1]) - Number(b.match(/slide(\d+)/i)[1]));
    if (!names.length) throw new Error("PowerPointのスライドを読み取れませんでした。");
    const result = [];
    for (let index = 0; index < names.length; index++) {
      const xml = await zip.files[names[index]].async("text");
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      if (doc.querySelector("parsererror")) throw new Error("PowerPointのスライドデータが破損しています。");
      const paragraphs = Array.from(doc.getElementsByTagNameNS("*", "p"));
      const lines = paragraphs.map(p => Array.from(p.getElementsByTagNameNS("*", "t")).map(t => t.textContent || "").join("")).filter(Boolean);
      const body = lines.length ? lines.map(line => "<p>" + escapeHtml(line) + "</p>").join("") : "<p>このスライドには抽出可能なテキストがありません。</p>";
      const pages = await renderHtmlPages("<h2>スライド " + (index + 1) + "</h2>" + body, file.name, "presentation");
      result.push(...pages);
    }
    return result;
  }

  async function renderHtmlPages(html, filename, kind) {
    const root = document.createElement("div");
    root.style.cssText = "position:fixed;left:-12000px;top:0;width:1000px;background:#fff;color:#111;padding:48px 56px;box-sizing:border-box;font-family:Arial,'Noto Sans JP',sans-serif;font-size:22px;line-height:1.55;overflow-wrap:anywhere;";
    const style = document.createElement("style");
    style.textContent = "*,*::before,*::after{box-sizing:border-box} h1,h2,h3{margin:0 0 24px} p{margin:0 0 14px} table{border-collapse:collapse;width:100%;font-size:16px} td,th{border:1px solid #777;padding:6px;vertical-align:top} img{max-width:100%;height:auto} pre{white-space:pre-wrap;overflow-wrap:anywhere;font-family:monospace;font-size:18px} ul,ol{padding-left:32px}";
    root.appendChild(style);
    document.body.appendChild(root);

    const source = document.createElement("div");
    source.innerHTML = html;
    const nodes = Array.from(source.childNodes);
    const groups = [];
    const maxHeight = 1320;
    let current = document.createElement("div");
    root.appendChild(current);

    for (const node of nodes) {
      current.appendChild(node.cloneNode(true));
      if (current.scrollHeight > maxHeight && current.childNodes.length > 1) {
        const last = current.lastChild;
        current.removeChild(last);
        groups.push(current);
        current = document.createElement("div");
        root.appendChild(current);
        current.appendChild(last);
      }
    }
    if (current.childNodes.length || !groups.length) groups.push(current);

    const pages = [];
    try {
      for (let i = 0; i < groups.length; i++) {
        const page = document.createElement("div");
        page.style.cssText = "width:1000px;min-height:1300px;background:#fff;padding:48px 56px;box-sizing:border-box;font-family:Arial,'Noto Sans JP',sans-serif;font-size:22px;line-height:1.55;color:#111;overflow-wrap:anywhere;";
        page.appendChild(groups[i]);
        root.replaceChildren(style, page);
        await new Promise(resolve => requestAnimationFrame(resolve));
        const canvas = await html2canvas(page, { scale: 1.5, backgroundColor: "#ffffff", useCORS: true, logging: false });
        const blob = await canvasToPng(canvas);
        pages.push({ type: kind, name: filename, pageNo: i + 1, blob, width: canvas.width, height: canvas.height });
      }
    } finally {
      root.remove();
    }
    return pages;
  }

  async function extractZipEntry(entry, context) {
    if (context.activeExtractions >= 2) {
      await new Promise(resolve => context.extractionQueue.push(resolve));
    } else {
      context.activeExtractions++;
    }
    try {
      return await entry.async("blob");
    } finally {
      context.activeExtractions--;
      const next = context.extractionQueue.shift();
      if (next) {
        context.activeExtractions++;
        next();
      }
    }
  }

  async function parseZip(file, depth = 0, context = null, parentPath = "") {
    await validateFileSignature(file);
    await ensureLibrary("JSZip", LIBRARY_URLS.JSZip);
    if (depth > 4) throw new Error("ZIPの入れ子が深すぎます（最大5階層）。");
    context = context || { files: 0, totalBytes: 0, activeExtractions: 0, extractionQueue: [] };
    context.activeExtractions = Number(context.activeExtractions) || 0;
    context.extractionQueue = context.extractionQueue || [];
    const zip = await JSZip.loadAsync(file, { checkCRC32: false, createFolders: false });
    const entries = Object.entries(zip.files)
      .filter(([path, entry]) => {
        if (entry.dir) return false;
        const originalPath = String(entry.unsafeOriginalName || path);
        const normalized = originalPath.replace(/\\/g, "/");
        const segments = normalized.split("/");
        if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) ||
            segments.some(segment => segment === "." || segment === "..") ||
            /[\x00\r\n]/.test(originalPath)) {
          throw new Error("ZIP内に危険なファイルパスがあります。");
        }
        const base = normalized.split("/").pop();
        return base && base !== ".DS_Store" && base !== "Thumbs.db" &&
          !normalized.split("/").includes("__MACOSX") &&
          !base.startsWith("._");
      })
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));

    if (!entries.length) throw new Error("ZIP内に読み取れるファイルがありません。");
    const result = [];
    const unsupported = [];
    const MAX_ZIP_FILES = 500;
    const MAX_ZIP_TOTAL_BYTES = 500 * 1024 * 1024;
    const MAX_ZIP_ENTRY_BYTES = 120 * 1024 * 1024;
    const MAX_COMPRESSION_RATIO = 200;
    if (context.files + entries.length > MAX_ZIP_FILES) {
      throw new Error("ZIP内のファイル数が500件を超えています。分割してアップロードしてください。");
    }
    let reservedBytes = 0;
    for (const [entryPath, entry] of entries) {
      const metadata = entry._data;
      const uncompressedSize = Number(metadata?.uncompressedSize);
      const compressedSize = Number(metadata?.compressedSize);
      if (!Number.isSafeInteger(uncompressedSize) || uncompressedSize < 0 ||
          !Number.isSafeInteger(compressedSize) || compressedSize < 0) {
        throw new Error("ZIP内ファイルのサイズ情報を安全に確認できません。");
      }
      if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
        throw new Error("ZIP内に120MBを超えるファイルがあります。");
      }
      if (uncompressedSize > 0 &&
          (compressedSize === 0 || uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO)) {
        throw new Error("ZIP内に圧縮率が異常なファイルがあります。安全のため処理を中止しました。");
      }
      reservedBytes += uncompressedSize;
      if (!Number.isSafeInteger(reservedBytes) || context.totalBytes + reservedBytes > MAX_ZIP_TOTAL_BYTES) {
        throw new Error("ZIP展開予定の合計サイズが500MBを超えています。");
      }
    }
    context.files += entries.length;
    context.totalBytes += reservedBytes;

    const parsedEntries = new Array(entries.length);
    let entryCursor = 0;
    const parseEntryWorker = async () => {
      while (entryCursor < entries.length) {
        const index = entryCursor++;
        const [entryPath, entry] = entries[index];
        const fullPath = parentPath ? parentPath + "/" + entryPath : entryPath;
        const filename = entryPath.split("/").pop();
        const blob = await extractZipEntry(entry, context);
        if (blob.size !== Number(entry._data?.uncompressedSize)) {
          throw new Error("ZIP内ファイルの展開サイズが事前情報と一致しません。");
        }
        const nestedFile = new File([blob], filename, { type: blob.type || mimeTypeForName(filename), lastModified: file.lastModified || Date.now() });
        if (isZip(filename)) {
          parsedEntries[index] = { pages: await parseZip(nestedFile, depth + 1, context, fullPath), unsupported: [] };
        } else if (!isSupported(filename)) {
          parsedEntries[index] = { pages: [], unsupported: [fullPath] };
        } else {
          const parsed = await parseFile(nestedFile);
          parsedEntries[index] = { pages: parsed.map(page => ({ ...page, name: fullPath, sourcePath: fullPath })), unsupported: [] };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, entries.length) }, parseEntryWorker));
    let pageNumber = 0;
    for (const item of parsedEntries) {
      unsupported.push(...item.unsupported);
      for (const page of item.pages) result.push({ ...page, pageNo: ++pageNumber });
    }

    if (unsupported.length) {
      throw new Error(
        "ZIP内に未対応形式のファイルがあります。対応形式に変換して再アップロードしてください: " +
        unsupported.slice(0, 12).join("、") +
        (unsupported.length > 12 ? " ほか" + (unsupported.length - 12) + "件" : "")
      );
    }
    if (!result.length) throw new Error("ZIP内にPDF・画像・Office・CSV・TXTファイルがありません。");
    return result;
  }

  function mimeTypeForName(filename) {
    const ext = getExtension(filename);
    const types = {
      pdf: "application/pdf",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      gif: "image/gif",
      bmp: "image/bmp",
      zip: "application/zip",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      xls: "application/vnd.ms-excel",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      csv: "text/csv",
      txt: "text/plain"
    };
    return types[ext] || "application/octet-stream";
  }

  async function parseFile(file) {
    if (!file) throw new Error("ファイルが指定されていません。");
    if (isZip(file.name)) return parseZip(file);
    await validateFileSignature(file);
    if (isPdf(file.name)) return parsePdf(file);
    if (isImage(file.name)) return parseImage(file);
    if (isOffice(file.name)) return parseOffice(file);
    throw new Error(file.name + " は対応していません。対応形式: PDF、画像、DOCX、XLSX、XLS、PPTX、CSV、TXT、ZIP。");
  }

  function loadImage(blob) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(blob);
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("画像を読み込めませんでした。")); };
      image.src = url;
    });
  }

  async function imageToPng(image) {
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0);
    return canvasToPng(canvas);
  }

  async function canvasToPng(canvas) {
    if (!canvas || !(canvas instanceof HTMLCanvasElement) || !canvas.width || !canvas.height) {
      throw new Error("変換対象のページ画像を作成できませんでした。");
    }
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
    throw new Error("このブラウザはページ画像の保存に対応していません。");
  }


  function escapeHtml(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  }

  function sanitizeFileName(filename) {
    return String(filename || "").replace(/[^a-zA-Z0-9._-]/g, "_");
  }

  window.TEST_SCORE_FILES = { parseFile, parseImage, parsePdf, parseZip, parseOffice, validateFileSignature, isImage, isPdf, isZip, isOffice, isSupported, getExtension, sanitizeFileName };
})();
