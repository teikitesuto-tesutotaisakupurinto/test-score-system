"use strict";

let qrErrorDb = null;
let qrErrorRows = [];
let qrErrorUserId = null;

document.addEventListener("DOMContentLoaded", initializeQrErrors);

async function initializeQrErrors() {
  try {
    qrErrorDb = window.supabaseClient || window.SB;
    if (!qrErrorDb) throw new Error("Supabase Clientが初期化されていません。");
    const auth = await requireRole("teacher");
    if (!auth) return;
    qrErrorUserId = auth.user?.id || null;
    const name = document.getElementById("teacherName");
    if (name) name.textContent = auth.profile?.name || "先生";
    document.getElementById("logoutButton")?.addEventListener("click", async () => logout());
    document.getElementById("reloadButton")?.addEventListener("click", loadQrErrors);
    document.getElementById("statusFilter")?.addEventListener("change", renderQrErrors);
    document.getElementById("searchInput")?.addEventListener("input", renderQrErrors);
    await loadQrErrors();
  } catch (error) {
    console.error("QRエラー管理:", error);
    setQrErrorMessage(error.message || "QRエラーを読み込めませんでした。", true);
  }
}

async function loadQrErrors() {
  setQrErrorMessage("QRエラーを取得しています...");
  const all = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await qrErrorDb.from("qr_read_errors")
      .select("id,file_name,file_size,content_type,original_file_path,qr_values,error_code,error_message,status,created_at,resolved_at,tests(name),test_subjects(subject_name)")
      .order("created_at", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    all.push(...page);
    if (page.length < pageSize) break;
  }
  qrErrorRows = all;
  renderQrErrorSummary();
  renderQrErrors();
  setQrErrorMessage(qrErrorRows.length + "件のQRエラー記録を表示できます。");
}

function renderQrErrorSummary() {
  const count = status => qrErrorRows.filter(row => row.status === status).length;
  document.getElementById("openCount").textContent = count("open");
  document.getElementById("resolvedCount").textContent = count("resolved");
  document.getElementById("ignoredCount").textContent = count("ignored");
}

function renderQrErrors() {
  const body = document.getElementById("errorRows");
  const status = document.getElementById("statusFilter").value;
  const term = normalizeQrSearch(document.getElementById("searchInput").value);
  const rows = qrErrorRows.filter(row => {
    const statusMatch = status === "all" || row.status === status;
    const searchText = [row.file_name, row.error_code, row.error_message, ...(row.qr_values || []), row.tests?.name, row.test_subjects?.subject_name].join(" ");
    return statusMatch && (!term || normalizeQrSearch(searchText).includes(term));
  });
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.textContent = qrErrorRows.length ? "条件に一致する記録はありません。" : "QRエラーの記録はありません。";
    td.style.cssText = "text-align:center;padding:36px;color:#667085";
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  rows.forEach(row => body.appendChild(createQrErrorRow(row)));
}

function createQrErrorRow(row) {
  const tr = document.createElement("tr");
  const date = document.createElement("td");
  date.textContent = formatQrErrorDate(row.created_at);
  tr.appendChild(date);

  const file = document.createElement("td");
  file.textContent = row.file_name || "ファイル名不明";
  if (row.tests?.name || row.test_subjects?.subject_name) {
    const meta = document.createElement("small");
    meta.style.cssText = "display:block;color:#667085;margin-top:5px";
    meta.textContent = [row.tests?.name, row.test_subjects?.subject_name].filter(Boolean).join(" / ");
    file.appendChild(meta);
  }
  tr.appendChild(file);

  const code = document.createElement("td");
  const badge = document.createElement("span");
  badge.className = "qr-error-code";
  badge.textContent = qrErrorCodeLabel(row.error_code);
  code.appendChild(badge);
  tr.appendChild(code);

  const qr = document.createElement("td");
  qr.textContent = (row.qr_values || []).join(" / ") || "検出なし";
  tr.appendChild(qr);

  const message = document.createElement("td");
  message.className = "qr-error-message";
  message.textContent = row.error_message || "詳細なし";
  tr.appendChild(message);

  const status = document.createElement("td");
  const statusBadge = document.createElement("span");
  statusBadge.className = "qr-error-status" + (row.status === "resolved" ? " resolved" : "");
  statusBadge.textContent = row.status === "resolved" ? "対応済み" : row.status === "ignored" ? "対象外" : "未対応";
  status.appendChild(statusBadge);
  tr.appendChild(status);

  const actions = document.createElement("td");
  const actionWrap = document.createElement("div");
  actionWrap.className = "qr-error-actions";
  if (row.original_file_path) {
    const download = document.createElement("button");
    download.type = "button";
    download.className = "btn";
    download.textContent = "原本";
    download.addEventListener("click", () => downloadQrErrorFile(row));
    actionWrap.appendChild(download);
  }
  const upload = document.createElement("a");
  upload.className = "btn";
  upload.href = "/teacher/answers/upload";
  upload.textContent = "再アップロード";
  actionWrap.appendChild(upload);
  if (row.status !== "resolved") {
    const resolve = document.createElement("button");
    resolve.type = "button";
    resolve.className = "btn btn-primary";
    resolve.textContent = row.status === "ignored" ? "対応済みにする" : "対応済み";
    resolve.addEventListener("click", () => updateQrErrorStatus(row.id, "resolved"));
    actionWrap.appendChild(resolve);
  } else {
    const reopen = document.createElement("button");
    reopen.type = "button";
    reopen.className = "btn";
    reopen.textContent = "未対応に戻す";
    reopen.addEventListener("click", () => updateQrErrorStatus(row.id, "open"));
    actionWrap.appendChild(reopen);
  }
  if (row.status !== "ignored") {
    const ignore = document.createElement("button");
    ignore.type = "button";
    ignore.className = "btn";
    ignore.textContent = "対象外";
    ignore.addEventListener("click", () => updateQrErrorStatus(row.id, "ignored"));
    actionWrap.appendChild(ignore);
  }
  actions.appendChild(actionWrap);
  tr.appendChild(actions);
  return tr;
}

async function downloadQrErrorFile(row) {
  try {
    const { data, error } = await qrErrorDb.storage.from("test-files").download(row.original_file_path);
    if (error) throw error;
    const url = URL.createObjectURL(data);
    const link = document.createElement("a");
    link.href = url;
    link.download = row.file_name || "qr-error-answer";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (error) {
    console.error("QRエラー原本ダウンロード:", error);
    setQrErrorMessage(error.message || "原本をダウンロードできませんでした。", true);
  }
}

async function updateQrErrorStatus(id, status) {
  const row = qrErrorRows.find(item => item.id === id);
  if (!row) return;
  const patch = {
    status,
    resolved_at: status === "resolved" ? new Date().toISOString() : null,
    resolved_by: status === "resolved" ? qrErrorUserId : null
  };
  const { error } = await qrErrorDb.from("qr_read_errors").update(patch).eq("id", id);
  if (error) {
    setQrErrorMessage(error.message || "状態を更新できませんでした。", true);
    return;
  }
  row.status = status;
  row.resolved_at = patch.resolved_at;
  row.resolved_by = patch.resolved_by;
  renderQrErrorSummary();
  renderQrErrors();
  setQrErrorMessage("状態を更新しました。");
}

function qrErrorCodeLabel(code) {
  return ({
    QR_NOT_FOUND: "QR未検出",
    STUDENT_QR_NOT_FOUND: "生徒QR未検出",
    TEST_QR_NOT_FOUND: "テストQR未検出",
    UNKNOWN_STUDENT_QR: "未登録の生徒番号",
    DUPLICATE_STUDENT_QR: "生徒番号重複",
    MULTIPLE_STUDENT_QR: "生徒QR複数検出",
    MULTIPLE_TEST_QR: "テストQR複数検出",
    UNKNOWN_TEST_OR_SUBJECT: "テスト・教科不明",
    FILE_PARSE_ERROR: "ファイル解析エラー",
    QR_IDENTIFICATION_ERROR: "QR照合エラー"
  })[code] || code || "不明";
}

function normalizeQrSearch(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLocaleLowerCase();
}

function formatQrErrorDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit"
  }).format(date);
}

function setQrErrorMessage(value, isError = false) {
  const element = document.getElementById("message");
  element.textContent = value;
  element.classList.toggle("error", isError);
}
