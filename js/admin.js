"use strict";

let DB = null;
let adminTests = [];
let academicYears = [];

document.addEventListener("DOMContentLoaded", initializeAdmin);

async function initializeAdmin() {
  const status = document.getElementById("yearStatus");
  try {
    DB = window.supabaseClient || window.SB;
    if (!DB) throw new Error("Supabase Clientを初期化できません。");
    const auth = await requireRole("admin");
    if (!auth) return;
    document.getElementById("adminName").textContent = auth.profile?.name || "管理者";
    document.getElementById("logoutButton")?.addEventListener("click", logout);
    document.getElementById("createYearButton")?.addEventListener("click", createAcademicYear);
    document.getElementById("resetTestButton")?.addEventListener("click", resetSelectedTest);
    document.getElementById("resetAllButton")?.addEventListener("click", resetAllTests);
    await Promise.all([loadAcademicYears(), loadAdminTests()]);
  } catch (error) {
    setStatus(status, error.message || "管理画面を読み込めませんでした。", true);
  }
}

async function loadAcademicYears() {
  const { data, error } = await DB.from("academic_years")
    .select("id,name,start_date,end_date,is_current")
    .order("start_date", { ascending: false });
  if (error) throw error;
  academicYears = data || [];
  const list = document.getElementById("academicYearList");
  if (!list) return;
  list.innerHTML = "";
  if (!academicYears.length) {
    list.textContent = "年度がありません。";
    return;
  }
  academicYears.forEach(year => {
    const row = document.createElement("div");
    row.className = "admin-year-row";
    const info = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = year.name + (year.is_current ? "（現年度）" : "（過年度）");
    const dates = document.createElement("div");
    dates.textContent = year.start_date + " ～ " + year.end_date;
    dates.style.cssText = "font-size:12px;color:#667085;margin-top:3px";
    info.append(title, dates);
    row.appendChild(info);
    if (!year.is_current) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = "この年度を現年度にする";
      button.addEventListener("click", () => setCurrentYear(year.id));
      row.appendChild(button);
    }
    list.appendChild(row);
  });
}

async function setCurrentYear(yearId) {
  if (!confirm("新規テストの登録先をこの年度に切り替えます。既存テストの年度は変更されません。続行しますか？")) return;
  const status = document.getElementById("yearStatus");
  try {
    const { error } = await DB.rpc("set_current_academic_year", { p_year_id: yearId });
    if (error) throw error;
    setStatus(status, "現年度を切り替えました。過年度データは保持されています。");
    await loadAcademicYears();
  } catch (error) {
    setStatus(status, error.message || "年度を切り替えられませんでした。", true);
  }
}

async function createAcademicYear() {
  const name = document.getElementById("newYearName").value.trim();
  const start = document.getElementById("newYearStart").value;
  const end = document.getElementById("newYearEnd").value;
  const status = document.getElementById("yearStatus");
  if (!name || !start || !end || start > end) {
    setStatus(status, "年度名・開始日・終了日を正しく入力してください。", true);
    return;
  }
  const button = document.getElementById("createYearButton");
  button.disabled = true;
  try {
    const { data, error } = await DB.rpc("start_new_academic_year", {
      p_name: name, p_start_date: start, p_end_date: end
    });
    if (error) throw error;
    setStatus(status, name + "を現年度として開始しました。既存データは削除していません。");
    document.getElementById("newYearName").value = "";
    await loadAcademicYears();
    await loadAdminTests();
  } catch (error) {
    setStatus(status, error.message || "年度を作成できませんでした。", true);
  } finally {
    button.disabled = false;
  }
}

async function fetchAllTests() {
  const result = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await DB.from("tests")
      .select("id,name,subject,grade,class_name,created_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + 999);
    if (error) throw error;
    result.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return result;
}

async function loadAdminTests() {
  adminTests = await fetchAllTests();
  const select = document.getElementById("resetTestSelect");
  select.innerHTML = '<option value="">テストを選択してください</option>';
  adminTests.forEach(test => {
    const option = document.createElement("option");
    option.value = test.id;
    option.textContent = [test.name, test.subject, test.grade, test.class_name].filter(Boolean).join(" / ");
    select.appendChild(option);
  });
}

async function fetchTestStoragePaths(testId) {
  const { data, error } = await DB.rpc("get_test_storage_paths", { p_test_id: testId });
  if (error) throw error;
  return data || [];
}

async function removeStoragePaths(records) {
  const byBucket = new Map();
  (records || []).forEach(item => {
    if (!item.bucket_id || !item.object_path) return;
    if (!byBucket.has(item.bucket_id)) byBucket.set(item.bucket_id, new Set());
    byBucket.get(item.bucket_id).add(item.object_path);
  });
  for (const [bucket, paths] of byBucket) {
    const values = [...paths];
    for (let start = 0; start < values.length; start += 100) {
      const { error } = await DB.storage.from(bucket).remove(values.slice(start, start + 100));
      if (error) throw new Error(bucket + " のファイル削除に失敗しました: " + error.message);
    }
  }
}

async function resetSelectedTest() {
  const testId = document.getElementById("resetTestSelect").value;
  const phrase = document.getElementById("resetTestConfirm").value;
  const status = document.getElementById("resetTestStatus");
  if (!testId) return setStatus(status, "初期化するテストを選択してください。", true);
  if (phrase !== "RESET TEST DATA") return setStatus(status, "確認文字列が一致しません。", true);
  const test = adminTests.find(item => item.id === testId);
  if (!confirm("「" + (test?.name || "選択テスト") + "」の答案・採点・テスト設定を削除します。元に戻せません。続行しますか？")) return;
  const button = document.getElementById("resetTestButton");
  button.disabled = true;
  let databaseReset = false;
  try {
    setStatus(status, "削除対象のStorageファイルを確認しています...");
    const paths = await fetchTestStoragePaths(testId);
    const { data, error } = await DB.rpc("reset_test_data", {
      p_test_id: testId, p_confirmation: "RESET TEST DATA"
    });
    if (error) throw error;
    databaseReset = true;
    setStatus(status, "データベースの初期化が完了しました。Storageファイルを削除しています...");
    await removeStoragePaths(paths);
    setStatus(status, "初期化しました。削除行数：" + (data?.deleted_rows ?? "確認不可") + "。生徒・クラス・ログイン情報・年度は保持されています。");
    document.getElementById("resetTestConfirm").value = "";
    await loadAdminTests();
  } catch (error) {
    const prefix = databaseReset
      ? "データベースは初期化済みですが、Storageファイルの後片付けが完了していません: "
      : "初期化に失敗しました: ";
    setStatus(status, prefix + (error.message || "不明なエラー"), true);
    if (databaseReset) await loadAdminTests();
  } finally {
    button.disabled = false;
  }
}

async function resetAllTests() {
  const phrase = document.getElementById("resetAllConfirm").value;
  const status = document.getElementById("resetAllStatus");
  if (phrase !== "RESET ALL TEST DATA") return setStatus(status, "確認文字列が一致しません。", true);
  if (!confirm("全テストの答案・採点・テスト設定と関連ファイルを削除します。生徒・クラス・ログイン情報・年度は残ります。この操作は取り消せません。続行しますか？")) return;
  const button = document.getElementById("resetAllButton");
  button.disabled = true;
  let databaseReset = false;
  try {
    const allPaths = [];
    for (let i = 0; i < adminTests.length; i++) {
      allPaths.push(...await fetchTestStoragePaths(adminTests[i].id));
      setStatus(status, "削除対象を確認しています... " + (i + 1) + " / " + adminTests.length + "件");
    }
    const { data, error } = await DB.rpc("reset_all_test_data", {
      p_confirmation: "RESET ALL TEST DATA"
    });
    if (error) throw error;
    databaseReset = true;
    setStatus(status, "データベースの初期化が完了しました（" + data + "件）。Storageファイルを削除しています...");
    await removeStoragePaths(allPaths);
    setStatus(status, "全テストデータを初期化しました。削除テスト数：" + data + "件。生徒・クラス・ログイン情報・年度は保持されています。");
    document.getElementById("resetAllConfirm").value = "";
    await loadAdminTests();
  } catch (error) {
    const prefix = databaseReset
      ? "データベースは初期化済みですが、Storageファイルの後片付けが完了していません: "
      : "全件初期化に失敗しました: ";
    setStatus(status, prefix + (error.message || "不明なエラー"), true);
    if (databaseReset) await loadAdminTests();
  } finally {
    button.disabled = false;
  }
}


function setStatus(element, message, isError = false) {
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("error", Boolean(isError));
}
