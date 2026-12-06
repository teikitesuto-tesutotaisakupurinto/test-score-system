
"use strict";

/* =========================================================
   答案クロップ

   流れ
   ---------------------------------------------------------
   テスト選択
      ↓
   生徒答案一覧
      ↓
   答案選択
      ↓
   layout_boxes の answer 枠を表示
      ↓
   元答案からクロップ
      ↓
   answer_regions に保存

   注意
   ---------------------------------------------------------
   ・QR / 氏名 / 大問 / 小計 / 合計はクロップ対象外
   ・answer枠だけを採用
   ・生徒名はクロップ設定画面では表示してよい
   ・採点画面では表示しない
========================================================= */

let DB = null;

let tests = [];

let selectedTestId = null;

let answers = [];

let selectedAnswer = null;

let pages = [];
let templatePages = [];

let boxes = [];

let regions = [];

let selectedBox = null;

let dragState = null;


/* =========================================================
   DOM
========================================================= */

const testSelect =
  document.getElementById(
    "testSelect"
  );

const answerSelect =
  document.getElementById(
    "answerSelect"
  );

const loadButton =
  document.getElementById(
    "loadButton"
  );

const saveButton =
  document.getElementById(
    "saveButton"
  );

const deleteButton =
  document.getElementById(
    "deleteButton"
  );

const viewer =
  document.getElementById(
    "viewer"
  );

const regionList =
  document.getElementById(
    "regionList"
  );

const statusElement =
  document.getElementById(
    "status"
  );


/* =========================================================
   INIT
========================================================= */

document.addEventListener(
  "DOMContentLoaded",
  initialize
);


async function initialize() {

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


    await loadTests();


    selectTestFromUrl();


  } catch (error) {

    console.error(
      "answers-regions:",
      error
    );


    setStatus(
      error.message ||
      "答案クロップ画面を起動できませんでした。",
      true
    );

  }

}


/* =========================================================
   EVENTS
========================================================= */

function setupEvents() {

  testSelect?.addEventListener(
    "change",
    async () => {

      selectedTestId =
        testSelect.value ||
        null;


      selectedAnswer =
        null;

      pages =
        [];

      boxes =
        [];

      regions =
        [];

      selectedBox =
        null;


      resetAnswerSelect();


      if (!selectedTestId) {

        return;

      }


      await loadAnswers();

    }
  );


  answerSelect?.addEventListener(
    "change",
    () => {

      const answerId =
        answerSelect.value;


      selectedAnswer =
        answers.find(
          answer =>
            answer.id ===
            answerId
        ) ||
        null;


      loadSelectedAnswer();

    }
  );


  loadButton?.addEventListener(
    "click",
    loadSelectedAnswer
  );


  saveButton?.addEventListener(
    "click",
    saveRegions
  );


  deleteButton?.addEventListener(
    "click",
    deleteSelected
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
   URL
========================================================= */

function selectTestFromUrl() {

  const params =
    new URLSearchParams(
      location.search
    );


  const requested =
    params.get(
      "test"
    );


  if (!requested) {

    return;

  }


  if (
    !tests.some(
      test =>
        test.id ===
        requested
    )
  ) {

    return;

  }


  selectedTestId =
    requested;


  testSelect.value =
    requested;


  loadAnswers();

}


/* =========================================================
   TESTS
========================================================= */

async function loadTests() {

  const {
    data,
    error
  } =
    await DB
      .from(
        "tests"
      )
      .select(
        `
        id,
        name,
        subject,
        grade,
        class_name
        `
      )
      .order(
        "created_at",
        {
          ascending:false
        }
      );


  if (error) {

    throw error;

  }


  tests =
    data || [];


  testSelect.innerHTML = `

    <option value="">
      テストを選択してください
    </option>

    ${
      tests
        .map(
          test => `

            <option
              value="${escapeHtml(
                test.id
              )}"
            >

              ${escapeHtml(
                [
                  test.name,
                  test.subject,
                  test.grade,
                  test.class_name
                ]
                  .filter(Boolean)
                  .join(" / ")
              )}

            </option>

          `
        )
        .join("")
    }

  `;

}


/* =========================================================
   ANSWERS
========================================================= */

async function loadAnswers() {

  if (!selectedTestId) {

    return;

  }


  setStatus(
    "答案一覧を読み込んでいます..."
  );


  const {
    data,
    error
  } =
    await DB
      .from(
        "answer_sheets"
      )
      .select(
        `
        id,
        test_id,
        student_id,
        status,
        qr_value,
        created_at,
        students(
          student_no,
          name
        )
        `
      )
      .eq(
        "test_id",
        selectedTestId
      )
      .not(
        "student_id",
        "is",
        null
      )
      .in(
        "status",
        [
          "matched",
          "uploaded",
          "marking",
          "marked"
        ]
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


  answers =
    data || [];


  answerSelect.disabled =
    false;


  answerSelect.innerHTML = `

    <option value="">
      答案を選択してください
    </option>

    ${
      answers
        .map(
          (
            answer,
            index
          ) => `

            <option
              value="${escapeHtml(
                answer.id
              )}"
            >

              答案 ${String(
                index + 1
              ).padStart(
                3,
                "0"
              )}

              ${
                answer.students?.student_no
                  ? ` / ${escapeHtml(
                      answer.students.student_no
                    )}`
                  : ""
              }

              ${
                answer.students?.name
                  ? ` / ${escapeHtml(
                      answer.students.name
                    )}`
                  : ""
              }

            </option>

          `
        )
        .join("")
    }

  `;


  setStatus(
    `${answers.length}件の答案があります。`
  );

}


/* =========================================================
   LOAD ANSWER
========================================================= */

async function loadSelectedAnswer() {

  if (!selectedAnswer) {

    return;

  }


  setStatus(
    "答案と解答欄を読み込んでいます..."
  );


  pages =
    [];

  boxes =
    [];

  regions =
    [];

  selectedBox =
    null;


  await loadPages();

  await loadBoxes();

  await loadRegions();


  await renderViewer();

  renderRegionList();


  saveButton.disabled =
    false;

  deleteButton.disabled =
    false;


  setStatus(
    "青い枠を確認してください。保存すると答案クロップを生成します。"
  );

}


/* =========================================================
   PAGES
========================================================= */

async function loadPages() {

  const {
    data,
    error
  } =
    await DB
      .from(
        "answer_sheet_pages"
      )
      .select(
        `
        id,
        answer_sheet_id,
        page_no,
        file_path,
        width_px,
        height_px
        `
      )
      .eq(
        "answer_sheet_id",
        selectedAnswer.id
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

  const { data: templateData, error: templateError } = await DB
    .from("test_pages")
    .select("page_no,width_px,height_px")
    .eq("test_id", selectedTestId);
  if (templateError) throw templateError;
  templatePages = templateData || [];

  if (!pages.length) {

    throw new Error(
      "答案ページがありません。"
    );

  }

}


/* =========================================================
   BOXES
========================================================= */

async function loadBoxes() {

  const {
    data,
    error
  } =
    await DB
      .from(
        "layout_boxes"
      )
      .select(
        `
        id,
        page_no,
        box_type,
        box_role,
        label,
        points,
        x,
        y,
        width,
        height,
        sort_order
        `
      )
      .eq(
        "test_id",
        selectedTestId
      )
      .eq(
        "box_type",
        "answer"
      )
      .order(
        "page_no",
        {
          ascending:true
        }
      )
      .order(
        "sort_order",
        {
          ascending:true
        }
      );


  if (error) {

    throw error;

  }


  const excluded =
    new Set([
      "QR",
      "氏名",
      "合計",
      "小計"
    ]);


  boxes =
    (data || [])
      .filter(
        box =>
          !["major", "minor"].includes(box.box_role) &&
          !excluded.has(
            String(
              box.label ||
              ""
            ).trim()
          )
      );

}


/* =========================================================
   REGIONS
========================================================= */

async function loadRegions() {

  const {
    data,
    error
  } =
    await DB
      .from(
        "answer_regions"
      )
      .select(
        `
        id,
        answer_sheet_id,
        layout_box_id,
        page_no,
        image_path,
        x,
        y,
        width,
        height
        `
      )
      .eq(
        "answer_sheet_id",
        selectedAnswer.id
      );


  if (error) {

    throw error;

  }


  regions =
    data || [];

}


/* =========================================================
   VIEWER
========================================================= */

async function renderViewer() {

  viewer.innerHTML =
    "";


  for (
    const page
    of pages
  ) {

    const wrapper =
      document.createElement(
        "div"
      );


    wrapper.className =
      "page";


    const image =
      await createPageImage(
        page
      );


    wrapper.appendChild(
      image
    );


    const layer =
      document.createElement(
        "div"
      );


    layer.className =
      "page-layer";


    wrapper.appendChild(
      layer
    );


    viewer.appendChild(
      wrapper
    );


    boxes
      .filter(
        box =>
          Number(
            box.page_no
          ) ===
          Number(
            page.page_no
          )
      )
      .forEach(
        box => {

          const region =
            regions.find(
              item =>
                item.layout_box_id ===
                box.id
            );


          renderBox(
            layer,
            page,
            box,
            region,
            image
          );

        }
      );

  }

}


/* =========================================================
   PAGE IMAGE
========================================================= */

async function createPageImage(
  page
) {

  const {
    data,
    error
  } =
    await DB
      .storage
      .from(
        "test-files"
      )
      .createSignedUrl(
        page.file_path,
        1800
      );


  if (
    error ||
    !data?.signedUrl
  ) {

    throw new Error(
      "答案画像を取得できませんでした。"
    );

  }


  const image =
    document.createElement(
      "img"
    );


  image.src =
    data.signedUrl;


  image.alt =
    `答案 ${page.page_no}ページ`;


  await waitImage(
    image
  );


  return image;

}


/* =========================================================
   BOX
========================================================= */

function renderBox(
  layer,
  page,
  box,
  region,
  image
) {

  const element =
    document.createElement(
      "div"
    );


  element.className =
    "region-box";


  element.dataset.boxId =
    box.id;


  const sourceWidth = Number(image?.naturalWidth) || Number(page.width_px) || 1;
  const sourceHeight = Number(image?.naturalHeight) || Number(page.height_px) || 1;
  const template = templatePages.find(row => Number(row.page_no) === Number(page.page_no));
  const mappedBox = mapTemplateRectToScan(
    { x: Number(box.x), y: Number(box.y), width: Number(box.width), height: Number(box.height) },
    Number(template?.width_px) || sourceWidth,
    Number(template?.height_px) || sourceHeight,
    sourceWidth,
    sourceHeight
  );

  const x = region ? Number(region.x) : mappedBox.x;
  const y = region ? Number(region.y) : mappedBox.y;
  const width = region ? Number(region.width) : mappedBox.width;
  const height = region ? Number(region.height) : mappedBox.height;


  element.style.left =
    `${x / sourceWidth * 100}%`;


  element.style.top =
    `${y / sourceHeight * 100}%`;


  element.style.width =
    `${width / sourceWidth * 100}%`;


  element.style.height =
    `${height / sourceHeight * 100}%`;


  if (
    selectedBox?.id ===
    box.id
  ) {

    element.classList.add(
      "selected"
    );

  }


  const label =
    document.createElement(
      "div"
    );


  label.className =
    "region-label";


  label.textContent =
    box.label ||
    "解答欄";


  element.appendChild(
    label
  );


  const handle =
    document.createElement(
      "div"
    );


  handle.className =
    "region-handle";


  element.appendChild(
    handle
  );


  element.addEventListener(
    "pointerdown",
    event => {

      event.stopPropagation();


      selectedBox =
        box;


      if (
        event.target ===
        handle
      ) {

        beginResize(
          event,
          element,
          page,
          box
        );

      } else {

        beginMove(
          event,
          element,
          page,
          box
        );

      }

    }
  );


  layer.appendChild(
    element
  );

}


/* =========================================================
   MOVE
========================================================= */

function getCropPointerTransform(element, page) {
  const layer = element.parentElement;
  const image = layer?.previousElementSibling;
  const rect = layer.getBoundingClientRect();
  const scanWidth = Number(image?.naturalWidth) || Number(page.width_px);
  const scanHeight = Number(image?.naturalHeight) || Number(page.height_px);
  const template = templatePages.find(row => Number(row.page_no) === Number(page.page_no));
  const templateWidth = Number(template?.width_px) || scanWidth;
  const templateHeight = Number(template?.height_px) || scanHeight;
  const directError = Math.abs(Math.log((scanWidth / scanHeight) / (templateWidth / templateHeight)));
  const rotatedError = Math.abs(Math.log((scanWidth / scanHeight) / (templateHeight / templateWidth)));
  return { rect, scanWidth, scanHeight, templateWidth, templateHeight, rotated: rotatedError + 0.015 < directError };
}

function beginMove(
  event,
  element,
  page,
  box
) {

  const startX =
    event.clientX;


  const startY =
    event.clientY;


  const originalX =
    Number(
      box.x
    ) || 0;


  const originalY =
    Number(
      box.y
    ) || 0;


  const transform = getCropPointerTransform(element, page);
  const { rect, templateWidth, templateHeight, rotated } = transform;

  const move =
    moveEvent => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const deltaX = rotated ? dy * templateWidth / rect.height : dx * templateWidth / rect.width;
      const deltaY = rotated ? -dx * templateHeight / rect.width : dy * templateHeight / rect.height;
      box.x = Math.max(0, originalX + deltaX);
      box.y = Math.max(0, originalY + deltaY);

      // ドラッグ中にビューア全体を再生成すると、ポインター対象が破棄され
      // クロップ枠が飛ぶ・操作が途切れる。既存要素だけを更新する。
      updateRegionElement(element, page, box);

    };


  const up =
    () => {

      document.removeEventListener(
        "pointermove",
        move
      );

      document.removeEventListener(
        "pointerup",
        up
      );

      renderRegionList();

    };


  document.addEventListener(
    "pointermove",
    move
  );


  document.addEventListener(
    "pointerup",
    up
  );

}


/* =========================================================
   RESIZE
========================================================= */

function beginResize(
  event,
  element,
  page,
  box
) {

  const startX =
    event.clientX;


  const startY =
    event.clientY;


  const originalWidth =
    Number(
      box.width
    ) || 1;


  const originalHeight =
    Number(
      box.height
    ) || 1;


  const transform = getCropPointerTransform(element, page);
  const { rect, templateWidth, templateHeight, rotated } = transform;

  const move =
    moveEvent => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const deltaWidth = rotated ? dy * templateWidth / rect.height : dx * templateWidth / rect.width;
      const deltaHeight = rotated ? -dx * templateHeight / rect.width : dy * templateHeight / rect.height;
      box.width = Math.max(5, originalWidth + deltaWidth);
      box.height = Math.max(5, originalHeight + deltaHeight);

      // リサイズ中もDOMを差し替えず、選択中の枠だけ再描画する。
      updateRegionElement(element, page, box);

    };


  const up =
    () => {

      document.removeEventListener(
        "pointermove",
        move
      );

      document.removeEventListener(
        "pointerup",
        up
      );

      renderRegionList();

    };


  document.addEventListener(
    "pointermove",
    move
  );


  document.addEventListener(
    "pointerup",
    up
  );

}


function updateRegionElement(element, page, box) {
  const image = element?.parentElement?.previousElementSibling;
  const imageWidth = Number(image?.naturalWidth) || Number(page.width_px);
  const imageHeight = Number(image?.naturalHeight) || Number(page.height_px);
  const template = templatePages.find(row => Number(row.page_no) === Number(page.page_no));
  const templateWidth = Number(template?.width_px) || imageWidth;
  const templateHeight = Number(template?.height_px) || imageHeight;
  if (!imageWidth || !imageHeight || !templateWidth || !templateHeight) return;
  const mapped = mapTemplateRectToScan(
    { x: Number(box.x), y: Number(box.y), width: Number(box.width), height: Number(box.height) },
    templateWidth, templateHeight, imageWidth, imageHeight
  );
  element.style.left = `${mapped.x / imageWidth * 100}%`;
  element.style.top = `${mapped.y / imageHeight * 100}%`;
  element.style.width = `${mapped.width / imageWidth * 100}%`;
  element.style.height = `${mapped.height / imageHeight * 100}%`;
}

function mapTemplateRectToScan(rect, templateWidth, templateHeight, imageWidth, imageHeight) {
  const x = Number(rect.x), y = Number(rect.y), width = Number(rect.width), height = Number(rect.height);
  if (![x, y, width, height, templateWidth, templateHeight, imageWidth, imageHeight].every(Number.isFinite) ||
      templateWidth <= 0 || templateHeight <= 0 || imageWidth <= 0 || imageHeight <= 0 || width <= 0 || height <= 0) {
    throw new Error("枠または画像の座標・サイズが不正です。");
  }
  const directError = Math.abs(Math.log((imageWidth / imageHeight) / (templateWidth / templateHeight)));
  const rotatedError = Math.abs(Math.log((imageWidth / imageHeight) / (templateHeight / templateWidth)));
  if (rotatedError + 0.015 < directError) {
    const sx = imageWidth / templateHeight, sy = imageHeight / templateWidth;
    return { x: (templateHeight - y - height) * sx, y: x * sy, width: height * sx, height: width * sy };
  }
  const sx = imageWidth / templateWidth, sy = imageHeight / templateHeight;
  return { x: x * sx, y: y * sy, width: width * sx, height: height * sy };
}

/* =========================================================
   SAVE
========================================================= */

async function saveRegions() {

  if (!selectedAnswer) {
    return;
  }

  if (!pages.length || !boxes.length) {
    setStatus("答案ページまたは解答欄がありません。ページ登録と枠設定を確認してください。", true);
    return;
  }

  setStatus("答案クロップを生成しています...");
  saveButton.disabled = true;

  const newPaths = [];
  let oldRegions = [];
  let oldRowsDeleted = false;
  let newRowsInserted = false;

  try {
    // 既存データは新しいクロップの生成が完了するまで保持する。
    const {
      data: existingRows,
      error: existingError
    } = await DB
      .from("answer_regions")
      .select("*")
      .eq("answer_sheet_id", selectedAnswer.id);

    if (existingError) throw existingError;
    oldRegions = existingRows || [];

    const newRows = [];

    for (const page of pages) {
      const pageBoxes = boxes.filter(
        box => Number(box.page_no) === Number(page.page_no)
      );

      if (!pageBoxes.length) continue;

      const {
        data: sourceBlob,
        error: downloadError
      } = await DB
        .storage
        .from("test-files")
        .download(page.file_path);

      if (downloadError) throw downloadError;

      const image = await blobToImage(sourceBlob);
      const template = templatePages.find(row => Number(row.page_no) === Number(page.page_no));
      const templateWidth = Number(template?.width_px);
      const templateHeight = Number(template?.height_px);
      if (!templateWidth || !templateHeight || !image.naturalWidth || !image.naturalHeight) {
        throw new Error(`答案ページ ${page.page_no} または基準用紙の画像サイズを取得できません。`);
      }

      for (const box of pageBoxes) {
        const mapped = mapTemplateRectToScan(
          { x: Number(box.x), y: Number(box.y), width: Number(box.width), height: Number(box.height) },
          templateWidth, templateHeight, image.naturalWidth, image.naturalHeight
        );
        const x = clamp(mapped.x, 0, image.naturalWidth - 1);
        const y = clamp(mapped.y, 0, image.naturalHeight - 1);
        const width = clamp(mapped.width, 1, image.naturalWidth - x);
        const height = clamp(mapped.height, 1, image.naturalHeight - y);

        if (width <= 0 || height <= 0) {
          throw new Error(`「${box.label || "解答欄"}」の枠サイズが不正です。`);
        }

        const cropCanvas = document.createElement("canvas");
        cropCanvas.width = Math.max(1, Math.round(width));
        cropCanvas.height = Math.max(1, Math.round(height));

        const context = cropCanvas.getContext("2d");
        if (!context) {
          throw new Error("答案クロップ用Canvasを作成できませんでした。");
        }

        const sx = x, sy = y, sw = width, sh = height;

        context.drawImage(
          image,
          sx,
          sy,
          sw,
          sh,
          0,
          0,
          cropCanvas.width,
          cropCanvas.height
        );

        const blob = await canvasToBlob(cropCanvas);
        if (!blob) {
          throw new Error("答案クロップ画像を生成できませんでした。");
        }

        const token = window.crypto?.randomUUID
          ? window.crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const path = [
          selectedTestId,
          selectedAnswer.id,
          `${box.id}-${token}.png`
        ].join("/");

        const { error: uploadError } = await DB
          .storage
          .from("student-answers")
          .upload(path, blob, {
            contentType: "image/png",
            upsert: false
          });

        if (uploadError) throw uploadError;
        newPaths.push(path);

        newRows.push({
          answer_sheet_id: selectedAnswer.id,
          layout_box_id: box.id,
          page_no: page.page_no,
          image_path: path,
          x,
          y,
          width,
          height
        });
      }
    }

    if (!newRows.length) {
      throw new Error("クロップ対象の解答欄がありません。枠設定を確認してください。");
    }

    // 新画像をすべて生成してから、旧行を入れ替える。
    if (oldRegions.length) {
      const { error: deleteError } = await DB
        .from("answer_regions")
        .delete()
        .eq("answer_sheet_id", selectedAnswer.id);

      if (deleteError) throw deleteError;
      oldRowsDeleted = true;
    }

    const {
      data: insertedRows,
      error: insertError
    } = await DB
      .from("answer_regions")
      .insert(newRows)
      .select();

    if (insertError) throw insertError;

    newRowsInserted = true;
    regions = insertedRows || [];

    // 新しい行が確実に登録された後で旧画像だけを削除する。
    const oldPaths = oldRegions
      .map(region => region.image_path)
      .filter(Boolean);

    if (oldPaths.length) {
      const { error: cleanupError } = await DB
        .storage
        .from("student-answers")
        .remove(oldPaths);

      if (cleanupError) {
        console.warn("旧クロップ画像の後片付けに失敗しました。", cleanupError);
      }
    }

    setStatus(`${regions.length}個の答案クロップを保存しました。`);
    renderRegionList();

  } catch (error) {
    console.error("save regions:", error);

    // 旧行を削除した後に新規登録が失敗した場合は旧行を復元する。
    if (oldRowsDeleted && !newRowsInserted && oldRegions.length) {
      const { error: restoreError } = await DB
        .from("answer_regions")
        .insert(oldRegions);

      if (restoreError) {
        console.error("既存クロップ行の復元にも失敗しました。", restoreError);
      }
    }

    // 新しい行が確定していない場合に限り、新規アップロード分を削除する。
    if (!newRowsInserted && newPaths.length) {
      const { error: cleanupError } = await DB
        .storage
        .from("student-answers")
        .remove(newPaths);

      if (cleanupError) {
        console.warn("一時クロップ画像の削除に失敗しました。", cleanupError);
      }
    }

    setStatus(
      error.message || "答案クロップの保存に失敗しました。",
      true
    );

  } finally {
    saveButton.disabled = false;
  }

}


/* =========================================================
   DELETE
========================================================= */

async function deleteSelected() {

  if (!selectedBox || !selectedAnswer) {

    setStatus(
      "削除する解答欄を選択してください。",
      true
    );

    return;

  }


  const region =
    regions.find(
      item =>
        item.layout_box_id ===
        selectedBox.id
    );


  if (!region) {

    selectedBox =
      null;


    await renderViewer();

    return;

  }


  try {

    const {
      error
    } =
      await DB
        .from(
          "answer_regions"
        )
        .delete()
        .eq(
          "id",
          region.id
        );


    if (error) {

      throw error;

    }


    if (
      region.image_path
    ) {

      await DB
        .storage
        .from(
          "student-answers"
        )
        .remove([
          region.image_path
        ]);

    }


    regions =
      regions.filter(
        item =>
          item.id !==
          region.id
      );


    selectedBox =
      null;


    await renderViewer();

    renderRegionList();


    setStatus(
      "選択したクロップを削除しました。"
    );


  } catch (error) {

    setStatus(
      error.message ||
      "クロップ削除に失敗しました。",
      true
    );

  }

}


/* =========================================================
   LIST
========================================================= */

function renderRegionList() {

  if (!regionList) {

    return;

  }


  if (!boxes.length) {

    regionList.innerHTML = `

      <div class="empty">
        解答欄がありません。
      </div>

    `;

    return;

  }


  regionList.innerHTML =
    "";


  boxes.forEach(
    box => {

      const region =
        regions.find(
          item =>
            item.layout_box_id ===
            box.id
        );


      const row =
        document.createElement(
          "div"
        );


      row.className =
        "region-row";


      if (
        selectedBox?.id ===
        box.id
      ) {

        row.classList.add(
          "selected"
        );

      }


      const label =
        document.createElement(
          "div"
        );


      label.textContent =
        [
          box.label ||
          "解答欄",
          `P${box.page_no}`
        ].join(
          " / "
        );


      const state =
        document.createElement(
          "div"
        );


      state.textContent =
        region
          ? "クロップ済み"
          : "未作成";


      const button =
        document.createElement(
          "button"
        );


      button.type =
        "button";


      button.className =
        "btn";


      button.textContent =
        "選択";


      button.addEventListener(
        "click",
        async () => {

          selectedBox =
            box;


          await renderViewer();

          renderRegionList();

        }
      );


      row.append(
        label,
        state,
        button
      );


      regionList.appendChild(
        row
      );

    }
  );

}


/* =========================================================
   RESET
========================================================= */

function resetAnswerSelect() {

  answerSelect.innerHTML = `

    <option value="">
      答案を選択してください
    </option>

  `;


  answerSelect.disabled =
    true;


  loadButton.disabled =
    true;


  saveButton.disabled =
    true;


  deleteButton.disabled =
    true;


  viewer.innerHTML = `

    <div class="empty">
      答案を表示してください。
    </div>

  `;


  regionList.innerHTML = `

    <div class="empty">
      答案を表示するとクロップ一覧が表示されます。
    </div>

  `;

}


/* =========================================================
   IMAGE
========================================================= */

function blobToImage(
  blob
) {

  return new Promise(
    (
      resolve,
      reject
    ) => {

      const url =
        URL.createObjectURL(
          blob
        );


      const image =
        new Image();


      image.onload =
        () => {

          URL.revokeObjectURL(
            url
          );


          resolve(
            image
          );

        };


      image.onerror =
        () => {

          URL.revokeObjectURL(
            url
          );


          reject(
            new Error(
              "答案画像を読み込めませんでした。"
            )
          );

        };


      image.src =
        url;

    }
  );

}


function waitImage(
  image
) {

  return new Promise(
    (
      resolve,
      reject
    ) => {

      if (
        image.complete &&
        image.naturalWidth
      ) {

        resolve();

        return;

      }


      image.onload =
        resolve;


      image.onerror =
        () =>
          reject(
            new Error(
              "画像を読み込めませんでした。"
            )
          );

    }
  );

}


function canvasToBlob(
  canvas
) {

  return new Promise(
    (
      resolve,
      reject
    ) => {

      canvas.toBlob(
        blob => {

          if (!blob) {

            reject(
              new Error(
                "クロップ画像を作成できませんでした。"
              )
            );

            return;

          }


          resolve(
            blob
          );

        },
        "image/png",
        1
      );

    }
  );

}


/* =========================================================
   UTIL
========================================================= */

function clamp(
  value,
  min,
  max
) {

  return Math.min(
    Math.max(
      value,
      min
    ),
    max
  );

}


function setStatus(
  text,
  error = false
) {

  statusElement.textContent =
    text;


  statusElement.className =
    error
      ? "status error"
      : "status";

}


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
