
"use strict";

/* =========================================================
   教師ダッシュボード

   状態
   ---------------------------------------------------------
   matched
      採点待ち

   marking
      採点中

   marked
      採点済み

   公開
      tests.results_published = true
========================================================= */

let DB = null;
let dashboardAcademicYears = [];


/* =========================================================
   INIT
========================================================= */

document.addEventListener(
  "DOMContentLoaded",
  initializeDashboard
);


async function initializeDashboard() {

  try {

    DB =
      window.supabaseClient ||
      window.SB;


    if (!DB) {

      throw new Error(
        "Supabase接続がありません。"
      );

    }


    const auth =
      await requireRole(
        "teacher"
      );


    if (!auth) {

      return;

    }


    const teacherName =
      document.getElementById(
        "teacherName"
      );


    if (teacherName) {

      teacherName.textContent =
        auth.profile?.name ||
        "先生";

    }


    setupEvents();

    await loadAcademicYearArchive(auth.profile?.role === "admin");
    await loadCounts();


  } catch (error) {

    console.error(
      "dashboard:",
      error
    );


    showDashboardError(
      error.message ||
      "ダッシュボードを読み込めませんでした。"
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {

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
   COUNTS
========================================================= */

async function loadCounts() {

  await Promise.all([

    loadStudentCount(),

    loadTestCount(),

    loadUnmarkedCount(),

    loadPublishedCount()

  ]);

}


/* =========================================================
   STUDENTS
========================================================= */

async function loadStudentCount() {

  const {
    count,
    error
  } =
    await DB
      .from(
        "students"
      )
      .select(
        "id",
        {
          count:
            "exact",
          head:
            true
        }
      )
      .eq(
        "active",
        true
      );


  if (error) {

    console.error(
      "生徒数:",
      error
    );

  }


  setText(
    "studentCount",
    count ??
    0
  );

}


/* =========================================================
   TESTS
========================================================= */

async function loadTestCount() {

  const {
    count,
    error
  } =
    await DB
      .from(
        "tests"
      )
      .select(
        "id",
        {
          count:
            "exact",
          head:
            true
        }
      );


  if (error) {

    console.error(
      "テスト数:",
      error
    );

  }


  setText(
    "testCount",
    count ??
    0
  );

}


/* =========================================================
   UNMARKED
========================================================= */

async function loadUnmarkedCount() {

  const {
    count,
    error
  } =
    await DB
      .from(
        "answer_sheets"
      )
      .select(
        "id",
        {
          count:
            "exact",
          head:
            true
        }
      )
      .in(
        "status",
        [
          "matched",
          "marking"
        ]
      )
      .not(
        "student_id",
        "is",
        null
      );


  if (error) {

    console.error(
      "未採点答案数:",
      error
    );

  }


  setText(
    "unmarkedCount",
    count ??
    0
  );

}


/* =========================================================
   PUBLISHED
========================================================= */

async function loadPublishedCount() {

  const {
    count,
    error
  } =
    await DB
      .from(
        "tests"
      )
      .select(
        "id",
        {
          count:
            "exact",
          head:
            true
        }
      )
      .eq(
        "results_published",
        true
      );


  if (error) {

    console.error(
      "公開済みテスト:",
      error
    );

  }


  setText(
    "publishedCount",
    count ??
    0
  );

}


/* =========================================================
   ACADEMIC YEAR ARCHIVE
========================================================= */

async function loadAcademicYearArchive(isAdmin) {
  const container = document.getElementById("academicYearArchive");
  if (!container) return;
  const { data, error } = await DB.from("academic_years")
    .select("id,name,start_date,end_date,is_current")
    .order("start_date", { ascending: false });
  if (error) throw error;
  dashboardAcademicYears = data || [];
  if (!dashboardAcademicYears.length) {
    container.textContent = "年度データがありません。管理者画面から年度を作成してください。";
    return;
  }
  container.innerHTML = dashboardAcademicYears.map(year =>
    '<a class="btn ' + (year.is_current ? 'btn-primary' : '') +
    '" href="/teacher/tests?year=' + encodeURIComponent(year.id) + '">' +
    escapeDashboardText(year.name) + (year.is_current ? "（現年度）" : "（過年度）") +
    '</a>'
  ).join(" ");
  if (isAdmin) {
    const note = document.getElementById("academicYearAdminLink");
    if (note) note.style.display = "inline-flex";
  }
}

function escapeDashboardText(value) {
  return String(value || "").replace(/[&<>"']/g, ch => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[ch]);
}


/* =========================================================
   HELPERS
========================================================= */

function setText(
  id,
  value
) {

  const element =
    document.getElementById(
      id
    );


  if (element) {

    element.textContent =
      String(
        value
      );

  }

}


function showDashboardError(
  message
) {

  console.error(
    message
  );


  const elements = [

    "studentCount",

    "testCount",

    "unmarkedCount",

    "publishedCount"

  ];


  elements.forEach(
    id => {

      setText(
        id,
        "-"
      );

    }
  );

}
