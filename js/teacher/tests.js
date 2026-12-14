
"use strict";

/* =========================================================
   テスト一覧
========================================================= */

let DB = null;

let allTests = [];
let qrValuesByTest = {};
let answerStatusByTest = {};
let academicYears = [];
let selectedAcademicYearId = "";
let selectedTestId = "";
let showArchivedTests = false;
let showDeletedTests = false;


/* =========================================================
   INIT
========================================================= */

document.addEventListener(
  "DOMContentLoaded",
  initializeTests
);


async function initializeTests() {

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


    document.getElementById(
      "teacherName"
    ).textContent =
      auth.profile?.name ||
      "先生";


    setupEvents();

    await loadAcademicYears();
    await loadTests();


  } catch (error) {

    console.error(
      "initializeTests:",
      error
    );


    showError(
      error.message ||
      "テスト一覧を読み込めませんでした。"
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {

  document
    .getElementById(
      "testSearch"
    )
    ?.addEventListener(
      "input",
      renderTests
    );


  document.getElementById("academicYearFilter")?.addEventListener("change", event => {
    selectedAcademicYearId = event.target.value;
    renderTests();
  });

  document.getElementById("archiveFilter")?.addEventListener("change", event => {
    showArchivedTests = event.target.value === "archived";
    showDeletedTests = event.target.value === "deleted";
    selectedTestId = "";
    renderTests();
  });

  document
    .getElementById(
      "statusFilter"
    )
    ?.addEventListener(
      "change",
      renderTests
    );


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

}


/* =========================================================
   LOAD
========================================================= */

async function loadAcademicYears() {
  const { error: rolloverError } = await DB.rpc("ensure_current_academic_year");
  if (rolloverError) throw rolloverError;
  const { data, error } = await DB.from("academic_years")
    .select("id,name,start_date,end_date,is_current")
    .order("start_date", { ascending: false })
    .order("name", { ascending: false });
  if (error) throw error;
  academicYears = data || [];
  const select = document.getElementById("academicYearFilter");
  if (!select) return;
  select.innerHTML = '<option value="">すべての年度</option>' +
    academicYears.map(year => '<option value="' + escapeHtml(year.id) + '">' +
      escapeHtml(year.name) + (year.is_current ? "（現年度）" : "（過年度）") + '</option>').join("");
  const requested = new URLSearchParams(location.search).get("year");
  const current = academicYears.find(year => year.is_current);
  selectedAcademicYearId = academicYears.some(year => year.id === requested)
    ? requested
    : (current?.id || "");
  select.value = selectedAcademicYearId;
}

async function loadTests() {
  allTests = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await DB.from("tests")
      .select("id,name,subject,grade,class_name,test_date,max_score,status,results_published,created_at,academic_year_id,is_archived,archived_at,deleted_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    allTests.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  const testIds = allTests.map(test => test.id);
  qrValuesByTest = {};
  if (testIds.length) {
    const qrResult = await DB.from('test_subjects').select('id,test_id,subject_name,qr_value,sort_order').in('test_id', testIds).order('sort_order', {ascending:true});
    if (qrResult.error) throw qrResult.error;
    (qrResult.data || []).forEach(row => { if (!qrValuesByTest[row.test_id]) qrValuesByTest[row.test_id] = []; qrValuesByTest[row.test_id].push(row); });
  }
  answerStatusByTest = {};
  if (testIds.length) {
    const answerResult = await DB.from("answer_sheets")
      .select("test_id,subject_id,status")
      .in("test_id", testIds);
    if (answerResult.error) throw answerResult.error;
    (answerResult.data || []).forEach(row => {
      if (!answerStatusByTest[row.test_id]) answerStatusByTest[row.test_id] = {};
      const key = row.subject_id || "none";
      if (!answerStatusByTest[row.test_id][key]) answerStatusByTest[row.test_id][key] = { total: 0, matched: 0, marking: 0, marked: 0, published: 0 };
      const item = answerStatusByTest[row.test_id][key];
      item.total++;
      if (item[row.status] !== undefined) item[row.status]++;
    });
  }
  renderTests();
}


/* =========================================================
   RENDER
========================================================= */

function renderTests() {

  const tbody =
    document.getElementById(
      "testRows"
    );


  if (!tbody) {

    return;

  }


  const keyword =
    (
      document.getElementById(
        "testSearch"
      )?.value ||
      ""
    )
      .trim()
      .toLowerCase();


  const status =
    document.getElementById(
      "statusFilter"
    )?.value ||
    "";


  const filtered =
    allTests.filter(
      test => {

        if (Boolean(test.deleted_at) !== showDeletedTests) return false;
        if (!showDeletedTests && Boolean(test.is_archived) !== showArchivedTests) return false;
        if (selectedAcademicYearId && test.academic_year_id !== selectedAcademicYearId) return false;

        const target =
          [
            test.name,
            test.subject,
            test.grade,
            test.class_name
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();


        if (
          keyword &&
          !target.includes(
            keyword
          )
        ) {

          return false;

        }


        if (
          status &&
          test.status !==
            status
        ) {

          return false;

        }


        return true;

      }
    );


  if (!filtered.length) {

    tbody.innerHTML = `

      <tr>

        <td
          colspan="7"
          style="
            text-align:center;
            padding:30px;
            color:#777;
          "
        >

          該当するテストがありません。

        </td>

      </tr>

    `;

    return;

  }


  const createdId = new URLSearchParams(location.search).get("created");
  if (createdId && filtered.some(test => test.id === createdId)) selectedTestId = createdId;
  if (selectedTestId && !filtered.some(test => test.id === selectedTestId)) selectedTestId = "";
  const selectedTest = selectedTestId ? allTests.find(test => test.id === selectedTestId) : null;
  // 選択したテストの直下に、5つの操作と全教科のテストQRを表示する。
  tbody.innerHTML = filtered.map(test =>
    renderTestRow(test) + (selectedTestId === test.id ? renderSelectedTestPanel(test) : "")
  ).join("");
  tbody.querySelector("[data-close-selection]")?.addEventListener("click", () => { selectedTestId = ""; renderTests(); });
  tbody.querySelectorAll("[data-clone-test]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("教科・問題・解答枠・配点を複製します。答案・採点結果・公開状態・テストQRは複製されません。よろしいですか？")) return;
    button.disabled = true;
    try {
      const { data, error } = await DB.rpc("clone_test_configuration", { p_test_id: button.dataset.cloneTest });
      if (error) throw error;
      showArchivedTests = false;
      document.getElementById("archiveFilter").value = "active";
      selectedTestId = data;
      await loadTests();
      alert("テストを複製しました。実施日とテストQRを設定してください。");
    } catch (error) { alert(error.message || "複製に失敗しました。"); button.disabled = false; }
  }));
  tbody.querySelectorAll("[data-archive-test]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("このテストをアーカイブします。答案・採点結果は削除されず、通常一覧から非表示になります。")) return;
    button.disabled = true;
    try {
      const { error } = await DB.from("tests").update({ is_archived: true, archived_at: new Date().toISOString(), archived_by: (await DB.auth.getUser()).data.user?.id || null }).eq("id", button.dataset.archiveTest);
      if (error) throw error;
      selectedTestId = ""; await loadTests();
    } catch (error) { alert(error.message || "アーカイブに失敗しました。"); button.disabled = false; }
  }));
  tbody.querySelectorAll("[data-delete-test]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("このテストを削除扱いにします。実データは消去せず、削除済み一覧から復元できます。続行しますか？")) return;
    button.disabled = true;
    try { const {data:userData}=await DB.auth.getUser(); const {error}=await DB.from("tests").update({deleted_at:new Date().toISOString(),deleted_by:userData.user?.id||null}).eq("id",button.dataset.deleteTest); if(error)throw error; selectedTestId=""; await loadTests(); } catch(error){alert(error.message||"削除に失敗しました。");button.disabled=false;}
  }));
  tbody.querySelectorAll("[data-restore-deleted]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("削除を取り消してテストを復元しますか？")) return; button.disabled=true;
    try { const {error}=await DB.from("tests").update({deleted_at:null,deleted_by:null,is_archived:false,archived_at:null,archived_by:null}).eq("id",button.dataset.restoreDeleted); if(error)throw error; selectedTestId=""; await loadTests(); } catch(error){alert(error.message||"復元に失敗しました。");button.disabled=false;}
  }));
  tbody.querySelectorAll("[data-restore-test]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("このテストを通常一覧に復元しますか？")) return;
    button.disabled = true;
    try {
      const { error } = await DB.from("tests").update({ is_archived: false, archived_at: null, archived_by: null }).eq("id", button.dataset.restoreTest);
      if (error) throw error;
      selectedTestId = ""; await loadTests();
    } catch (error) { alert(error.message || "復元に失敗しました。"); button.disabled = false; }
  }));
  tbody.querySelectorAll("[data-select-test]").forEach(row => {
    row.addEventListener("click", event => {
      if (event.target.closest("a,button,details,summary")) return;
      selectedTestId = row.dataset.selectTest;
      renderTests();
    });
    row.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectedTestId = row.dataset.selectTest;
        renderTests();
      }
    });
  });

}


/* =========================================================
   ROW
========================================================= */

function renderTestRow(test) {
  const selected = selectedTestId === test.id;
  const status = test.results_published ? "published" : (test.status || "draft");
  return `
    <tr data-select-test="${escapeHtml(test.id)}" tabindex="0" role="button"
        aria-selected="${selected}" style="cursor:pointer;background:${selected ? "#eff6ff" : "#fff"}">
      <td><strong>${escapeHtml(test.name)}</strong></td>
      <td>${escapeHtml(test.subject || "")}</td>
      <td>${escapeHtml(test.grade || "")}</td>
      <td>${escapeHtml(test.test_date || "")}</td>
      <td>${formatNumber(test.max_score)}</td>
      <td>${escapeHtml(getStatusLabel(status))}</td>
      <td><span style="color:#2563eb;font-weight:700">${selected ? "選択中" : "選択"}</span></td>
    </tr>`;
}

function renderSelectedTestPanel(test) {
  if (!test) return "";
  const id = encodeURIComponent(test.id);
  const qrRows = qrValuesByTest[test.id] || [];
  const answerGroups = answerStatusByTest[test.id] || {};
  return `
    <tr class="selected-test-panel"><td colspan="7" style="padding:16px;background:#f8fafc;border:1px solid #bfdbfe">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px">
        <strong style="font-size:16px">${escapeHtml(test.name)}</strong>
        <button type="button" class="btn" data-close-selection>選択解除</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        ${!test.deleted_at && !test.is_archived ? `<a href="/teacher/tests/edit?id=${id}" class="btn btn-primary">編集</a>` : ""}
        ${!test.deleted_at && !test.is_archived ? `<button type="button" class="btn" data-clone-test="${escapeHtml(test.id)}">テストを複製</button>` : ""}
        ${test.deleted_at ? `<button type="button" class="btn btn-primary" data-restore-deleted="${escapeHtml(test.id)}">削除取消・復元</button>` : test.is_archived ? `<button type="button" class="btn btn-primary" data-restore-test="${escapeHtml(test.id)}">復元</button>` : `<button type="button" class="btn" data-archive-test="${escapeHtml(test.id)}">アーカイブ</button><button type="button" class="btn" data-delete-test="${escapeHtml(test.id)}">削除</button>`}
        <a href="/teacher/tests/pages?test=${id}" class="btn">解答用紙</a>
        <a href="/teacher/tests/layout?test=${id}" class="btn">枠設定</a>
        <a href="/teacher/tests/points?test=${id}" class="btn">配点</a>
        <a href="/teacher/tests/model-answer?test=${id}" class="btn">模範解答</a>
      </div>
      <div style="padding:12px;background:#fff;border:1px solid #dbe3ec;border-radius:6px">
        <strong>教科・答案登録状況</strong>
        <div style="font-size:12px;color:#64748b;margin:5px 0 9px">${qrRows.length}教科登録</div>
        ${qrRows.map(qr => { const stats = answerGroups[qr.id] || {total:0,matched:0,marking:0,marked:0,published:0}; return '<div style="display:flex;gap:12px;flex-wrap:wrap;padding:7px 0;border-top:1px solid #e2e8f0"><strong>' + escapeHtml(qr.subject_name) + '</strong><span>答案 ' + stats.total + '件</span><span>採点中 ' + stats.marking + '件</span><span>採点済み ' + stats.marked + '件</span><span>公開済み ' + stats.published + '件</span><code>' + escapeHtml(qr.qr_value || "QR未発行") + '</code></div>'; }).join("")}
        ${qrRows.length ? "" : '<div style="padding-top:8px;color:#64748b">教科が登録されていません。</div>'}
      </div>
    </td></tr>`;
}

/* =========================================================
   STATUS
========================================================= */

function getStatusLabel(
  status
) {

  const labels = {

    draft:
      "下書き",

    open:
      "実施前",

    marking:
      "採点中",

    completed:
      "採点完了",

    published:
      "公開済み"

  };


  return (
    labels[
      status
    ] ||
    status ||
    ""
  );

}


/* =========================================================
   NUMBER
========================================================= */

function formatNumber(
  value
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

    return "";

  }


  return Number.isInteger(
    number
  )
    ? String(
        number
      )
    : number.toFixed(
        1
      );

}


/* =========================================================
   ERROR
========================================================= */

function showError(
  message
) {

  const tbody =
    document.getElementById(
      "testRows"
    );


  if (!tbody) {

    return;

  }


  tbody.innerHTML = `

    <tr>

      <td
        colspan="7"
        style="
          text-align:center;
          padding:30px;
          color:#c62828;
        "
      >

        ${escapeHtml(
          message
        )}

      </td>

    </tr>

  `;

}


/* =========================================================
   ESCAPE
========================================================= */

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
