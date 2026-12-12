"use strict";

(() => {
  const csvCell = value => '"' + String(value == null ? "" : value).replaceAll('"', '""') + '"';
  const format = value => {
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    return Number.isInteger(number) ? String(number) : number.toFixed(1);
  };
  const safeFileName = value => String(value || "成績").replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, "_");

  function createRows() {
    const header = ["テスト名", "実施日", "教科", "学年", "クラス", "生徒番号", "氏名", "得点", "満点", "得点率(%)", "順位"];
    const output = [header];
    const subjects = Array.isArray(window.testSubjects) ? window.testSubjects : [];
    const students = Array.isArray(window.rows) ? window.rows : [];

    students.forEach(studentRow => {
      const student = studentRow.student || {};
      if (subjects.length > 1) {
        subjects.forEach(subject => {
          const result = (studentRow.subjectResults || []).find(item => item.subjectId === subject.id);
          if (!result) return;
          output.push([
            window.currentTest.name,
            window.currentTest.test_date || "",
            subject.subject_name || "",
            student.grade || window.currentTest.grade || "",
            student.class_name || window.currentTest.class_name || "",
            student.student_no || "",
            student.name || "",
            format(result.score),
            format(result.maxScore),
            format(result.percentage),
            result.rank == null ? "" : result.rank
          ]);
        });
      } else {
        output.push([
          window.currentTest.name,
          window.currentTest.test_date || "",
          window.currentTest.subject || subjects[0]?.subject_name || "",
          student.grade || window.currentTest.grade || "",
          student.class_name || window.currentTest.class_name || "",
          student.student_no || "",
          student.name || "",
          format(studentRow.total),
          format(studentRow.maxScore),
          format(studentRow.percentage),
          studentRow.rank == null ? "" : studentRow.rank
        ]);
      }
    });
    return output;
  }

  function download() {
    const button = document.getElementById("downloadClassroomCsvButton");
    if (!window.currentTest || !Array.isArray(window.rows) || !window.rows.length) {
      if (typeof window.setStatus === "function") window.setStatus("出力する成績がありません。", true);
      return;
    }
    if (!window.currentTest.results_published || !window.rows.every(row => row.isFullyMarked)) {
      if (typeof window.setStatus === "function") window.setStatus("採点完了・成績公開後に出力できます。", true);
      return;
    }
    try {
      if (button) button.disabled = true;
      const csv = createRows().map(row => row.map(csvCell).join(",")).join("\r\n");
      const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = safeFileName(window.currentTest.name) + "_Googleスプレッドシート用成績.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (typeof window.setStatus === "function") {
        window.setStatus("成績CSVを出力しました。Googleスプレッドシートにインポートして利用できます。Google ClassroomへのCSV直接インポートには対応していません。");
      }
    } catch (error) {
      console.error("classroom csv export:", error);
      if (typeof window.setStatus === "function") window.setStatus("成績CSVを出力できませんでした：" + (error.message || "不明なエラー"), true);
    } finally {
      if (button) button.disabled = false;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const actions = document.querySelector(".results-actions");
    if (!actions || document.getElementById("downloadClassroomCsvButton")) return;
    const button = document.createElement("button");
    button.id = "downloadClassroomCsvButton";
    button.type = "button";
    button.className = "btn";
    button.textContent = "Googleスプレッドシート用CSV";
    button.title = "公開済みの成績をGoogleスプレッドシートで扱えるCSVとして出力";
    button.addEventListener("click", download);
    actions.appendChild(button);
  });
})();
