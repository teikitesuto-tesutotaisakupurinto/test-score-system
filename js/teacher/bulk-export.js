"use strict";

/*
 * 全資料一括出力
 * 結果総括画面で読み込まれた確定答案を元に、
 * CSV 2種・グラフ付きExcel・PDF資料・採点済み答案PDFをZIP化する。
 */
(function () {
  const byId = id => document.getElementById(id);
  const safeName = value => String(value || "資料").replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, "_");
  const esc = value => String(value == null ? "" : value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  const n = value => {
    if (value && typeof value === "object") value = value.value ?? value.points ?? value.score ?? value.max_points;
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  };
  const fmt = value => Number.isInteger(Number(value)) ? String(Number(value)) : Number(value || 0).toFixed(1);
  const csvCell = value => '"' + String(value == null ? "" : value).replaceAll('"', '""') + '"';
  const csvBlob = lines => new Blob(["\uFEFF" + lines.map(row => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const REPORT_LOGO_DATA = "data:image/jpeg;base64,${B64}";

  document.addEventListener("DOMContentLoaded", function () {
    const actions = document.querySelector(".results-actions");
    if (!actions || byId("downloadAllZipButton")) return;
    const button = document.createElement("button");
    button.id = "downloadAllZipButton";
    button.type = "button";
    button.className = "btn btn-primary";
    button.textContent = "全資料一括ダウンロード（ZIP）";
    button.addEventListener("click", exportAll);
    actions.appendChild(button);
  });

  function setProgress(message, isError) {
    const status = byId("status");
    if (!status) return;
    status.textContent = message;
    status.className = isError ? "status error" : "status";
  }

  async function exportAll() {
    const button = byId("downloadAllZipButton");
    if (typeof DB === "undefined" || !DB || !window.ExcelJS || !window.JSZip || !window.html2pdf || !window.jspdf || !window.jspdf.jsPDF) {
      setProgress("一括出力に必要なライブラリが読み込まれていません。ページを再読み込みしてください。", true);
      return;
    }
    if (!currentTest || !rows || !rows.length || !boxes || !boxes.length) {
      setProgress("出力対象のテスト・採点済み答案・解答欄がありません。", true);
      return;
    }
    const incomplete = rows.filter(row => !row.isFullyMarked);
    if (incomplete.length) {
      setProgress("未確定答案があるため一括出力できません。先に全員の採点を完了してください。", true);
      return;
    }
    button.disabled = true;
    const original = button.textContent;
    const zip = new JSZip();
    const base = safeName(currentTest.name || "テスト");
    const csvFolder = zip.folder("01_CSV");
    const excelFolder = zip.folder("02_Excel");
    const pdfFolder = zip.folder("03_PDF");
    const scoreFolder = pdfFolder.folder("成績表");
    const noticeFolder = pdfFolder.folder("成績通知書");
    const answerFolder = zip.folder("04_採点済み答案PDF");
    try {
      setProgress("1/8 集計CSV・詳細CSVを作成しています...");
      csvFolder.file(base + "_集計CSV.csv", buildAggregateCsv());
      csvFolder.file(base + "_詳細CSV.csv", buildDetailCsv());

      setProgress("2/8 グラフ付き結果総括表Excelを作成しています...");
      excelFolder.file(base + "_結果総括表.xlsx", await buildWorkbook());

      setProgress("3/8 結果総括レポートPDFを作成しています...");
      pdfFolder.file(base + "_結果総括レポート.pdf", await htmlPdf(buildSummaryReport(), "landscape"));

      setProgress("4/8 問題別分析PDFを作成しています...");
      pdfFolder.file(base + "_問題別分析.pdf", await htmlPdf(buildQuestionAnalysis(), "landscape"));

      setProgress("5/8 採点結果一覧PDFを作成しています...");
      pdfFolder.file(base + "_採点結果一覧.pdf", await htmlPdf(buildMarkingList(), "landscape"));

      setProgress("6/8 生徒別成績表・成績通知書を作成しています...");
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const stem = safeName((row.student.student_no || "") + "_" + (row.student.name || "生徒"));
        scoreFolder.file(stem + "_成績表.pdf", await htmlPdf(await buildStudentReport(row, false), "portrait", 0));
        noticeFolder.file(stem + "_成績通知書.pdf", await htmlPdf(await buildStudentReport(row, true), "portrait", 0));
        setProgress("生徒別資料を作成しています... " + (i + 1) + " / " + rows.length + "名");
      }

      setProgress("7/8 採点済み答案PDFを作成しています... 0 / " + rows.length + "名");
      const layoutResult = await DB.from("layout_boxes").select("id,page_no,x,y,width,height,box_type,box_role,label").eq("test_id", currentTest.id);
      const templateResult = await DB.from("test_pages").select("page_no,width_px,height_px").eq("test_id", currentTest.id);
      if (layoutResult.error) throw layoutResult.error;
      if (templateResult.error) throw templateResult.error;
      const exportLayoutBoxes = layoutResult.data || [];
      const exportTemplates = new Map((templateResult.data || []).map(item => [Number(item.page_no), item]));
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const pdfBlob = await buildMarkedAnswerPdf(row, exportLayoutBoxes, exportTemplates);
        const stem = safeName((row.student.student_no || "") + "_" + (row.student.name || "生徒"));
        answerFolder.file(stem + "_採点済み答案.pdf", pdfBlob);
        setProgress("採点済み答案PDFを作成しています... " + (i + 1) + " / " + rows.length + "名");
      }

      setProgress("8/8 ZIPファイルを圧縮しています...");
      zip.file("README_収録資料.txt", [
        "テスト名：" + (currentTest.name || ""),
        "教科：" + (currentTest.subject || ""),
        "対象生徒：" + rows.length + "名",
        "作成日：" + new Date().toLocaleString("ja-JP"),
        "",
        "収録資料",
        "01_CSV：集計CSV（度数分布・大問別正答率）、詳細CSV（生徒別正答率）",
        "02_Excel：グラフ付き結果総括表・個人成績一覧",
        "03_PDF：結果総括レポート、問題別分析、採点結果一覧、成績表、成績通知書",
        "04_採点済み答案PDF：答案画像に採点記号・得点を反映した生徒別PDF",
        "",
        "注：採点済み答案PDFは登録済み答案ページ画像と保存済み採点データを使用しています。"
      ].join("\r\n"));
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } }, meta => {
        setProgress("ZIP圧縮中... " + Math.round(meta.percent) + "%");
      });
      downloadBlob(blob, base + "_全資料一括.zip");
      setProgress("一括出力が完了しました。全" + rows.length + "名分の資料をZIPにまとめました。");
    } catch (error) {
      console.error("bulk export:", error);
      setProgress("一括出力に失敗しました：" + (error.message || "不明なエラー"), true);
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  function getMajorStats() {
    const groups = new Map();
    boxes.forEach((box, index) => {
      const major = box.major_no == null || String(box.major_no).trim() === "" ? null : String(box.major_no).trim();
      const key = major == null ? "設問:" + box.id : "大問:" + major;
      if (!groups.has(key)) groups.set(key, { label: major == null ? (box.label || ("設問" + (index + 1))) : "大問" + major, max: 0, values: rows.map(() => 0) });
      const group = groups.get(key);
      group.max += n(box.points);
      rows.forEach((row, rowIndex) => { group.values[rowIndex] += Number(row.questionScores[index]) || 0; });
    });
    return [...groups.values()].map(group => {
      const sum = group.values.reduce((a, b) => a + b, 0);
      return { label: group.label, max: group.max, values: group.values, average: sum / Math.max(1, rows.length), rate: group.max > 0 ? sum / (group.max * Math.max(1, rows.length)) * 100 : 0, high: group.values.length ? Math.max(...group.values) : 0, low: group.values.length ? Math.min(...group.values) : 0, full: group.values.filter(v => group.max > 0 && v >= group.max).length, zero: group.values.filter(v => v === 0).length };
    });
  }

  function buildAggregateCsv() {
    const totals = rows.map(row => Number(row.total) || 0);
    const maxScore = Number(rows[0].maxScore) || 0;
    const binCount = 10;
    const binWidth = maxScore > 0 ? maxScore / binCount : 1;
    const bins = Array.from({ length: binCount }, (_, i) => ({ low: i * binWidth, high: (i + 1) * binWidth, count: 0 }));
    totals.forEach(score => bins[Math.min(binCount - 1, Math.max(0, Math.floor(score / binWidth)))].count++);
    const lines = [["区分", "項目", "人数", "割合", "平均点", "配点", "正答率"]];
    bins.slice().reverse().forEach(bin => lines.push(["度数分布", fmt(bin.low) + "～" + fmt(bin.high) + "点", bin.count, rows.length ? (bin.count / rows.length * 100).toFixed(1) + "%" : "0%", "", "", ""]));
    getMajorStats().forEach(item => {
      lines.push(["大問別正答率", item.label, rows.length, "", item.average.toFixed(2), item.max, item.max > 0 ? item.rate.toFixed(1) + "%" : ""]);
      lines.push(["設問補足", item.label, "満点者 " + item.full, "0点者 " + item.zero, "最高 " + fmt(item.high), "最低 " + fmt(item.low), ""]);
    });
    lines.push(["全体", "受験者数", rows.length, "", "平均点", rows.length ? (totals.reduce((a, b) => a + b, 0) / rows.length).toFixed(2) : "0", maxScore, ""]);
    return csvBlob(lines);
  }

  function buildDetailCsv() {
    const headers = ["生徒番号", "氏名", "学年", "クラス"].concat(boxes.map((box, i) => box.label || ("設問" + (i + 1)))).concat(["合計点", "満点", "得点率", "全体偏差値", "市区町村偏差値", "学校偏差値", "順位", "答案状態"]);
    const lines = [headers];
    rows.forEach(row => lines.push([
      row.student.student_no, row.student.name, row.student.grade, row.student.class_name,
      ...row.questionScores, row.total, row.maxScore, Number(row.percentage).toFixed(1) + "%",
      row.standardScoreOverall, row.standardScoreMunicipality, row.standardScoreSchool, row.rank, row.answer.status
    ]));
    return csvBlob(lines);
  }

  async function buildWorkbook() {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "テスト成績システム";
    workbook.created = new Date();
    // Excelを開いた際に小計・総計の数式を必ず再計算する。
    workbook.calcProperties = { calcMode: "auto", fullCalcOnLoad: true, forceFullCalc: true };
    const maxScore = Number(rows[0].maxScore) || 0;
    const totals = rows.map(row => Number(row.total) || 0);
    const average = totals.reduce((a, b) => a + b, 0) / Math.max(1, totals.length);
    const variance = totals.reduce((sum, value) => sum + Math.pow(value - average, 2), 0) / Math.max(1, totals.length);
    const sd = Math.sqrt(variance);
    const binCount = 10;
    const binWidth = maxScore > 0 ? maxScore / binCount : 1;
    const bins = Array.from({ length: binCount }, (_, i) => ({ low: i * binWidth, high: (i + 1) * binWidth, count: 0 }));
    totals.forEach(score => bins[Math.min(binCount - 1, Math.max(0, Math.floor(score / binWidth)))].count++);
    const questionStats = getMajorStats();
    const ws = workbook.addWorksheet("結果総括表", { views: [{ state: "frozen", ySplit: 4 }] });
    ws.columns = [{ width: 22 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }];
    ws.mergeCells("A1:H1"); ws.getCell("A1").value = "テスト結果総括表"; ws.getCell("A1").font = { bold: true, size: 20, color: { argb: "FFFFFFFF" } }; ws.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } }; ws.getCell("A1").alignment = { horizontal: "center" }; ws.getRow(1).height = 34;
    ws.mergeCells("A2:H2"); ws.getCell("A2").value = "テスト：" + currentTest.name + "　教科：" + (currentTest.subject || "") + "　学年：" + (currentTest.grade || "") + "　クラス：" + (currentTest.class_name || "");
    ws.mergeCells("A3:H3"); ws.getCell("A3").value = "受験者数：" + rows.length + "名　満点：" + maxScore + "点　作成日：" + new Date().toLocaleDateString("ja-JP");
    const metrics = [["受験者数", rows.length], ["平均点", Number(average.toFixed(2))], ["最高点", Math.max(...totals)], ["最低点", Math.min(...totals)], ["標準偏差", Number(sd.toFixed(2))]];
    metrics.forEach((m, i) => { const h = ws.getCell(5, i + 1); h.value = m[0]; h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A91BD" } }; ws.getCell(6, i + 1).value = m[1]; ws.getCell(6, i + 1).font = { bold: true, size: 14 }; });
    ws.getCell("A8").value = "得点分布"; ws.getRow(9).values = ["得点範囲", "人数", "構成比"];
    bins.slice().reverse().forEach((bin, i) => { const r = 10 + i; ws.getCell(r, 1).value = fmt(bin.low) + "～" + fmt(bin.high); ws.getCell(r, 2).value = bin.count; ws.getCell(r, 3).value = bin.count / rows.length; ws.getCell(r, 3).numFmt = "0.0%"; });
    ws.getCell("A22").value = "設問別分析"; ws.getRow(23).values = ["設問", "配点", "平均点", "平均正答率", "最高点", "最低点", "満点者", "0点者"];
    questionStats.forEach((q, i) => { const r = 24 + i; [q.label, q.max, Number(q.average.toFixed(2)), q.rate / 100, q.high, q.low, q.full, q.zero].forEach((v, c) => ws.getCell(r, c + 1).value = v); ws.getCell(r, 4).numFmt = "0.0%"; });
    function chart(title, labels, values, max) {
      const canvas = document.createElement("canvas"); canvas.width = 1100; canvas.height = 430;
      const ctx = canvas.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#20364a"; ctx.font = "bold 28px sans-serif"; ctx.fillText(title, 32, 42);
      const left = 80, top = 85, width = 970, height = 270, cap = Math.max(1, max || Math.max(...values, 1)) * 1.12;
      ctx.strokeStyle = "#d5dde5"; ctx.lineWidth = 2;
      for (let t = 0; t <= 4; t++) { const y = top + height - height * t / 4; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke(); ctx.fillStyle = "#526273"; ctx.font = "15px sans-serif"; ctx.textAlign = "right"; ctx.fillText(String(Math.round(cap * t / 4)), left - 10, y + 5); }
      const slot = width / Math.max(1, values.length), bar = Math.max(4, slot * .65);
      values.forEach((v, i) => { const h = (Number(v) || 0) / cap * height, x = left + slot * i + (slot - bar) / 2; ctx.fillStyle = "#1769aa"; ctx.fillRect(x, top + height - h, bar, h); ctx.fillStyle = "#334155"; ctx.font = "13px sans-serif"; ctx.textAlign = "center"; const label = String(labels[i] || ""); ctx.fillText(label.length > 10 ? label.slice(0, 9) + "…" : label, x + bar / 2, top + height + 23); });
      const b64 = canvas.toDataURL("image/png").split(",")[1], raw = atob(b64), bytes = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i); return bytes;
    }
    const img1 = workbook.addImage({ buffer: chart("得点分布", bins.map(b => fmt(b.low) + "～" + fmt(b.high)), bins.map(b => b.count), Math.max(...bins.map(b => b.count), 1)), extension: "png" });
    ws.addImage(img1, { tl: { col: 4, row: 3 }, ext: { width: 560, height: 220 } });
    const img2 = workbook.addImage({ buffer: chart("設問別平均正答率", questionStats.map(q => q.label), questionStats.map(q => q.rate), 100), extension: "png" });
    ws.addImage(img2, { tl: { col: 4, row: 21 }, ext: { width: 560, height: 220 } });
    const roster = workbook.addWorksheet("個人成績一覧", { views: [{ state: "frozen", ySplit: 1, xSplit: 2 }] });
    const headers = ["順位", "生徒番号", "氏名"].concat(boxes.map((b, i) => b.label || ("設問" + (i + 1)))).concat(["合計点", "満点", "得点率", "全体偏差値", "市区町村偏差値", "学校偏差値"]);
    roster.addRow(headers);
    rows.forEach(row => roster.addRow([row.rank, row.student.student_no, row.student.name].concat(row.questionScores).concat([row.total, row.maxScore, row.percentage / 100, row.standardScoreOverall, row.standardScoreMunicipality, row.standardScoreSchool])));
    roster.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } }; roster.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
    roster.columns = headers.map((h, i) => ({ width: i < 3 ? 18 : 14 }));
    roster.eachRow(row => row.eachCell(cell => { cell.alignment = { vertical: "middle" }; }));
    roster.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
    // 大問ごとの小問得点・小計と、各小計から算出する総計をExcelに出力。
    const hierarchy = workbook.addWorksheet("問題別得点一覧", { views: [{ state: "frozen", ySplit: 1, xSplit: 3 }] });
    const majorGroups = [...new Set(boxes.map(box => Number(box.major_no)).filter(value => Number.isFinite(value) && value > 0))].sort((a,b) => a-b);
    const columns = [];
    majorGroups.forEach(majorNo => {
      boxes.forEach((box,index) => { if (Number(box.major_no) === majorNo) columns.push({ type: "question", index, majorNo, label: box.label || "小問" }); });
      columns.push({ type: "subtotal", majorNo, label: "大問" + majorNo + " 小計" });
    });
    boxes.forEach((box,index) => { if (!(Number(box.major_no) > 0)) columns.push({ type: "question", index, label: box.label || ("設問" + (index+1)) }); });
    const hierarchyHeaders = ["順位","生徒番号","氏名", ...columns.map(column => column.label), "総計（合計点数）"];
    hierarchy.addRow(hierarchyHeaders);
    rows.forEach((row,rowIndex) => {
      const excelRow = rowIndex + 2;
      const values = [row.rank,row.student.student_no || "",row.student.name || ""];
      columns.forEach((column,columnIndex) => {
        if (column.type === "question") values.push(Number(row.questionScores[column.index]) || 0);
        else {
          const refs = columns.map((item,i) => item.type === "question" && item.majorNo === column.majorNo ? hierarchy.getColumn(4+i).letter + excelRow : null).filter(Boolean);
          values.push(refs.length ? { formula: "SUM(" + refs.join(",") + ")" } : 0);
        }
      });
      const totalRefs = columns.map((column,i) => column.type === "subtotal" || (column.type === "question" && !column.majorNo) ? hierarchy.getColumn(4+i).letter + excelRow : null).filter(Boolean);
      values.push({ formula: totalRefs.length ? "SUM(" + totalRefs.join(",") + ")" : "0" });
      hierarchy.addRow(values);
    });
    hierarchy.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    hierarchy.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
    hierarchy.columns = hierarchyHeaders.map((header,index) => ({ width: index < 3 ? 18 : 15 }));
    hierarchy.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };

    const buffer = await workbook.xlsx.writeBuffer();
    return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  async function htmlPdf(element, orientation, pageMargin) {
    // html2pdf/html2canvasの複製DOMでスタイルが引き継がれず白紙になるケースを防ぐ。
    document.body.appendChild(element);
    const previous = {
      position: element.style.position, left: element.style.left, top: element.style.top,
      zIndex: element.style.zIndex, opacity: element.style.opacity,
      visibility: element.style.visibility, display: element.style.display
    };
    try {
      Object.assign(element.style, {
        position: "relative", left: "0", top: "0", zIndex: "2147483647",
        opacity: "1", visibility: "visible", display: "block",
        background: "#ffffff", color: "#111111"
      });
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      await Promise.all(Array.from(element.querySelectorAll("img")).map(img => img.complete ? Promise.resolve() : new Promise(resolve => { img.onload = resolve; img.onerror = resolve; })));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const worker = window.html2pdf().set({
        margin: pageMargin === 0 ? 0 : [8, 8, 9, 8],
        image: { type: "jpeg", quality: 0.97 },
        html2canvas: {
          scale: 2, useCORS: true, backgroundColor: "#ffffff", logging: false,
          scrollX: 0, scrollY: 0,
          onclone: clonedDocument => {
            clonedDocument.documentElement.classList.remove("app-auth-pending");
            clonedDocument.body.style.visibility = "visible";
            clonedDocument.body.style.background = "#ffffff";
            const clonedReport = clonedDocument.querySelector(".school-report, .formal-report");
            if (clonedReport) Object.assign(clonedReport.style, {
              position: "relative", left: "0", top: "0", zIndex: "2147483647",
              opacity: "1", visibility: "visible", display: "block",
              transform: "none", background: "#ffffff", color: "#111111"
            });
          }
        },
        jsPDF: { unit: "mm", format: "a4", orientation: orientation || "portrait" },
        pagebreak: { mode: ["css", "legacy"], avoid: ["tr", ".keep-together"] }
      }).from(element);
      await worker.toCanvas();
      const canvas = await worker.get("canvas");
      if (!canvas || !canvas.width || !canvas.height) throw new Error("成績表の画像を生成できませんでした。");
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let hasInk = false;
      for (let i = 0; i < pixels.length; i += 320) {
        if (pixels[i] < 238 || pixels[i + 1] < 238 || pixels[i + 2] < 238) { hasInk = true; break; }
      }
      if (!hasInk) throw new Error("成績表が白紙として検出されたため、PDF出力を中止しました。");
      return await worker.toPdf().outputPdf("blob");
    } finally {
      Object.assign(element.style, previous);
      element.remove();
    }
  }

  function reportShell(title, subtitle, body, width) {
    const node = document.createElement("article");
    node.className = "formal-report";
    node.style.cssText = "width:" + (width || 794) + "px;min-height:1120px;padding:34px 38px;background:#fff;color:#111;font-family:'Noto Sans JP','Yu Gothic',sans-serif;box-sizing:border-box;";
    node.innerHTML = `<style>
      .formal-report *{box-sizing:border-box}
      .formal-report .report-head{display:flex;justify-content:space-between;align-items:flex-start;min-height:48px;margin-bottom:8px}
      .formal-report .report-date{font-size:10px;text-align:right;flex:1;padding-top:2px}
      .formal-report .report-logo{width:150px;height:38px;object-fit:contain;object-position:right top;margin-left:12px}
      .formal-report h1{text-align:center;font-size:21px;font-weight:800;letter-spacing:2px;margin:8px 0 12px;padding:7px 0;border-bottom:2px solid #222;border-top:1px solid #222}
      .formal-report .meta{font-size:11px;color:#111;margin:8px 0 14px}
      .formal-report table{width:100%;border-collapse:collapse;margin:9px 0 14px;table-layout:auto}
      .formal-report th,.formal-report td{border:1px solid #333;padding:6px 7px;font-size:10.5px;vertical-align:middle}
      .formal-report th{background:#e5f2f7;text-align:center;font-weight:700;white-space:nowrap}
      .formal-report td.num{text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums}
      .formal-report .total{font-size:18px;font-weight:800;text-align:center;background:#edf5f8}
      .formal-report .section{font-size:14px;font-weight:800;margin:18px 0 7px;padding:4px 7px;border-left:4px solid #2786a8;border-bottom:1px solid #9aaeb7}
      .formal-report .footer{font-size:9px;color:#555;text-align:right;margin-top:24px;border-top:1px solid #999;padding-top:6px}
      .formal-report .student-info th{width:16%}
      .formal-report .score-table th{background:#d8edf5}
      .formal-report .note{font-size:9px;color:#555;margin:5px 0}
      .formal-report .recipient{text-align:right;font-size:11px;margin:0 0 12px}
    </style>
    <div class="report-head"><div style="flex:1"></div><div class="report-date">発行日　${new Date().toLocaleDateString("ja-JP")}</div><img class="report-logo" src="${REPORT_LOGO_DATA}" alt="塾ロゴ"></div>
    <h1>${esc(title)}</h1>
    <div class="meta">${esc(subtitle)}</div>${body}
    <div class="footer">成績資料　／　発行日：${new Date().toLocaleDateString("ja-JP")}</div>`;
    return node;
  }

  function buildSummaryReport() {
    return buildTeacherSummaryReport();
  }

  function buildQuestionAnalysis() {
    const body = '<h2 class="section">大問別正答率</h2><table><thead><tr><th>大問</th><th>配点</th><th>平均点</th><th>正答率</th><th>最高点</th><th>最低点</th><th>満点者</th><th>0点者</th></tr></thead><tbody>' + getMajorStats().map(item => '<tr><td>' + esc(item.label) + '</td><td class="num">' + fmt(item.max) + '</td><td class="num">' + item.average.toFixed(2) + '</td><td class="num">' + (item.max > 0 ? item.rate.toFixed(1) + "%" : "—") + '</td><td class="num">' + fmt(item.high) + '</td><td class="num">' + fmt(item.low) + '</td><td class="num">' + item.full + '</td><td class="num">' + item.zero + '</td></tr>').join("") + '</tbody></table>';
    return reportShell("問題別分析", "テスト：" + currentTest.name + "　教科：" + (currentTest.subject || ""), body, 1120);
  }

  function buildMarkingList() {
    const body = '<table><thead><tr><th>順位</th><th>生徒番号</th><th>氏名</th><th>合計点</th><th>満点</th><th>得点率</th><th>偏差値</th><th>答案状態</th></tr></thead><tbody>' + rows.map(row => '<tr><td class="num">' + row.rank + '</td><td>' + esc(row.student.student_no) + '</td><td>' + esc(row.student.name) + '</td><td class="num">' + fmt(row.total) + '</td><td class="num">' + fmt(row.maxScore) + '</td><td class="num">' + Number(row.percentage).toFixed(1) + '%</td><td class="num">' + (row.standardScoreOverall == null ? "—" : fmt(row.standardScoreOverall)) + '</td><td>' + esc(row.answer.status) + '</td></tr>').join("") + '</tbody></table>';
    return reportShell("採点結果一覧", "テスト：" + currentTest.name + "　教科：" + (currentTest.subject || "") + "　対象：" + rows.length + "名", body, 1120);
  }

  async function buildStudentReport(row, notification) {
    const student = row.student || {};
    const issued = new Date().toLocaleDateString("ja-JP");
    const dateText = currentTest.test_date || currentTest.exam_date || (currentTest.created_at ? new Date(currentTest.created_at).toLocaleDateString("ja-JP") : "—");
    const average = rows.length ? rows.reduce((sum, item) => sum + Number(item.total || 0), 0) / rows.length : 0;
    const sorted = rows.slice().sort((a,b) => Number(b.total||0)-Number(a.total||0));
    const rank = sorted.findIndex(item => item.student?.id === student.id) + 1;
    const distribution = Array.from({length:10},(_,i)=>({low:i*Number(row.maxScore||1)/10,high:(i+1)*Number(row.maxScore||1)/10,count:0}));
    rows.forEach(item=>{const value=Math.max(0,Number(item.total)||0);const index=Math.min(9,Math.max(0,Math.floor(value/Math.max(1,Number(row.maxScore)||1)*10)));distribution[index].count++;});
    const peak = Math.max(1,...distribution.map(item=>item.count));
    const distributionRows = distribution.slice().reverse().map((item,index)=>{
      const actualIndex=9-index;
      const mine=Math.min(9,Math.max(0,Math.floor((Number(row.total)||0)/Math.max(1,Number(row.maxScore)||1)*10)));
      const bar=Math.round(item.count/peak*100);
      return '<tr><td class="range">'+fmt(item.low)+' ～ '+fmt(item.high)+'</td><td class="num">'+item.count+'人</td><td class="bar-cell"><span class="bar" style="width:'+bar+'%"></span></td><td class="mine">'+(actualIndex===mine?'★':'')+'</td></tr>';
    }).join("");
    const logo = '<div class="school-logo-empty" aria-hidden="true"></div>';
    const questionRows = boxes.map((box,i)=>{
      const score=Number(row.questionScores[i])||0, max=n(box.points);
      return '<tr><td class="left">'+esc(box.label||("設問"+(i+1)))+'</td><td class="num">'+fmt(max)+'</td><td class="num">'+fmt(score)+'</td><td class="num">'+(max>0?(score/max*100).toFixed(1)+"%":"—")+'</td></tr>';
    }).join("");
    const body = `
      <div class="topline"><span class="issued">${issued} 発行</span><div class="brand-stack">${logo}<div class="test-name-under-logo">${esc(currentTest.name||"—")}</div></div></div>
      <table class="student-head"><colgroup><col style="width:19%"><col style="width:16%"><col style="width:12%"><col style="width:27%"><col style="width:9%"><col style="width:17%"></colgroup>
        <tr><th>教場</th><th>学年</th><th>クラス</th><th>氏名</th><th>性別</th><th>在学校</th></tr>
        <tr><td>${esc(student.branch_name||student.school_branch||"—")}</td><td>${esc(student.grade||currentTest.grade||"—")}</td><td>${esc(student.class_name||currentTest.class_name||"—")}</td><td class="student-name">${esc(student.name||"—")}さん</td><td>${esc(student.gender||"—")}</td><td>${esc(student.school_name||"—")}</td></tr>
      </table>
      <table class="test-info"><tr><th>実施日</th><td>${esc(dateText)}</td><th>学年・クラス</th><td>${esc(currentTest.grade||"—")}　${esc(currentTest.class_name||"")}</td></tr></table>
      <div class="section-title">●今回の成績</div>
      <table class="score-table"><thead><tr><th>科目</th><th>配点</th><th>得点</th><th>受験者平均点</th><th>偏差値</th><th>順位／受験者数</th></tr></thead>
      <tbody><tr><td>${esc(currentTest.subject||"—")}</td><td>${fmt(row.maxScore)}</td><td>${fmt(row.total)}</td><td>${fmt(average)}</td><td>${row.standardScoreOverall==null?"—":fmt(row.standardScoreOverall)}</td><td>${rank||row.rank}／${rows.length}</td></tr>
        <tr class="total-row"><th>総合計</th><th>${fmt(row.maxScore)}</th><th>${fmt(row.total)}</th><td>${fmt(average)}</td><td>${row.standardScoreOverall==null?"—":fmt(row.standardScoreOverall)}</td><td>${rank||row.rank}／${rows.length}</td></tr>
      </tbody></table>
      <div class="section-title">●度数分布表　<span>（あなたの得点の位置を★で表示しています）</span></div>
      <table class="distribution"><thead><tr><th>得点帯</th><th>人数</th><th>人数の割合（最大人数を100%）</th><th>本人</th></tr></thead><tbody>${distributionRows}</tbody></table>
      <div class="distribution-scale"><span>0%</span><span>10%</span><span>20%</span><span>30%</span><span>40%</span><span>50%</span><span>60%</span><span>70%</span><span>80%</span><span>90%</span><span>100%</span></div>
      <div class="history-title">◆あなたの過去の成績推移（偏差値）◆</div>
      <table class="history"><thead><tr><th>実施日</th><th>テスト名称</th><th>教科</th><th>得点</th><th>偏差値</th><th>順位／人数</th></tr></thead>
      <tbody><tr><td colspan="6">過去の確定成績はありません</td></tr></tbody></table>
    `;
    const node = document.createElement("article");
    node.className = "school-report";
    node.style.cssText = "width:794px;padding:0 18px 8px;background:#fff;color:#111;font-family:'Noto Sans JP','Noto Sans CJK JP','Yu Gothic','Meiryo',sans-serif;box-sizing:border-box;";
    node.innerHTML = `<style>
      .school-report *{box-sizing:border-box;font-family:"Noto Sans JP","Noto Sans CJK JP","Yu Gothic","Meiryo",sans-serif!important}
      .school-report .topline{min-height:54px;display:flex;justify-content:space-between;align-items:flex-start;margin:0 0 3px;font-size:10px}
      .school-report .issued{padding-top:2px}
      .school-report .brand-stack{width:190px;display:flex;flex-direction:column;align-items:flex-end;gap:1px}
      .school-report .school-logo{display:block;width:120px;height:30px;object-fit:contain;object-position:right top}
      .school-report .school-logo-empty{width:120px;height:30px}
      .school-report .test-name-under-logo{width:100%;text-align:right;font-size:10px;font-weight:700;line-height:1.15;color:#111}
      .school-report table{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 7px}
      .school-report th,.school-report td{border:1px solid #222;padding:3px 4px;font-size:9.2px;line-height:1.25;vertical-align:middle}
      .school-report th{background:#55b8d4;text-align:center;font-weight:700;white-space:nowrap}
      .school-report .student-head{text-align:center}
      .school-report .student-head td{text-align:center;height:25px}
      .school-report .student-name{font-weight:700}
      .school-report .test-info{margin-top:2px}
      .school-report .test-info th{width:15%;text-align:center}
      .school-report .test-info td{font-weight:700;font-size:10px}
      .school-report .section-title{font-size:12px;font-weight:800;margin:5px 0 3px}
      .school-report .section-title span{font-size:9px;font-weight:400}
      .school-report .score-table{margin-bottom:7px}
      .school-report .score-table th,.school-report .score-table td{text-align:center}
      .school-report .score-table th:first-child{width:24%}
      .school-report .score-table .total-row th,.school-report .score-table .total-row td{font-weight:800;background:#e8f5f9}
      .school-report td.num{text-align:center;font-variant-numeric:tabular-nums}
      .school-report td.left{text-align:left}
      .school-report .distribution{width:100%;margin-bottom:7px}
      .school-report .distribution th{font-size:8.5px}
      .school-report .distribution td{height:15px;padding:1px 4px}
      .school-report .distribution .range{width:22%;text-align:center}
      .school-report .distribution .bar-cell{width:48%;background-image:linear-gradient(to right,#c7cdd3 1px,transparent 1px);background-size:10% 100%}
      .school-report .bar{display:block;height:8px;background:#1644cf}
      .school-report .distribution .mine{color:#111;font-weight:700}
      .school-report .distribution-scale{display:flex;justify-content:space-between;font-size:6px;color:#667085;margin:-5px 8% 5px 28%;white-space:nowrap}
      .school-report .distribution .mine{width:8%;text-align:center;color:#d00000;font-weight:800}
      .school-report .history-title{text-align:center;font-weight:800;font-size:11px;margin:7px 0 3px}
      .school-report .history th{font-size:8.5px}
      .school-report .history td{text-align:center;height:18px}
      .school-report,.school-report table,.school-report th,.school-report td,.school-report div,.school-report span{font-family:"Noto Sans JP","Noto Sans CJK JP","Yu Gothic","Meiryo",sans-serif!important}
    </style>${body}`;
    return node;
  }

  async function buildMarkedAnswerPdf(row, layoutBoxes, templatePages) {
    const answerId = row.answer.id;
    const [pageResult, regionResult, markResult, scoreResult] = await Promise.all([
      DB.from("answer_sheet_pages").select("id,answer_sheet_id,page_no,file_path,file_type,original_name,width_px,height_px").eq("answer_sheet_id", answerId).order("page_no", { ascending: true }),
      DB.from("answer_regions").select("id,answer_sheet_id,layout_box_id,page_no,image_path,x,y,width,height").eq("answer_sheet_id", answerId),
      DB.from("mark_objects").select("id,answer_sheet_id,layout_box_id,question_id,object_type,text_value,color,font_size,font_family,stroke_width,x,y,width,height,points,created_at").eq("answer_sheet_id", answerId).order("created_at", { ascending: true }),
      DB.from("canonical_answer_scores").select("answer_sheet_id,layout_box_id,question_id,score,status").eq("answer_sheet_id", answerId).eq("status", "marked").order("layout_box_id", { ascending: true })
    ]);
    for (const result of [pageResult, regionResult, markResult, scoreResult]) if (result.error) throw result.error;
    const pages = pageResult.data || [], regions = regionResult.data || [], marks = markResult.data || [], answerScores = scoreResult.data || [];
    if (!pages.length) throw new Error((row.student.name || "生徒") + "の答案ページがありません。");
    const JsPDF = window.jspdf.jsPDF;
    let pdf = null;
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      if (!page.file_path) throw new Error("答案ページの保存先がありません：" + page.page_no);
      const downloaded = await DB.storage.from("test-files").download(page.file_path);
      if (downloaded.error || !downloaded.data) throw new Error("答案画像を取得できません：" + (downloaded.error?.message || page.page_no));
      const objectUrl = URL.createObjectURL(downloaded.data);
      let image;
      try { image = await loadImage(objectUrl); } finally { URL.revokeObjectURL(objectUrl); }
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const pageRegions = regions.filter(region => Number(region.page_no) === Number(page.page_no));
      const regionByBox = new Map(pageRegions.map(region => [region.layout_box_id, region]));
      const template = templatePages.get(Number(page.page_no));
      (layoutBoxes || []).filter(box => Number(box.page_no) === Number(page.page_no)).forEach(box => {
        if (regionByBox.has(box.id)) return;
        const tw = Number(template?.width_px) || Number(page.width_px) || image.naturalWidth;
        const th = Number(template?.height_px) || Number(page.height_px) || image.naturalHeight;
        const rect = mapRectToImage(box, tw, th, image.naturalWidth, image.naturalHeight);
        regionByBox.set(box.id, { layout_box_id: box.id, page_no: page.page_no, x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      });
      regionByBox.forEach(region => {
        marks.filter(mark => mark.layout_box_id === region.layout_box_id).forEach(mark => drawMark(ctx, mark, region));
        const score = answerScores.find(item => item.layout_box_id === region.layout_box_id);
        if (score) drawScore(ctx, score, region);
      });
      const orientation = canvas.width >= canvas.height ? "landscape" : "portrait";
      if (!pdf) pdf = new JsPDF({ orientation, unit: "px", format: [canvas.width, canvas.height], compress: true });
      else pdf.addPage([canvas.width, canvas.height], orientation);
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.94), "JPEG", 0, 0, canvas.width, canvas.height, undefined, "FAST");
    }
    return pdf.output("blob");
  }

  function mapRectToImage(rect, templateWidth, templateHeight, imageWidth, imageHeight) {
    const x = Number(rect.x), y = Number(rect.y), width = Number(rect.width), height = Number(rect.height);
    if (![x, y, width, height, templateWidth, templateHeight, imageWidth, imageHeight].every(Number.isFinite) || templateWidth <= 0 || templateHeight <= 0) {
      throw new Error("答案枠の座標またはページ寸法が不正です。");
    }
    const direct = Math.abs(Math.log((imageWidth / imageHeight) / (templateWidth / templateHeight)));
    const rotated = Math.abs(Math.log((imageWidth / imageHeight) / (templateHeight / templateWidth)));
    if (rotated + 0.015 < direct) {
      const sx = imageWidth / templateHeight, sy = imageHeight / templateWidth;
      return { x: (templateHeight - y - height) * sx, y: x * sy, width: height * sx, height: width * sy };
    }
    const sx = imageWidth / templateWidth, sy = imageHeight / templateHeight;
    return { x: x * sx, y: y * sy, width: width * sx, height: height * sy };
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("答案画像を読み込めませんでした。"));
      image.src = src;
    });
  }

  function drawMark(ctx, mark, region) {
    const rawX = Number(mark.x) || 0;
    const rawY = Number(mark.y) || 0;
    const rawWidth = Number(mark.width) || Number(mark.font_size) || 50;
    const rawHeight = Number(mark.height) || rawWidth;
    const normalized = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1 && rawWidth > 0 && rawWidth <= 1.5;
    const x = (Number(region.x) || 0) + (normalized ? rawX * Number(region.width || 0) : rawX);
    const y = (Number(region.y) || 0) + (normalized ? rawY * Number(region.height || 0) : rawY);
    const width = normalized ? rawWidth * Number(region.width || 0) : rawWidth;
    const height = normalized ? rawHeight * Number(region.height || 0) : rawHeight;
    const color = mark.color || "#d00000";
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = normalized ? Math.max(2, width * 0.07) : (Number(mark.stroke_width) || 4);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (mark.object_type === "circle") {
      ctx.beginPath(); ctx.arc(x, y, Math.max(5, width / 2), 0, Math.PI * 2); ctx.stroke();
    } else if (mark.object_type === "x") {
      ctx.beginPath(); ctx.moveTo(x - width / 2, y - height / 2); ctx.lineTo(x + width / 2, y + height / 2); ctx.moveTo(x + width / 2, y - height / 2); ctx.lineTo(x - width / 2, y + height / 2); ctx.stroke();
    } else if (mark.object_type === "triangle") {
      ctx.beginPath(); ctx.moveTo(x, y - height / 2); ctx.lineTo(x - width / 2, y + height / 2); ctx.lineTo(x + width / 2, y + height / 2); ctx.closePath(); ctx.stroke();
    } else if (mark.object_type === "double_circle" || mark.object_type === "text") {
      const fontSize = normalized ? Math.max(14, width * 0.85) : (Number(mark.font_size) || 42);
      ctx.font = "bold " + fontSize + "px " + (mark.font_family || "sans-serif");
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(mark.object_type === "double_circle" ? "◎" : (mark.text_value || ""), x, y);
    } else if (mark.object_type === "pen") {
      let points = mark.points;
      if (typeof points === "string") { try { points = JSON.parse(points); } catch (_) { points = []; } }
      if (Array.isArray(points) && points.length > 1) {
        const pointNormalized = points.every(point => Number(point.x) >= 0 && Number(point.x) <= 1 && Number(point.y) >= 0 && Number(point.y) <= 1);
        ctx.beginPath();
        points.forEach((point, index) => {
          const px = (Number(region.x) || 0) + (pointNormalized ? Number(point.x) * Number(region.width || 0) : Number(point.x || 0));
          const py = (Number(region.y) || 0) + (pointNormalized ? Number(point.y) * Number(region.height || 0) : Number(point.y || 0));
          if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        if (pointNormalized) ctx.lineWidth = Math.max(2, Number(region.width || 0) * (Number(mark.stroke_width) || 3) / 500);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawScore(ctx, score, region) {
    const width = Math.max(1, Number(region.width) || 100);
    const height = Math.max(1, Number(region.height) || 50);
    const x = (Number(region.x) || 0) + width / 2;
    const y = (Number(region.y) || 0) + height / 2;
    const size = Math.max(10, Math.min(42, height * 0.38, width * 0.38));
    ctx.save();
    ctx.fillStyle = "#d00000";
    ctx.font = "bold " + size + "px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(Number(score.score) || 0), x, y, width * 0.9);
    ctx.restore();
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
})();
