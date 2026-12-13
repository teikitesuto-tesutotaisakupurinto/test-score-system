"use strict";

let DB = null;
let tests = [];
let subjects = [];
let students = [];
let answers = [];
let displayRows = [];

document.addEventListener("DOMContentLoaded", initialize);

async function initialize() {
  try {
    DB = window.supabaseClient || window.SB;
    if (!DB) throw new Error("Supabase Clientが初期化されていません。");
    const auth = await requireRole("teacher");
    if (!auth) return;
    const name = document.getElementById("teacherName");
    if (name) name.textContent = auth.profile?.name || "先生";
    document.getElementById("logoutButton")?.addEventListener("click", async () => logout());
    document.getElementById("testSelect")?.addEventListener("change", loadSelectedTest);
    document.getElementById("reloadButton")?.addEventListener("click", loadSelectedTest);
    document.getElementById("searchInput")?.addEventListener("input", renderRows);
    await loadTests();
    const requested = new URLSearchParams(location.search).get("test");
    if (requested && tests.some(test => test.id === requested)) {
      document.getElementById("testSelect").value = requested;
      await loadSelectedTest();
    }
  } catch (error) {
    console.error("answer-registration initialize:", error);
    setMessage(error.message || "答案登録状況を読み込めませんでした。", true);
  }
}

async function fetchAll(queryFactory) {
  const pageSize = 1000;
  const result = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await queryFactory().range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    result.push(...page);
    if (page.length < pageSize) break;
  }
  return result;
}

async function loadTests() {
  tests = await fetchAll(() => DB.from("tests")
    .select("id,name,grade,class_name,test_date")
    .order("test_date", { ascending: false })
    .order("created_at", { ascending: false }));
  const select = document.getElementById("testSelect");
  select.replaceChildren(new Option("テストを選択してください", ""));
  tests.forEach(test => select.add(new Option(
    [test.name, test.grade, test.class_name].filter(Boolean).join(" ／ "),
    test.id
  )));
  const requested = new URLSearchParams(location.search).get("test");
  if (requested && tests.some(test => test.id === requested)) select.value = requested;
}

async function loadSelectedTest() {
  const testId = document.getElementById("testSelect").value;
  if (!testId) {
    resetDisplay();
    setMessage("テストを選択してください。");
    return;
  }
  const test = tests.find(item => item.id === testId);
  setMessage("生徒名簿と答案データを照合しています...");
  document.getElementById("reloadButton").disabled = true;
  try {
    const [roster, subjectRows, answerRows] = await Promise.all([
      fetchAll(() => DB.from("students")
        .select("id,student_no,name,grade,class_name,active")
        .eq("active", true)
        .order("student_no", { ascending: true })),
      fetchAll(() => DB.from("test_subjects")
        .select("id,subject_name,sort_order")
        .eq("test_id", testId)
        .order("sort_order", { ascending: true })),
      fetchAll(() => DB.from("answer_sheets")
        .select("id,student_id,subject_id,status,qr_value,uploaded_at,created_at")
        .eq("test_id", testId)
        .order("created_at", { ascending: false }))
    ]);
    students = filterRoster(roster, test);
    subjects = subjectRows.length ? subjectRows : [{ id: null, subject_name: test.subject || "全教科", sort_order: 0 }];
    answers = answerRows;
    displayRows = buildRows();
    renderSummary();
    renderRows();
    const unmatched = answers.filter(answer => answer.status === "unmatched" || !answer.student_id).length;
    setMessage(
      test.name + "：対象 " + students.length + "名・" + subjects.length + "教科を表示中" +
      (students.length === 0 ? "。学年・クラス条件に一致する有効な生徒がいません。" : "") +
      (unmatched ? " QR未紐付け答案 " + unmatched + "件は生徒別一覧とは分けて集計しています。" : "")
    );
  } catch (error) {
    console.error("answer-registration load:", error);
    setMessage(error.message || "答案登録状況を取得できませんでした。", true);
  } finally {
    document.getElementById("reloadButton").disabled = false;
  }
}

function normalize(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function filterRoster(roster, test) {
  const grade = normalize(test.grade);
  let filtered = roster.filter(student => !grade || normalize(student.grade) === grade);
  const classValue = String(test.class_name || "").trim();
  if (classValue) {
    const classTokens = classValue.split(/[、,・/／\s]+/).map(normalize).filter(Boolean);
    filtered = filtered.filter(student => {
      const studentClass = normalize(student.class_name);
      return studentClass && (studentClass === normalize(classValue) || classTokens.includes(studentClass));
    });
  }
  return filtered;
}

function buildRows() {
  const result = [];
  for (const student of students) {
    for (const subject of subjects) {
      let matching = answers.filter(answer =>
        answer.student_id === student.id &&
        (subject.id ? answer.subject_id === subject.id : !answer.subject_id)
      );
      if (subjects.length === 1 && subject.id && matching.length === 0) {
        matching = answers.filter(answer => answer.student_id === student.id && !answer.subject_id);
      }
      const latest = matching[0] || null;
      result.push({ student, subject, matching, latest, status: resolveStatus(matching) });
    }
  }
  return result;
}

function resolveStatus(records) {
  if (!records.length) return "unregistered";
  const statuses = records.map(record => record.status);
  if (statuses.includes("published")) return "published";
  if (statuses.includes("marked")) return "marked";
  if (statuses.includes("marking")) return "marking";
  if (statuses.includes("matched")) return "registered";
  return "unmatched";
}

function renderSummary() {
  const total = displayRows.length;
  const registered = displayRows.filter(row => !["unregistered", "unmatched"].includes(row.status)).length;
  const marking = displayRows.filter(row => ["marking", "marked", "published"].includes(row.status)).length;
  document.getElementById("totalCount").textContent = total;
  document.getElementById("registeredCount").textContent = registered;
  document.getElementById("unregisteredCount").textContent = displayRows.filter(row => row.status === "unregistered").length;
  document.getElementById("markingCount").textContent = marking;
  document.getElementById("unmatchedCount").textContent = answers.filter(answer => answer.status === "unmatched" || !answer.student_id).length;
}

function renderRows() {
  const body = document.getElementById("registrationRows");
  const term = normalize(document.getElementById("searchInput").value);
  const filtered = displayRows.filter(row => {
    const s = row.student;
    return !term || [s.student_no, s.name, s.grade, s.class_name, row.subject.subject_name].some(value => normalize(value).includes(term));
  });
  body.replaceChildren();
  if (!filtered.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 8;
    td.textContent = displayRows.length ? "検索条件に一致する生徒はいません。" : "対象となる生徒がいません。";
    td.style.cssText = "text-align:center;padding:36px;color:#667085";
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const item of filtered) {
    const tr = document.createElement("tr");
    const values = [
      item.student.student_no || "—",
      item.student.name || "—",
      item.student.grade || "—",
      item.student.class_name || "—",
      item.subject.subject_name || "—"
    ];
    values.forEach(value => {
      const td = document.createElement("td");
      td.textContent = value;
      tr.appendChild(td);
    });
    const statusCell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "reg-status " + statusClass(item.status);
    badge.textContent = statusLabel(item.status);
    statusCell.appendChild(badge);
    tr.appendChild(statusCell);
    const dateCell = document.createElement("td");
    dateCell.textContent = item.latest ? formatDate(item.latest.uploaded_at || item.latest.created_at) : "—";
    tr.appendChild(dateCell);
    const countCell = document.createElement("td");
    countCell.textContent = item.matching.length + "件";
    tr.appendChild(countCell);
    body.appendChild(tr);
  }
}

function statusLabel(status) {
  return ({
    unregistered: "未登録",
    unmatched: "QR未紐付け",
    registered: "答案登録済み",
    marking: "採点中",
    marked: "採点完了",
    published: "公開済み"
  })[status] || "確認中";
}

function statusClass(status) {
  return ({
    unregistered: "reg-none",
    unmatched: "reg-neutral",
    registered: "reg-ready",
    marking: "reg-marking",
    marked: "reg-done",
    published: "reg-published"
  })[status] || "reg-neutral";
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit"
  }).format(date);
}

function resetDisplay() {
  students = [];
  subjects = [];
  answers = [];
  displayRows = [];
  ["totalCount", "registeredCount", "unregisteredCount", "markingCount", "unmatchedCount"].forEach(id => {
    document.getElementById(id).textContent = "0";
  });
  renderRows();
}

function setMessage(value, isError = false) {
  const element = document.getElementById("message");
  element.textContent = value;
  element.classList.toggle("error", isError);
}
