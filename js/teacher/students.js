
"use strict";

/* =========================================================
   生徒一覧

   ・生徒一覧取得
   ・検索
   ・学年絞り込み
   ・クラス絞り込み
   ・編集画面への遷移
========================================================= */


let DB =
  null;


let allStudents =
  [];


/* =========================================================
   INIT
========================================================= */

document.addEventListener(
  "DOMContentLoaded",
  initializeStudents
);


async function initializeStudents() {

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


    await loadStudents();


  } catch (error) {

    console.error(
      "students:",
      error
    );


    renderError(
      error.message ||
      "生徒情報を取得できませんでした。"
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {

  document
    .getElementById(
      "studentSearch"
    )
    ?.addEventListener(
      "input",
      renderStudents
    );


  document
    .getElementById(
      "gradeFilter"
    )
    ?.addEventListener(
      "change",
      renderStudents
    );


  document
    .getElementById(
      "classFilter"
    )
    ?.addEventListener(
      "change",
      renderStudents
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
  document.getElementById("studentRows")?.addEventListener("click", handleStudentAccountAction);
  document.getElementById("studentAccountForm")?.addEventListener("submit", submitStudentAccountCreate);
  document.getElementById("cancelStudentAccount")?.addEventListener("click", () => document.getElementById("studentAccountDialog")?.close());
  document.getElementById("closeStudentAccount")?.addEventListener("click", () => document.getElementById("studentAccountDialog")?.close());
  document.getElementById("passwordResetForm")?.addEventListener("submit", submitStudentPasswordReset);
  document.getElementById("cancelPasswordReset")?.addEventListener("click", () => document.getElementById("passwordResetDialog")?.close());
  document.getElementById("closePasswordReset")?.addEventListener("click", () => document.getElementById("passwordResetDialog")?.close());
  document.getElementById("generateStudentPassword")?.addEventListener("click", generateStudentPassword);
  document.getElementById("showStudentPassword")?.addEventListener("change", event => {
    const type = event.target.checked ? "text" : "password";
    document.getElementById("newStudentPassword").type = type;
    document.getElementById("confirmStudentPassword").type = type;
  });


}


/* =========================================================
   LOAD
========================================================= */

async function loadStudents() {
  allStudents = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await DB.from("students")
      .select("id,student_no,name,grade,class_name,active,created_at,auth_user_id")
      .order("student_no", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    allStudents.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  createFilters();
  renderStudents();
}


/* =========================================================
   FILTERS
========================================================= */

function createFilters() {

  const gradeFilter =
    document.getElementById(
      "gradeFilter"
    );


  const classFilter =
    document.getElementById(
      "classFilter"
    );


  if (
    !gradeFilter ||
    !classFilter
  ) {

    return;

  }


  const grades =
    [
      ...new Set(
        allStudents
          .map(
            student =>
              student.grade
          )
          .filter(
            value =>
              value !== null &&
              value !== undefined &&
              String(
                value
              ).trim() !== ""
          )
      )
    ]
      .sort(
        compareValues
      );


  const classes =
    [
      ...new Set(
        allStudents
          .map(
            student =>
              student.class_name
          )
          .filter(
            value =>
              value !== null &&
              value !== undefined &&
              String(
                value
              ).trim() !== ""
          )
      )
    ]
      .sort(
        compareValues
      );


  gradeFilter.innerHTML = `

    <option value="">
      全学年
    </option>

    ${
      grades
        .map(
          grade => `

            <option
              value="${escapeHtml(
                grade
              )}"
            >

              ${escapeHtml(
                grade
              )}

            </option>

          `
        )
        .join("")
    }

  `;


  classFilter.innerHTML = `

    <option value="">
      全クラス
    </option>

    ${
      classes
        .map(
          className => `

            <option
              value="${escapeHtml(
                className
              )}"
            >

              ${escapeHtml(
                className
              )}

            </option>

          `
        )
        .join("")
    }

  `;

}


/* =========================================================
   RENDER
========================================================= */

function renderStudents() {

  const tbody =
    document.getElementById(
      "studentRows"
    );


  if (!tbody) {

    return;

  }


  const searchElement =
    document.getElementById(
      "studentSearch"
    );


  const gradeElement =
    document.getElementById(
      "gradeFilter"
    );


  const classElement =
    document.getElementById(
      "classFilter"
    );


  const keyword =
    (
      searchElement?.value ||
      ""
    )
      .trim()
      .toLowerCase();


  const grade =
    gradeElement?.value ||
    "";


  const className =
    classElement?.value ||
    "";


  const filtered =
    allStudents.filter(
      student => {

        const searchTarget =
          [
            student.student_no,
            student.name
          ]
            .filter(
              value =>
                value !== null &&
                value !== undefined
            )
            .join(
              " "
            )
            .toLowerCase();


        if (
          keyword &&
          !searchTarget.includes(
            keyword
          )
        ) {

          return false;

        }


        if (
          grade &&
          student.grade !==
            grade
        ) {

          return false;

        }


        if (
          className &&
          student.class_name !==
            className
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
          colspan="6"
          style="
            text-align:center;
            padding:30px;
            color:#777;
          "
        >

          該当する生徒がいません。

        </td>

      </tr>

    `;

    return;

  }


  tbody.innerHTML =
    filtered
      .map(
        createStudentRow
      )
      .join(
        ""
      );

}


/* =========================================================
   ROW
========================================================= */

function createStudentRow(
  student
) {

  const status =
    student.active
      ? `
        <span
          style="
            color:#16834b;
            font-weight:700;
          "
        >
          在籍
        </span>
      `
      : `
        <span
          style="
            color:#c62828;
            font-weight:700;
          "
        >
          無効
        </span>
      `;


  return `

    <tr>


      <td>

        <strong>
          ${escapeHtml(
            student.student_no ||
            ""
          )}
        </strong>

      </td>


      <td>

        ${escapeHtml(
          student.name ||
          ""
        )}

      </td>


      <td>

        ${escapeHtml(
          student.grade ||
          ""
        )}

      </td>


      <td>

        ${escapeHtml(
          student.class_name ||
          ""
        )}

      </td>


      <td>

        ${status}

      </td>


      <td>

        <div class="student-row-actions">
        <a href="/teacher/students/edit?id=${encodeURIComponent(student.id)}" class="btn">編集</a>
        <button type="button" class="btn student-account-action ${student.auth_user_id?"student-password-reset":"student-account-create"}" data-student-id="${escapeHtml(student.id)}" data-student-name="${escapeHtml(student.name||"")}">${student.auth_user_id?"ログイン情報を再設定":"アカウント作成"}</button>
        </div>

      </td>


    </tr>

  `;

}


/* =========================================================
   SORT
========================================================= */


function handleStudentAccountAction(event) {
  const createButton = event.target.closest(".student-account-create");
  if (createButton) { openStudentAccountDialog(createButton); return; }
  openPasswordResetDialog(event);
}
function openStudentAccountDialog(button) {
  const dialog=document.getElementById("studentAccountDialog");
  document.getElementById("createStudentId").value=button.dataset.studentId||"";
  document.getElementById("createStudentName").textContent=button.dataset.studentName||"対象生徒";
  document.getElementById("studentAccountEmail").value="";
  document.getElementById("studentAccountPassword").value="";
  document.getElementById("studentAccountPasswordConfirm").value="";
  const message=document.getElementById("studentAccountMessage");
  message.textContent="";message.className="password-reset-message";
  dialog?.showModal();
}
async function submitStudentAccountCreate(event) {
  event.preventDefault();
  const studentId=document.getElementById("createStudentId").value;
  const email=document.getElementById("studentAccountEmail").value.trim();
  const password=document.getElementById("studentAccountPassword").value;
  const confirm=document.getElementById("studentAccountPasswordConfirm").value;
  const button=document.getElementById("submitStudentAccount");
  const message=document.getElementById("studentAccountMessage");
  if(password.length<8){message.textContent="初期パスワードは8文字以上で入力してください。";message.className="password-reset-message error";return;}
  if(password!==confirm){message.textContent="確認用パスワードが一致しません。";message.className="password-reset-message error";return;}
  button.disabled=true;button.textContent="作成中...";message.textContent="";
  try{
    const {data,error}=await DB.functions.invoke("create-student-account",{body:{student_id:studentId,email,password}});
    if(error){let detail=null;try{detail=await error.context?.json?.();}catch(_){}throw new Error(detail?.error||error.message||"アカウントを作成できませんでした。");}
    if(!data?.success)throw new Error(data?.error||"アカウントを作成できませんでした。");
    message.textContent="ログインアカウントを作成し、生徒情報に紐付けました。";
    message.className="password-reset-message success";
    await loadStudents();
    setTimeout(()=>document.getElementById("studentAccountDialog")?.close(),1400);
  }catch(error){console.error("student account create:",error);message.textContent=error.message||"アカウントを作成できませんでした。";message.className="password-reset-message error";}
  finally{button.disabled=false;button.textContent="アカウントを作成";}
}
function generateStudentPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%_-";
  const random = new Uint32Array(18);
  crypto.getRandomValues(random);
  const password = Array.from(random, value => alphabet[value % alphabet.length]).join("");
  document.getElementById("newStudentPassword").value = password;
  document.getElementById("confirmStudentPassword").value = password;
  const show = document.getElementById("showStudentPassword");
  if (show) show.checked = true;
  document.getElementById("newStudentPassword").type = "text";
  document.getElementById("confirmStudentPassword").type = "text";
}

function openPasswordResetDialog(event) {
  const button=event.target.closest(".student-password-reset");
  if(!button||button.disabled)return;
  const dialog=document.getElementById("passwordResetDialog");
  document.getElementById("resetStudentId").value=button.dataset.studentId||"";
  document.getElementById("resetStudentName").textContent=button.dataset.studentName||"対象生徒";
  document.getElementById("newStudentPassword").value="";
  document.getElementById("confirmStudentPassword").value="";
  const message=document.getElementById("passwordResetMessage");
  message.textContent="";message.className="password-reset-message";
  const show=document.getElementById("showStudentPassword");if(show)show.checked=false;
  document.getElementById("newStudentPassword").type="password";
  document.getElementById("confirmStudentPassword").type="password";
  dialog?.showModal();
}
async function submitStudentPasswordReset(event) {
  event.preventDefault();
  const studentId=document.getElementById("resetStudentId").value;
  const password=document.getElementById("newStudentPassword").value;
  const confirmPassword=document.getElementById("confirmStudentPassword").value;
  const button=document.getElementById("submitPasswordReset");
  const message=document.getElementById("passwordResetMessage");
  if(password.length<8){message.textContent="パスワードは8文字以上で入力してください。";return;}
  if(password!==confirmPassword){message.textContent="確認用パスワードが一致しません。";return;}
  button.disabled=true;button.textContent="更新中...";message.textContent="";
  try{
    const {data,error}=await DB.functions.invoke("reset-student-password",{body:{student_id:studentId,new_password:password}});
    if(error){let detail=null;try{detail=await error.context?.json?.();}catch(_){}throw new Error(detail?.error||error.message||"パスワードを更新できませんでした。");}
    if(!data?.success)throw new Error(data?.error||"パスワードを更新できませんでした。");
    message.textContent="パスワードを再設定しました。新しいパスワードを本人に安全な方法で伝えてください。";
    message.className="password-reset-message success";
    document.getElementById("newStudentPassword").value="";
    document.getElementById("confirmStudentPassword").value="";
    setTimeout(()=>document.getElementById("passwordResetDialog")?.close(),1600);
  }catch(error){console.error("student password reset:",error);message.textContent=error.message||"パスワードを更新できませんでした。";message.className="password-reset-message error";}
  finally{button.disabled=false;button.textContent="この内容で再設定";}
}

function compareValues(
  a,
  b
) {

  return String(
    a
  ).localeCompare(
    String(
      b
    ),
    "ja",
    {
      numeric:true
    }
  );

}


/* =========================================================
   ERROR
========================================================= */

function renderError(
  errorMessage
) {

  const tbody =
    document.getElementById(
      "studentRows"
    );


  if (!tbody) {

    return;

  }


  tbody.innerHTML = `

    <tr>

      <td
        colspan="6"
        style="
          text-align:center;
          padding:30px;
          color:#c62828;
        "
      >

        ${escapeHtml(
          errorMessage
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
