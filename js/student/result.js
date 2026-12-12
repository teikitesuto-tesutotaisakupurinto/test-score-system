
"use strict";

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


  async function downloadStudentReportPdf() {
    const button = document.getElementById("downloadPdfButton");
    if (!test || !student || test.student_report_download_enabled === false) return;
    if (button) { button.disabled = true; button.textContent = "成績表を準備しています..."; }
    let frame = null;
    try {
      if (!multiSubjectReport) await loadMultiSubjectReport();
      await loadReportSupplementalData();
      if (!multiSubjectReport || !multiSubjectReport.overall) throw new Error("成績データを取得できませんでした。");

      const report = buildStudentReportElement();
      const css = [
        "@page{size:A4 portrait;margin:0}",
        "html,body{margin:0!important;padding:0!important;width:210mm;height:297mm;background:#fff;color:#111}",
        "body{font-family:'Noto Sans JP','Yu Gothic',Meiryo,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
        ".formal-student-report{width:210mm;height:297mm;padding:8mm 8mm 7mm;overflow:hidden;box-sizing:border-box;background:#fff;color:#111}",
        ".formal-student-report *{box-sizing:border-box}",
        ".report-issued{text-align:right;font-size:9px;height:6mm}",
        ".report-identity{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 3mm}",
        ".report-identity th{background:#56b8d6;border:1px solid #333;font-size:9px;font-weight:700;padding:1.3mm .5mm;text-align:center}",
        ".report-identity td{border:1px solid #333;font-size:10px;padding:2mm .6mm;text-align:center;height:10mm}",
        ".report-test-name{font-size:13px;font-weight:700;margin:2mm 0 1mm;padding-left:5mm}",
        ".report-test-date{font-size:10px;font-weight:600;margin:0 0 3mm 5mm;border-bottom:1px solid #333;width:75%;padding-bottom:1mm}",
        ".report-section-title{font-size:11px;font-weight:800;margin:2.5mm 0 1.5mm;padding-left:1mm}",
        ".report-main-table{width:88%;margin:0 auto 2mm;border-collapse:collapse;table-layout:fixed}",
        ".report-main-table th{background:#56b8d6;border:1px solid #333;font-size:8.5px;padding:1.3mm .4mm;text-align:center}",
        ".report-main-table td{border:1px solid #333;font-size:9px;padding:1.4mm .6mm;text-align:center;height:6mm}",
        ".report-main-table .total-row td{font-weight:800;background:#f1f5f7}",
        ".report-distribution-grid{display:grid;grid-template-columns:1fr 1fr;gap:3mm 5mm;margin:0 5mm}",
        ".report-distribution{break-inside:avoid;min-width:0}",
        ".report-distribution-title{font-size:9px;font-weight:800;margin:0 0 .8mm}",
        ".report-dist-table{width:100%;border-collapse:collapse;table-layout:fixed}",
        ".report-dist-table th{background:#56b8d6;border:1px solid #333;font-size:7px;padding:.5mm .3mm;text-align:center}",
        ".report-dist-table td{border:1px solid #555;font-size:7px;padding:.35mm .5mm;height:3.7mm;text-align:center;line-height:1.1}",
        ".report-dist-table .range{width:25%}.report-dist-table .count{width:13%}.report-dist-table .bar-cell{width:62%;text-align:left}",
        ".report-bar-track{height:2.2mm;width:100%;position:relative;background:repeating-linear-gradient(to right,transparent 0,transparent calc(20% - .3px),#aab2b9 calc(20% - .3px),#aab2b9 20%);border-left:1px solid #333}",
        ".report-bar{height:1.7mm;background:#1644cf;display:block;min-width:0}",
        ".report-star{color:#d11b22;font-weight:900;margin-left:1mm;font-size:8px}",
        ".report-history-title{text-align:center;font-size:11px;font-weight:800;margin:3mm 0 1.5mm}",
        ".report-history-table{width:100%;border-collapse:collapse;table-layout:fixed}",
        ".report-history-table th{background:#56b8d6;border:1px solid #333;font-size:7.5px;padding:1.2mm .3mm;text-align:center}",
        ".report-history-table td{border:1px solid #333;font-size:7.5px;padding:1mm .3mm;text-align:center;height:6mm;overflow-wrap:anywhere}",
        ".report-history-table .history-name{text-align:left;padding-left:1mm}",
        ".report-history-empty td{height:7mm}",
        ".report-footnote{font-size:7px;margin-top:2mm;color:#333}"
      ].join("");
      frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;opacity:0;pointer-events:none";
      document.body.appendChild(frame);
      const doc = frame.contentDocument;
      doc.open();
      doc.write("<!doctype html><html lang='ja'><head><meta charset='utf-8'><title>成績表</title><style>" + css + "</style></head><body>" + report.outerHTML + "</body></html>");
      doc.close();
      if (doc.fonts && doc.fonts.ready) await doc.fonts.ready;
      await new Promise(resolve => setTimeout(resolve, 150));
      frame.contentWindow.focus();
      frame.contentWindow.print();
      const cleanup = () => { frame?.remove(); frame = null; window.removeEventListener("focus", onPrintReturn); };
      const onPrintReturn = () => setTimeout(cleanup, 300);
      window.addEventListener("focus", onPrintReturn, { once: true });
      frame.contentWindow.addEventListener("afterprint", cleanup, { once: true });
      setTimeout(cleanup, 60000);
    } catch (error) {
      console.error("student report print:", error);
      showError(error?.message || "成績表PDFを作成できませんでした。");
      frame?.remove();
    } finally {
      if (button) { button.disabled = false; button.textContent = "成績表PDF"; }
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
        const star = ownBucket === n ? "<span class='report-star'>★</span>" : "";
        return "<tr><td class='range'>" + lo + " ～ " + hi + "</td><td class='count'>" + count + star + "</td><td class='bar-cell'><div class='report-bar-track'><i class='report-bar' style='width:" + (count / peak * 100) + "%'></i></div></td></tr>";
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
    const identity = [
      ["教場",""],["学年",student.grade || test.grade || ""],["クラス",student.class_name || test.class_name || ""],
      ["氏名",student.name || ""],["性別",""],["在学校",student.school_name || ""]
    ];
    const identityHtml = identity.map(item => "<th>" + safe(item[0]) + "</th>").join("");
    const identityValues = identity.map(item => "<td>" + safe(item[1]) + "</td>").join("");
    report.innerHTML =
      "<div class='report-issued'>" + date(new Date().toISOString()) + "　</div>" +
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
      "<th>総合</th><th style='width:13%'>位 / 人中</th></tr></thead><tbody>" + historyRows.join("") + "</tbody></table>" +
      "<div class='report-footnote'>※過去に成績が公開されたテストのみ掲載しています。比較対象がない場合は空欄です。</div>";
    return report;
  }

  async function downloadStudentReportCsv() {
    const button = document.getElementById("downloadCsvButton");
    if (!test || !student) {
      showError("生徒情報またはテスト情報を取得できていません。ページを再読み込みしてください。");
      return;
    }
    if (button) {
      button.disabled = true;
      button.textContent = "CSVを作成しています...";
    }
    let objectUrl = null;
    try {
      if (!multiSubjectReport) await loadMultiSubjectReport();
      const report = multiSubjectReport;
      if (!report?.overall) throw new Error("成績データを取得できませんでした。");
      const info = report.test || test || {};
      // 本人の情報と集計値のみを出力し、他の生徒の氏名・生徒番号・個人別得点は含めない。
      const rows = [
        ["テスト名", info.name || ""],
        ["実施日", info.test_date || ""],
        ["学年", student.grade || info.grade || ""],
        ["クラス", student.class_name || info.class_name || ""],
        ["氏名", student.name || ""],
        [],
        ["教科", "得点", "満点", "受験者平均点", "偏差値", "本人順位", "受験者数"],
        ...(report.subjects || []).map(row => [
          row.subject_name, row.score, row.max_score, row.average_score,
          row.standard_score, row.student_rank, row.examinee_count
        ]),
        [
          "総合", report.overall.score, report.overall.max_score,
          report.overall.average_score, report.overall.standard_score,
          report.overall.student_rank, report.overall.examinee_count
        ],
        [],
        ["注記", "このCSVには本人以外の氏名・生徒番号・個人別得点は含まれていません。"]
      ];
      const csvText = "\uFEFF" + rows.map(row =>
        row.map(value => '"' + String(value ?? "").replace(/"/g, '""') + '"').join(",")
      ).join("\r\n");
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
      objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeName = String(info.name || "成績表").replace(/[\\/:*?"<>|]/g, "_");
      link.href = objectUrl;
      link.download = safeName + "_本人用成績表.csv";
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      // ChromeOS/Chromebookでダウンロード開始前にURLが失効しないよう遅延解放する。
      window.setTimeout(() => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }, 2000);
      objectUrl = null;
    } catch (error) {
      console.error("student report csv:", error);
      showError(error?.message || "成績表CSVを作成できませんでした。");
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (button) {
        button.disabled = false;
        button.textContent = "成績表CSV";
      }
    }
  }

  function buildStudentReportElement() {
    const report = document.createElement("article");
    report.className = "formal-student-report";
    report.style.cssText = "display:block;width:794px;min-width:794px;max-width:794px;height:1123px;min-height:1123px;max-height:1123px;padding:34px 38px;background:#fff;color:#111;font-family:'Noto Sans JP',Arial,sans-serif;box-sizing:border-box;overflow:hidden;";
    const safe = value => escapeHtml(value == null || value === "" ? "—" : value);
    const fmt = value => formatNumber(value);
    const date = value => {
      if (!value) return "—";
      const raw = String(value);
      const match = raw.match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})/);
      if (match) return match[1] + "年" + Number(match[2]) + "月" + Number(match[3]) + "日";
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleDateString("ja-JP");
    };
    const overall = multiSubjectReport?.overall || {};
    const subjectList = Array.isArray(multiSubjectReport?.subjects) ? multiSubjectReport.subjects : [];
    const total = Number(overall.score ?? 0);
    const max = Number(overall.max_score ?? test.max_score ?? 0);
    const rate = max > 0 ? total / max * 100 : 0;
    const rank = overall.student_rank == null ? "—" : fmt(overall.student_rank) + " / " + fmt(overall.examinee_count);
    const answerBoxes = boxes.filter(box => {
      const role = String(box.box_role || "answer").trim();
      const label = String(box.label || "").trim();
      return ["answer", "minor"].includes(role) && !["QR", "氏名", "生徒番号", "小計", "合計"].includes(label);
    });
    const scoreMap = new Map(scores.map(row => [row.layout_box_id, Number(row.score) || 0]));
    const subjectRows = subjectList.map(row => `
      <tr><td class="subject">${safe(row.subject_name)}</td><td>${fmt(row.max_score)}</td><td class="score">${fmt(row.score)}</td><td>${fmt(row.average_score)}</td><td>${fmt(row.standard_score)}</td><td>${row.student_rank == null ? "—" : fmt(row.student_rank) + " / " + fmt(row.examinee_count)}</td></tr>
    `).join("");
    const questionRows = answerBoxes.map((box, index) => {
      const points = readBoxPoints(box.points);
      const score = scoreMap.get(box.id) ?? 0;
      const percent = points > 0 ? Math.max(0, Math.min(100, score / points * 100)) : 0;
      return `<tr><td>${safe(box.label || "設問" + (index + 1))}</td><td>${fmt(points)}</td><td>${fmt(score)}</td><td><div class="bar"><i style="width:${percent}%"></i></div></td></tr>`;
    }).join("");
    const school = student.school_name || student.municipality || "—";
    const comparison = document.getElementById("previousComparison");
    const trendText = comparison?.innerText?.trim() || "比較できる過去の公開テストはありません。";
    report.innerHTML = `
      <style>
        .formal-student-report,.formal-student-report *{box-sizing:border-box}
        .formal-student-report{width:794px!important;min-width:794px!important;max-width:794px!important;height:1123px!important;overflow:hidden!important;background:#fff;color:#111;font-family:"Noto Sans JP",Arial,sans-serif}
        .formal-student-report .top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #174f78;padding-bottom:9px;margin-bottom:15px}
        .formal-student-report .title{font-size:27px;font-weight:800;color:#174f78;letter-spacing:.12em}
        .formal-student-report .date{font-size:10px;color:#475467}
        .formal-student-report .identity{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 15px}
        .formal-student-report .identity th{background:#56b8d6;font-size:11px;padding:7px 4px;border:1px solid #202a33}
        .formal-student-report .identity td{font-size:12px;text-align:center;padding:9px 4px;border:1px solid #202a33}
        .formal-student-report .testname{font-size:15px;font-weight:800;margin:7px 0 4px}
        .formal-student-report .testdate{font-size:11px;margin:0 0 15px;color:#344054}
        .formal-student-report h2{font-size:14px;margin:15px 0 7px;padding:5px 8px;border-left:5px solid #174f78;background:#edf5fa}
        .formal-student-report table.data{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 10px}
        .formal-student-report table.data th{background:#56b8d6;font-size:9.5px;padding:7px 3px;border:1px solid #202a33;text-align:center;overflow-wrap:anywhere}
        .formal-student-report table.data td{font-size:10px;padding:7px 4px;border:1px solid #667085;text-align:center;overflow-wrap:anywhere}
        .formal-student-report table.data td.subject,.formal-student-report table.data td:first-child{text-align:left}
        .formal-student-report tr.total td{font-weight:800;background:#f0f5f8}
        .formal-student-report .cards{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:8px 0 13px}
        .formal-student-report .card{border:1px solid #c7d2df;padding:8px;text-align:center;min-height:62px}
        .formal-student-report .card label{display:block;font-size:9px;color:#475467;margin-bottom:5px}
        .formal-student-report .card strong{font-size:17px;color:#173f72}
        .formal-student-report .bar{height:9px;border:1px solid #aab4bf;background:#f2f4f7;width:100%}
        .formal-student-report .bar i{display:block;height:100%;background:#2876ad}
        .formal-student-report .note{font-size:9px;color:#475467;margin-top:13px;border-top:1px solid #c7d2df;padding-top:7px}
        .formal-student-report .empty{font-size:10px;color:#667085;padding:8px;border:1px dashed #c7d2df}
      </style>
      <div class="top"><div class="title">成績表</div><div class="date">発行日　${date(new Date().toISOString())}</div></div>
      <table class="identity"><thead><tr><th>学年</th><th>クラス</th><th>氏名</th><th>学校</th></tr></thead><tbody><tr><td>${safe(student.grade || test.grade)}</td><td>${safe(student.class_name || test.class_name)}</td><td>${safe(student.name || "生徒")}</td><td>${safe(school)}</td></tr></tbody></table>
      <div class="testname">${safe(test.name)}</div>
      <div class="testdate">実施日　${date(test.test_date)}　／　教科　${safe(test.subject)}</div>
      <h2>今回の成績</h2>
      <div class="cards">
        <div class="card"><label>総合得点</label><strong>${fmt(total)} / ${fmt(max)}</strong></div>
        <div class="card"><label>得点率</label><strong>${fmt(rate)}%</strong></div>
        <div class="card"><label>偏差値</label><strong>${overall.standard_score == null ? "—" : fmt(overall.standard_score)}</strong></div>
        <div class="card"><label>順位 / 受験者数</label><strong>${rank}</strong></div>
      </div>
      <table class="data"><thead><tr><th style="width:18%">教科</th><th style="width:12%">配点</th><th style="width:12%">得点</th><th style="width:20%">受験者平均点</th><th style="width:14%">偏差値</th><th style="width:24%">順位 / 受験者数</th></tr></thead><tbody>${subjectRows || '<tr><td colspan="6">教科別データはありません。</td></tr>'}<tr class="total"><td>総合</td><td>${fmt(max)}</td><td>${fmt(total)}</td><td>${fmt(overall.average_score)}</td><td>${overall.standard_score == null ? "—" : fmt(overall.standard_score)}</td><td>${rank}</td></tr></tbody></table>
      <h2>設問別得点</h2>
      <table class="data"><thead><tr><th style="width:30%">設問</th><th style="width:15%">配点</th><th style="width:15%">得点</th><th style="width:40%">得点率</th></tr></thead><tbody>${questionRows || '<tr><td colspan="4">設問別データはありません。</td></tr>'}</tbody></table>
      <h2>成績推移</h2>
      <table class="data"><thead><tr><th style="width:38%">テスト名称</th><th style="width:22%">実施日</th><th style="width:20%">得点</th><th style="width:20%">偏差値</th></tr></thead><tbody><tr><td>${safe(test.name)}</td><td>${date(test.test_date)}</td><td>${fmt(total)} / ${fmt(max)}</td><td>${overall.standard_score == null ? "—" : fmt(overall.standard_score)}</td></tr><tr><td colspan="4">${safe(trendText)}</td></tr></tbody></table>
      <div class="note">※この成績表は本人の成績情報のみを掲載しています。得点・偏差値等は公開された採点結果に基づきます。</div>
    `;
    return report;
  }

  async function initialize() {

    try {

      const auth =
        await requireStudent();


      if (!auth) {

        return;

      }


      student =
        auth.student;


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
      document.getElementById("downloadCsvButton")?.addEventListener("click", downloadStudentReportCsv);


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


    } catch (error) {

      console.error(
        "student result:",
        error
      );


      showError(
        error.message ||
        "成績を表示できませんでした。"
      );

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
      student_report_download_enabled: true
    };

    // ダウンロード許可は、直接取得できる場合のみ設定値で上書きする。
    const { data: testRecord, error: testError } = await supabaseClient
      .from("tests")
      .select("id,name,subject,grade,class_name,test_date,max_score,results_published,results_published_at,student_report_download_enabled")
      .eq("id", testId)
      .eq("results_published", true)
      .maybeSingle();
    if (!testError && testRecord) test = { ...test, ...testRecord };

    const reportDownloadButton = document.getElementById("downloadPdfButton");
    if (reportDownloadButton) {
      reportDownloadButton.hidden = test.student_report_download_enabled === false;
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

    const {
      data,
      error
    } =
      await supabaseClient
        .from(
          "answer_sheets"
        )
        .select(
          `
          id,
          test_id,
          student_id,
          subject_id,
          status,
          created_at
          `
        )
        .eq(
          "test_id",
          testId
        )
        .eq(
          "student_id",
          student.id
        )
        .eq(
          "status",
          "published"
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
      showNoResult();
      return;
    }


    answer =
      data;


    // 答案ページの取得を最優先にする。採点記号・得点・枠情報の取得失敗で
    // 元答案そのものが非表示にならないよう、補助データは個別に読み込む。
    await loadPages();
    await loadAnswerRegions();

    const optionalLoads = [
      ["scores", loadScores],
      ["marks", loadMarks],
      ["boxes", loadBoxes]
    ];
    for (const [label, loader] of optionalLoads) {
      try {
        await loader();
      } catch (loadError) {
        console.warn("student answer optional data (" + label + "):", loadError);
        if (label === "scores") scores = [];
        if (label === "marks") marks = [];
        if (label === "boxes") boxes = [];
      }
    }

    renderSummary();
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
      .from("test_pages")
      .select("page_no,width_px,height_px")
      .eq("test_id", answer.test_id);

    if (sourcePageError) throw sourcePageError;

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


    boxes = (data || []).filter(box => {
        const type = String(box.box_type || "answer").trim().toLowerCase();
        const role = String(box.box_role || "answer").trim().toLowerCase();
        return type === "answer" && ["answer", "minor", "subtotal", "total"].includes(role);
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

  /* =======================================================
     QUESTION RESULTS
  ======================================================= */

  function renderQuestionResults() {

    // 個別解答欄ごとの得点一覧は生徒画面に出さない。
    // 得点の画像表示は小計枠・総点枠の内側だけに限定する。
    const container = document.getElementById("questionResults");
    if (container) container.replaceChildren();
    const card = document.getElementById("questionResultsCard");
    if (card) card.style.display = "none";
    return;

    if (!container) {

      return;

    }


    if (!boxes.length) {

      container.innerHTML = `

        <div class="empty-state">
          設問別結果はありません。
        </div>

      `;

      return;

    }


    container.innerHTML = `

      <table
        style="
          width:100%;
          border-collapse:collapse;
        "
      >

        <thead>

          <tr>

            <th
              style="
                padding:8px;
                border-bottom:1px solid #ddd;
                text-align:left;
              "
            >
              設問
            </th>

            <th
              style="
                padding:8px;
                border-bottom:1px solid #ddd;
                text-align:right;
              "
            >
              得点
            </th>

            <th
              style="
                padding:8px;
                border-bottom:1px solid #ddd;
                text-align:right;
              "
            >
              配点
            </th>

          </tr>

        </thead>


        <tbody>

          ${
            boxes
              .map(
                (
                  box,
                  index
                ) => {

                  const score =
                    findScore(
                      box.id
                    );


                  return `

                    <tr>

                      <td
                        style="
                          padding:8px;
                          border-bottom:1px solid #eee;
                        "
                      >

                        ${escapeHtml(
                          box.label ||
                          `問${index + 1}`
                        )}

                      </td>

                      <td
                        style="
                          padding:8px;
                          border-bottom:1px solid #eee;
                          text-align:right;
                        "
                      >

                        ${formatNumber(
                          score
                        )}

                      </td>

                      <td
                        style="
                          padding:8px;
                          border-bottom:1px solid #eee;
                          text-align:right;
                        "
                      >

                        ${formatNumber(
                          box.points
                        )}

                      </td>

                    </tr>

                  `;

                }
              )
              .join("")
          }

        </tbody>

      </table>

    `;


    document.getElementById(
      "questionResultsCard"
    )?.style &&
      (
        document.getElementById(
          "questionResultsCard"
        ).style.display =
          "block"
      );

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
    const tw=Number(page.layout_width_px)||Number(page.width_px), th=Number(page.layout_height_px)||Number(page.height_px);
    const iw=Number(page.width_px), ih=Number(page.height_px);
    if (![x,y,w,h,tw,th,iw,ih].every(Number.isFinite)||tw<=0||th<=0||iw<=0||ih<=0) throw new Error("答案枠の寸法を取得できません。");
    const direct=Math.abs(Math.log((iw/ih)/(tw/th))), rotated=Math.abs(Math.log((iw/ih)/(th/tw)));
    if(rotated+0.015<direct){const sx=iw/th,sy=ih/tw;return{x:(th-y-h)*sx,y:x*sy,width:h*sx,height:w*sy};}
    const sx=iw/tw,sy=ih/th;return{x:x*sx,y:y*sy,width:w*sx,height:h*sy};
  }

  function makeStudentCropFrame(page, box, boxMarks) {
    if (!page.signedUrl) throw new Error("答案ページ画像のURLを取得できません。");
    const rect=mapStudentCropRect(box,page);
    const sx=Math.max(0,Math.floor(rect.x)),sy=Math.max(0,Math.floor(rect.y));
    const sw=Math.max(1,Math.min(Number(page.width_px)-sx,Math.ceil(rect.width)));
    const sh=Math.max(1,Math.min(Number(page.height_px)-sy,Math.ceil(rect.height)));
    if(sx>=Number(page.width_px)||sy>=Number(page.height_px)||sw<2||sh<2)throw new Error("解答欄が答案画像の範囲外です。");
    const frame=document.createElement("div");
    frame.className="student-crop-frame";
    frame.style.cssText=`position:relative;overflow:hidden;width:min(100%,900px);aspect-ratio:${sw}/${sh};background:#fff;border:1px solid #d0d7de;`;
    const image=document.createElement("img");
    image.src=page.signedUrl;image.alt=box.label||"答案";image.draggable=false;
    image.style.cssText=`position:absolute;display:block;max-width:none!important;max-height:none!important;width:${Number(page.width_px)/sw*100}%;height:${Number(page.height_px)/sh*100}%;left:${-sx/sw*100}%;top:${-sy/sh*100}%;object-fit:fill!important;`;
    frame.appendChild(image);
    (boxMarks||[]).forEach(mark=>{
      const overlay=document.createElement("div");
      overlay.style.cssText="position:absolute;z-index:2;pointer-events:none;display:flex;align-items:center;justify-content:center;color:"+(mark.color||"#d00000")+";font-family:"+(mark.font_family||"sans-serif")+";font-weight:700;text-align:center;line-height:1;white-space:nowrap;";
      const x=Number(mark.x)||0,y=Number(mark.y)||0,w=Number(mark.width)||0.16,h=Number(mark.height)||w;
      overlay.style.left=(x*100)+"%";overlay.style.top=(y*100)+"%";overlay.style.width=(w*100)+"%";overlay.style.height=(h*100)+"%";
      overlay.style.transform="translate(-50%,-50%)";
      if(mark.object_type==="pen"){
        let pts=mark.points;if(typeof pts==="string"){try{pts=JSON.parse(pts)}catch(_){pts=[]}}
        if(Array.isArray(pts)&&pts.length>1){
          overlay.style.cssText+=";left:0;top:0;width:100%;height:100%;transform:none";
          const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 1000 1000");svg.setAttribute("preserveAspectRatio","none");svg.style.cssText="width:100%;height:100%";
          const path=document.createElementNS("http://www.w3.org/2000/svg","path");path.setAttribute("d",pts.map((p,i)=>(i?"L":"M")+(Number(p.x)*1000)+" "+(Number(p.y)*1000)).join(" "));path.setAttribute("fill","none");path.setAttribute("stroke",mark.color||"#d00000");path.setAttribute("stroke-width",String(Math.max(5,Number(mark.stroke_width)*2||6)));path.setAttribute("stroke-linecap","round");path.setAttribute("stroke-linejoin","round");svg.appendChild(path);overlay.appendChild(svg);
        }
      }else{
        const symbols={circle:"○",x:"×",triangle:"△"};
        overlay.textContent=mark.object_type==="text"?(mark.text_value||""):(symbols[mark.object_type]||"");
        overlay.style.fontSize="min(12vw, "+Math.max(10,Math.min(w*900,h*900)*0.85)+"px)";
      }
      frame.appendChild(overlay);
    });
    return frame;
  }

  async function renderMarkedPages() {
    const container=document.getElementById("markedPages");
    if(!container)return;
    container.replaceChildren();
    document.getElementById("markedAnswerCard")?.classList.remove("hidden-before-publish");
    const answerBoxes=boxes.filter(box=>["answer","minor"].includes(String(box.box_role||"answer").toLowerCase())&&!["QR","氏名","生徒番号","小計","合計"].includes(String(box.label||"")));
    const pageByNo=new Map(pages.map(page=>[Number(page.page_no),page]));
    const sorted=answerBoxes.slice().sort((a,b)=>Number(a.page_no)-Number(b.page_no)||Number(a.y)-Number(b.y)||Number(a.x)-Number(b.x));
    if(!sorted.length){container.innerHTML='<div class="empty-state">採点対象の解答欄がありません。</div>';return;}
    for(const box of sorted){
      const wrapper=document.createElement("section");wrapper.className="student-answer-crop";wrapper.style.cssText="margin:0 0 14px;padding:10px;border:1px solid #d9dee3;border-radius:8px;background:#fff;max-width:920px;";
      const heading=document.createElement("div");heading.textContent=box.label||"解答欄";heading.style.cssText="font-size:12px;font-weight:700;margin-bottom:7px;color:#333;";wrapper.appendChild(heading);
      try{
        const page=pageByNo.get(Number(box.page_no));if(!page)throw new Error("対応する答案ページがありません。");
        const frame=makeStudentCropFrame(page,box,marks.filter(mark=>mark.layout_box_id===box.id));
        wrapper.appendChild(frame);
      }catch(error){console.error("student answer crop render:",box.id,error);const msg=document.createElement("div");msg.className="empty-state";msg.textContent=error.message||"答案画像を表示できませんでした。";wrapper.appendChild(msg);}
      container.appendChild(wrapper);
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
