/* =========================================================
   テスト成績システム
   js/teacher/test-pages.js

   解答用紙登録 + 枠設定
   ---------------------------------------------------------
   ・PDF / 画像アップロード
   ・test-files Storage
   ・test_pages
   ・layout_boxes
   ・大問 / 小問 / 解答欄 / QR / 小計 / 合計
   ・氏名 / 生徒番号 / 説明 / その他
   ・手動ドラッグ
   ・移動
   ・リサイズ
   ・削除
   ・自動枠検出
   ・検出候補クリック
========================================================= */

(function () {

  "use strict";


  /* =======================================================
     STATE
  ======================================================= */

  let selectedTestId = null;
  let selectedSubjectId = null;

  let pages = [];

  let boxes = [];

  let candidates = [];

  let selectedBoxId = null;
  let majorFramesUnlocked = false;

  let drawing = false;

  let drawingPointerId = null;

  let drawStart = null;

  let drawPage = null;

  let drawLayer = null;

  let drawPreview = null;

  let dragMode = null;

  let dragPointerId = null;

  let dragBoxId = null;

  let dragStart = null;

  let dragOriginal = null;

  let pdfPromise = null;


  /* =======================================================
     DOM
  ======================================================= */

  const viewer =
    document.getElementById("viewer");

  const statusElement =
    document.getElementById("status");

  const answerFile =
    document.getElementById("answerFile");

  const uploadButton =
    document.getElementById("uploadButton");

  const saveButton =
    document.getElementById("saveButton");

  const backButton =
    document.getElementById("backButton");

  const boxPanel =
    document.getElementById("boxPanel");

  const boxRole =
    document.getElementById("boxRole");

  const parentInfo =
    document.getElementById("parentInfo");
  const parentBoxSelect = document.getElementById("parentBoxSelect");

  const applyButton =
    document.getElementById("applyButton");

  const deleteSelectedButton =
    document.getElementById(
      "deleteSelectedButton"
    );

  const closePanelButton =
    document.getElementById(
      "closePanelButton"
    );

  const detectButton =
    document.getElementById(
      "detectButton"
    );

  const detectButtonTop =
    document.getElementById(
      "detectButtonTop"
    );

  const boxCoordinateInputs = {
    x: document.getElementById("boxX"),
    y: document.getElementById("boxY"),
    width: document.getElementById("boxWidth"),
    height: document.getElementById("boxHeight")
  };
  const toggleMajorFramesButton = document.getElementById("toggleMajorFramesButton");


  /* =======================================================
     DB TYPES
  ======================================================= */

  const ALLOWED_BOX_TYPES = [
    "answer",
    "qr"
  ];


  /* =======================================================
     ROLES
  ======================================================= */

  const ROLE_INFO = {

    major: {
      label: "大問",
      boxType: "answer"
    },

    minor: {
      label: "小問",
      boxType: "answer"
    },

    answer: {
      label: "解答欄",
      boxType: "answer"
    },

    qr: {
      label: "QRシール",
      boxType: "qr"
    },

    subtotal: {
      label: "小計",
      boxType: "answer"
    },

    total: {
      label: "合計",
      boxType: "answer"
    },

instruction: {
      label: "説明",
      boxType: "other"
    },

    other: {
      label: "その他",
      boxType: "other"
    }

  };


  /* =======================================================
     INIT
  ======================================================= */

  document.addEventListener(
    "DOMContentLoaded",
    initialize
  );


  async function initialize() {

    // クリックイベントは認証確認より先に必ず登録する。
    // requireRole が失敗・未完了のときに、ボタンが無反応になる状態を防ぐ。
    setupEvents();

    setStatus("ログイン状態とテスト情報を確認しています...");

    try {

      const auth =
        await requireRole("teacher");


      if (!auth) {

        setStatus("先生としてログインできていません。再ログインしてください。", true);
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


      const params =
        new URLSearchParams(
          window.location.search
        );


      selectedTestId = params.get("test") || window.__TEST_ID__ || null;
      selectedSubjectId = params.get("subject") || null;
      if (selectedTestId && !selectedSubjectId) {
        const { data: subjectRows, error: subjectError } = await supabaseClient.from("test_subjects").select("id").eq("test_id", selectedTestId).order("sort_order", { ascending: true }).limit(1);
        if (subjectError) throw subjectError;
        selectedSubjectId = subjectRows?.[0]?.id || null;
      }
      if (!selectedSubjectId) throw new Error("このテストに教科が登録されていません。先に教科を登録してください。");


      openBoxPanel();

      updateRoleHelp();


      if (!selectedTestId) {

        setStatus(
          "テストIDがURLにありません。テスト一覧から対象テストの「解答用紙・枠設定」を開き直してください。",
          true
        );

        return;

      }


      await loadLayout();

      if (!pages.length) {
        setStatus("このテストには解答用紙がまだ登録されていません。PDFまたは画像を選択して「解答用紙を登録」を押してください。");
      }

    } catch (error) {

      console.error(
        "test-pages initialize:",
        error
      );


      showError(
        error.message ||
        "解答用紙・枠設定画面を読み込めませんでした。"
      );

    }

  }


  /* =======================================================
     EVENTS
  ======================================================= */

  function setupEvents() {

    uploadButton?.addEventListener(
      "click",
      uploadAnswerSheet
    );


    saveButton?.addEventListener(
      "click",
      saveBoxes
    );


    backButton?.addEventListener(
      "click",
      goBack
    );


    applyButton?.addEventListener(
      "click",
      applySelectedBox
    );


    deleteSelectedButton?.addEventListener(
      "click",
      deleteSelectedBox
    );


    closePanelButton?.addEventListener(
      "click",
      closeBoxPanel
    );


    boxRole?.addEventListener("change", () => {
      refreshParentOptions(getSelectedBox());
      updateRoleHelp();
    });


    parentBoxSelect?.addEventListener("change", applyParentSelection);


    document
      .getElementById("logoutButton")
      ?.addEventListener(
        "click",
        async () => {

          await logout();

        }
      );


    document.addEventListener(
      "keydown",
      handleKeyboard
    );

  }


  /* =======================================================
     LOAD
  ======================================================= */

  async function loadLayout() {

    setStatus(
      "解答用紙と枠設定を読み込んでいます..."
    );


    const {
      data: pageData,
      error: pageError
    } =
      await supabaseClient
        .from("test_pages")
        .select(`
          id,
          test_id,
          page_no,
          image_path,
          width_px,
          height_px,
          original_name
        `)
        .eq("test_id", selectedTestId)
        .eq("subject_id", selectedSubjectId)
        .order(
          "page_no",
          {
            ascending: true
          }
        );


    if (pageError) {

      throw new Error(
        `解答用紙の取得に失敗しました: ${pageError.message}`
      );

    }


    pages =
      pageData || [];


    /*
     * layout_boxes
     *
     * 階層用カラムが存在する環境に対応。
     */

    const {
      data: boxData,
      error: boxError
    } =
      await supabaseClient
        .from("layout_boxes")
        .select(`
          id,
          test_id,
          page_no,
          box_type,
          label,
          x,
          y,
          width,
          height,
          question_id,
          points,
          parent_box_id,
          major_no,
          minor_no,
          box_role,
          sort_order,
          subtotal_group
        `)
        .eq("test_id", selectedTestId)
        .eq("subject_id", selectedSubjectId)
        .order(
          "page_no",
          {
            ascending: true
          }
        )
        .order(
          "sort_order",
          {
            ascending: true
          }
        );


    if (boxError) {

      throw new Error(
        `枠設定の取得に失敗しました: ${boxError.message}`
      );

    }


    boxes =
      boxData || [];


    normalizeBoxes();

    rebuildHierarchy();

    await renderAllPages();


    if (!pages.length) {

      setStatus(
        "解答用紙を登録してください。"
      );

      return;

    }


    setStatus(
      `解答用紙 ${pages.length}ページ、枠 ${boxes.length}個を読み込みました。`
    );

  }


  /* =======================================================
     NORMALIZE
  ======================================================= */

  function normalizeBoxes() {

    boxes.forEach(
      box => {

        if (
          !ROLE_INFO[
            box.box_role
          ]
        ) {

          box.box_role =
            inferRole(box);

        }


        const info =
          ROLE_INFO[
            box.box_role
          ] ||
          ROLE_INFO.other;


        box.box_type =
          info.boxType;


        box.x =
          Number(box.x) || 0;


        box.y =
          Number(box.y) || 0;


        box.width =
          Number(box.width) || 10;


        box.height =
          Number(box.height) || 10;


        box.points =
          info.boxType === "answer"
            ? Number(box.points) || 0
            : null;



      }
    );

  }


  /* =======================================================
     SELECTED BOX
  ======================================================= */

  function getSelectedBox() {

    if (!selectedBoxId) {

      return null;

    }


    return (
      boxes.find(
        box =>
          box.id ===
          selectedBoxId
      ) ||
      null
    );

  }


  function selectBox(
    id
  ) {

    selectedBoxId =
      id;


    const box =
      getSelectedBox();


    if (
      box &&
      boxRole
    ) {

      boxRole.value =
        box.box_role;

    }


    updateAllLabels();

    refreshParentOptions(box);
    updateRoleHelp();
    syncBoxCoordinateInputs(box);
    updateAnswerFrameLockButton();

    openBoxPanel();

  }


  function updateAnswerFrameLockButton() {
    if (toggleMajorFramesButton) {
      toggleMajorFramesButton.textContent = majorFramesUnlocked ? "大問枠を固定" : "大問枠を編集";
      toggleMajorFramesButton.setAttribute("aria-pressed", majorFramesUnlocked ? "true" : "false");
    }
    const box = getSelectedBox();
    syncBoxCoordinateInputs(box);
  }

  toggleMajorFramesButton?.addEventListener("click", () => {
    majorFramesUnlocked = !majorFramesUnlocked;
    updateAnswerFrameLockButton();
    renderAllPages();
    setStatus(majorFramesUnlocked
      ? "大問枠の編集を許可しました。固定中も内側の小問枠は編集できます。"
      : "大問枠を固定しました。内側の小問枠は引き続き編集できます。");
  });

  function syncBoxCoordinateInputs(box) {
    for (const [key, input] of Object.entries(boxCoordinateInputs)) {
      if (!input) continue;
      input.value = box ? String(Math.round(Number(box[key]) * 100) / 100) : "";
      input.disabled = !box || (box.box_role === "major" && !majorFramesUnlocked);
    }
  }

  function applyBoxCoordinateInput(key, value) {
    const box = getSelectedBox();
    const input = boxCoordinateInputs[key];
    if (!box || !input) return;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || (key === "width" || key === "height") && number <= 0) {
      input.setAttribute("aria-invalid", "true");
      return;
    }
    const page = pages.find(item => Number(item.page_no) === Number(box.page_no));
    if (!page) return;
    const max = key === "x" || key === "width" ? Number(page.width_px) : Number(page.height_px);
    if (number > max || (key === "x" && number + Number(box.width) > max) || (key === "y" && number + Number(box.height) > max) ||
        (key === "width" && Number(box.x) + number > max) || (key === "height" && Number(box.y) + number > max)) {
      input.setAttribute("aria-invalid", "true");
      return;
    }
    if (box.box_role === "major" && !majorFramesUnlocked) {
      setStatus("保存済みの大問枠は固定されています。「大問枠を編集」を押すと変更できます。", true);
      return;
    }
    input.removeAttribute("aria-invalid");
    box[key] = number;
    const layer = viewer?.querySelector(`.page-layer[data-page-no="${Number(box.page_no)}"]`);
    if (layer) {
      const old = Array.from(layer.querySelectorAll(".layout-box")).find(el => el.dataset.boxId === box.id);
      old?.remove();
      renderBox(layer, page, box);
      selectBox(box.id);
    }
    setStatus("枠の座標・サイズを更新しました。保存ボタンで確定してください。");
  }

  Object.entries(boxCoordinateInputs).forEach(([key, input]) => {
    input?.addEventListener("change", () => applyBoxCoordinateInput(key, input.value));
    input?.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        input.blur();
      }
    });
  });

  /* =======================================================
     RENDER ALL
  ======================================================= */

  async function renderAllPages() {

    if (!viewer) return;

    if (!pages.length) {
      viewer.innerHTML = `
        <div class="empty-view">
          <strong>解答用紙がありません</strong>
          <br><br>
          PDFまたは画像を登録してください。
        </div>
      `;
      return;
    }

    // 新しいページ表示を裏側で組み立て、全ページの準備ができてから
    // 一度だけ差し替える。枠操作中に現在のPDFを空白にしない。
    const staging = document.createElement("div");
    staging.className = "page-render-staging";
    const renderErrors = [];

    for (const page of pages) {
      try {
        await renderPage(page, staging);
      } catch (error) {
        console.error("render page failed:", page.page_no, error);
        renderErrors.push(`P${page.page_no}: ${error.message || "画像取得失敗"}`);
        const warning = document.createElement("div");
        warning.className = "empty-view";
        warning.textContent =
          `ページ${page.page_no}を表示できません。${error.message || "画像の取得に失敗しました。"}`;
        staging.appendChild(warning);
      }
    }

    // 一時的な署名URL/ネットワーク失敗で既存の枠を消さない。
    if (renderErrors.length && viewer.querySelector(".page")) {
      setStatus(`画像の再取得に失敗したため、現在の表示を保持しました。保存内容は失われていません。 ${renderErrors.join(" / ")}`, true);
      return;
    }

    // 描画中にページが変わっていない場合だけ反映する。
    viewer.replaceChildren(...Array.from(staging.childNodes));
  }


  /* =======================================================
     RENDER PAGE
  ======================================================= */

  async function renderPage(
    page,
    renderTarget = viewer
  ) {

    const wrapper =
      document.createElement(
        "div"
      );


    wrapper.className =
      "page";


    wrapper.dataset.pageNo =
      String(
        page.page_no
      );


    const image =
      await createPageImage(
        page
      );

    // 座標系を実画像のピクセル寸法に統一する。
    page.width_px = image.naturalWidth || Number(page.width_px) || 1;
    page.height_px = image.naturalHeight || Number(page.height_px) || 1;

    wrapper.appendChild(
      image
    );


    const layer =
      document.createElement(
        "div"
      );


    layer.className =
      "page-layer";


    layer.dataset.pageNo =
      String(
        page.page_no
      );


    wrapper.appendChild(
      layer
    );


    renderTarget.appendChild(
      wrapper
    );


    setupDrawing(
      layer,
      page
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
      .sort(
        compareBoxes
      )
      .forEach(
        box => {

          renderBox(
            layer,
            page,
            box
          );

        }
      );


    candidates
      .filter(
        candidate =>
          Number(
            candidate.pageNo
          ) ===
          Number(
            page.page_no
          )
      )
      .forEach(
        candidate => {

          renderCandidate(
            layer,
            page,
            candidate
          );

        }
      );

  }


  /* =======================================================
     IMAGE
  ======================================================= */

  async function createPageImage(
    page
  ) {

    // 登録直後はアップロード元のBlob URLを優先する。
    // Storageの署名URL発行が遅延・失敗しても、登録直後の枠設定を妨げない。
    if (page.previewUrl) {
      const preview = await loadImage(page.previewUrl);
      preview.alt = `解答用紙 ${page.page_no}ページ`;
      preview.style.display = "block";
      preview.style.width = "100%";
      preview.style.height = "auto";
      preview.draggable = false;
      return preview;
    }

    const {
      data,
      error
    } =
      await supabaseClient
        .storage
        .from("test-files")
        .createSignedUrl(
          page.image_path,
          3600
        );


    if (
      error ||
      !data?.signedUrl
    ) {

      throw new Error(
        `ページ${page.page_no}の画像を取得できませんでした。`
      );

    }


    const image =
      await loadImage(
        data.signedUrl
      );


    image.alt =
      `解答用紙 ${page.page_no}ページ`;


    image.style.display =
      "block";


    image.style.width =
      "100%";


    image.style.height =
      "auto";


    image.draggable =
      false;


    return image;

  }


  /* =======================================================
     MANUAL DRAW
  ======================================================= */

  function setupDrawing(
    layer,
    page
  ) {

    layer.addEventListener(
      "pointerdown",
      event => {

        if (
          event.target !==
          layer
        ) {

          return;

        }


        if (
          event.button !== 0 &&
          event.pointerType !== "touch"
        ) {

          return;

        }


        event.preventDefault();


        drawing =
          true;


        drawingPointerId =
          event.pointerId;


        drawPage =
          page;


        drawLayer =
          layer;


        const rect =
          layer.getBoundingClientRect();


        drawStart =
          getPoint(
            event,
            rect
          );


        drawPreview =
          document.createElement(
            "div"
          );


        drawPreview.className =
          "drag-preview";


        layer.appendChild(
          drawPreview
        );


        try {

          layer.setPointerCapture(
            event.pointerId
          );

        } catch (_) {}

      }
    );


    layer.addEventListener(
      "pointermove",
      event => {

        if (
          !drawing ||
          event.pointerId !==
          drawingPointerId
        ) {

          return;

        }


        updateDrawPreview(
          event
        );

      }
    );


    layer.addEventListener(
      "pointerup",
      event => {

        if (
          !drawing ||
          event.pointerId !==
          drawingPointerId
        ) {

          return;

        }


        finishDrawing(
          event
        );

      }
    );


    layer.addEventListener(
      "pointercancel",
      cancelDrawing
    );

  }


  function updateDrawPreview(
    event
  ) {

    if (
      !drawPreview ||
      !drawLayer ||
      !drawStart
    ) {

      return;

    }


    const rect =
      drawLayer.getBoundingClientRect();


    const current =
      getPoint(
        event,
        rect
      );


    const left =
      Math.min(
        drawStart.x,
        current.x
      );


    const top =
      Math.min(
        drawStart.y,
        current.y
      );


    drawPreview.style.left =
      `${left}px`;


    drawPreview.style.top =
      `${top}px`;


    drawPreview.style.width =
      `${Math.abs(
        current.x -
        drawStart.x
      )}px`;


    drawPreview.style.height =
      `${Math.abs(
        current.y -
        drawStart.y
      )}px`;

  }


  async function finishDrawing(
    event
  ) {

    const layer =
      drawLayer;

    const page =
      drawPage;

    const start =
      drawStart;


    if (
      !layer ||
      !page ||
      !start
    ) {

      cancelDrawing();

      return;

    }


    const rect =
      layer.getBoundingClientRect();


    const end =
      getPoint(
        event,
        rect
      );


    const left =
      Math.min(
        start.x,
        end.x
      );


    const top =
      Math.min(
        start.y,
        end.y
      );


    const width =
      Math.abs(
        end.x -
        start.x
      );


    const height =
      Math.abs(
        end.y -
        start.y
      );


    cancelDrawing();


    if (
      width < 8 ||
      height < 8
    ) {

      return;

    }


    const scaleX = rect.width / (Number(page.width_px) || rect.width);
    const scaleY = rect.height / (Number(page.height_px) || rect.height);


    const role =
      boxRole?.value ||
      "answer";


    const info =
      ROLE_INFO[
        role
      ] ||
      ROLE_INFO.answer;


    const box = {

      id:
        crypto.randomUUID(),

      test_id:
        selectedTestId,
      subject_id: selectedSubjectId,

      page_no:
        Number(
          page.page_no
        ),

      box_type:
        info.boxType,

      label:
        info.label,

      x:
        left / scaleX,

      y:
        top / scaleY,

      width:
        width / scaleX,

      height:
        height / scaleY,

      question_id:
        null,

      points:
        info.boxType === "answer"
          ? 0
          : null,

      parent_box_id:
        null,

      major_no:
        null,

      minor_no:
        null,

      box_role:
        role,

      sort_order:
        boxes.length,

      subtotal_group:
        null

    };


    boxes.push(
      box
    );


    if (
      role === "minor" ||
      role === "subtotal"
    ) {

      updateParent(
        box
      );

    }


    rebuildHierarchy();


    selectedBoxId =
      box.id;

    // 新しい枠は既存ページを再取得せず、その場で同じレイヤーに描画する。
    // 署名URLの再取得失敗で、作成した枠が表示されない問題を防ぐ。
    if (layer?.isConnected) {
      renderBox(layer, page, box);
      selectBox(box.id);
    } else {
      await renderAllPages();
      selectBox(box.id);
    }

    setStatus(
      `${automaticLabel(
        role,
        box
      )}を追加しました。枠は画面に表示されています。種類を変更する場合は上部の「枠種類」で選び、「反映」を押してください。最後に「枠を保存」を押してください。`
    );

  }


  function cancelDrawing() {

    drawPreview?.remove();


    drawing =
      false;


    drawingPointerId =
      null;


    drawStart =
      null;


    drawPage =
      null;


    drawLayer =
      null;


    drawPreview =
      null;

  }


  /* =======================================================
     RENDER BOX
  ======================================================= */

  function renderBox(
    layer,
    page,
    box
  ) {

    const element =
      document.createElement(
        "div"
      );


    element.className =
      "layout-box";
    // 固定中の大問はポインター操作を透過し、内側の小問を直接選択できる。
    element.style.pointerEvents = box.box_role === "major" && !majorFramesUnlocked ? "none" : "auto";


    element.dataset.boxId =
      box.id;


    const sourceWidth = Number(page.width_px) || layer.clientWidth || 1;
    const sourceHeight = Number(page.height_px) || layer.clientHeight || 1;

    // 枠座標は原画像ピクセルで保持し、表示はページレイヤーに対する比率で配置する。
    // CSS表示倍率や縦横の微差で右上へずれることを防ぐ。
    element.style.left = `${Number(box.x) / sourceWidth * 100}%`;
    element.style.top = `${Number(box.y) / sourceHeight * 100}%`;
    element.style.width = `${Number(box.width) / sourceWidth * 100}%`;
    element.style.height = `${Number(box.height) / sourceHeight * 100}%`;


    applyRoleStyle(
      element,
      box.box_role
    );


    const label =
      document.createElement(
        "div"
      );


    label.className =
      "layout-box-label";
    label.style.textAlign = "center";
    label.style.left = "50%";
    label.style.transform = "translateX(-50%)";
    label.style.width = "max-content";
    label.style.maxWidth = "96%";


    label.textContent =
      automaticLabel(
        box.box_role,
        box
      );


    element.appendChild(
      label
    );


    const resize =
      document.createElement(
        "div"
      );


    resize.className =
      "resize-handle";


    element.appendChild(
      resize
    );


    layer.appendChild(
      element
    );


    element.addEventListener(
      "pointerdown",
      event => {

        event.preventDefault();

        event.stopPropagation();


        if (box.box_role === "major" && !majorFramesUnlocked) return;

        selectBox(
          box.id
        );

        if (box.box_role === "major" && !majorFramesUnlocked) {
          setStatus("この大問枠は固定中です。編集する場合は「大問枠を編集」を押してください。");
          return;
        }

        dragMode =
          event.target === resize
            ? "resize"
            : "move";


        dragPointerId =
          event.pointerId;


        dragBoxId =
          box.id;


        dragStart = {

          x:
            event.clientX,

          y:
            event.clientY

        };


        dragOriginal = {

          x:
            Number(box.x),

          y:
            Number(box.y),

          width:
            Number(box.width),

          height:
            Number(box.height)

        };


        try {

          element.setPointerCapture(
            event.pointerId
          );

        } catch (_) {}

      }
    );


    element.addEventListener(
      "pointermove",
      event => {

        if (
          dragBoxId !== box.id ||
          dragPointerId !==
          event.pointerId
        ) {

          return;

        }


        const pageRect = layer.getBoundingClientRect();
        const scaleX = pageRect.width / (Number(page.width_px) || pageRect.width);
        const scaleY = pageRect.height / (Number(page.height_px) || pageRect.height);

        const dx = (event.clientX - dragStart.x) / scaleX;
        const dy = (event.clientY - dragStart.y) / scaleY;


        if (
          dragMode ===
          "move"
        ) {

          box.x =
            Math.max(
              0,
              dragOriginal.x +
              dx
            );


          box.y =
            Math.max(
              0,
              dragOriginal.y +
              dy
            );

        }


        if (
          dragMode ===
          "resize"
        ) {

          box.width =
            Math.max(
              8,
              dragOriginal.width +
              dx
            );


          box.height =
            Math.max(
              8,
              dragOriginal.height +
              dy
            );

        }


        updateBoxElement(
          element,
          page,
          box
        );

      }
    );


    element.addEventListener(
      "pointerup",
      finishDrag
    );


    element.addEventListener(
      "pointercancel",
      finishDrag
    );


    function finishDrag(
      event
    ) {

      if (
        event.pointerId !==
        dragPointerId
      ) {

        return;

      }


      dragMode =
        null;

      dragPointerId =
        null;

      dragBoxId =
        null;

      dragStart =
        null;

      dragOriginal =
        null;


      rebuildHierarchy();

      updateAllLabels();
      if (selectedBoxId === box.id) syncBoxCoordinateInputs(box);

    }

  }


  function updateBoxElement(
    element,
    page,
    box
  ) {

    const layer = element.parentElement;
    const width = Number(page.width_px) || layer.clientWidth || 1;
    const height = Number(page.height_px) || layer.clientHeight || 1;

    element.style.left = `${Number(box.x) / width * 100}%`;
    element.style.top = `${Number(box.y) / height * 100}%`;
    element.style.width = `${Number(box.width) / width * 100}%`;
    element.style.height = `${Number(box.height) / height * 100}%`;

  }


  /* =======================================================
     AUTO DETECTION
  ======================================================= */

  function isOpenCVReady() {
    const library = window.cv;
    return Boolean(
      library &&
      typeof library.Mat === "function" &&
      typeof library.imread === "function" &&
      typeof library.findContours === "function"
    );
  }


  async function detectAllPages() {
    if (!pages.length) {
      setStatus("先に解答用紙を登録してください。", true);
      return;
    }

    const buttons = [detectButton, detectButtonTop].filter(Boolean);
    buttons.forEach(button => { button.disabled = true; });
    setStatus("解答用紙の画像解析を開始しています...");

    try {
      candidates = [];
      const pageErrors = [];

      for (const page of pages) {
        try {
          const detected = await detectPage(page);
          candidates.push(...detected);
        } catch (error) {
          console.error("detect page:", page.page_no, error);
          pageErrors.push(`P${page.page_no}: ${error.message || "解析失敗"}`);
        }
      }

      await renderAllPages();

      if (pageErrors.length && !candidates.length) {
        throw new Error("全ページの画像解析に失敗しました。 " + pageErrors.join(" / "));
      }

      if (pageErrors.length) {
        setStatus(
          `自動検出 ${candidates.length}個。解析できなかったページ: ${pageErrors.join(" / ")}`,
          true
        );
      } else if (candidates.length) {
        setStatus(
          `自動検出 ${candidates.length}個。赤い候補をクリックして枠に登録してください。`
        );
      } else {
        setStatus(
          "画像解析は完了しましたが、枠候補を検出できませんでした。解答用紙の罫線が薄い場合は、画像を高解像度で登録してください。",
          true
        );
      }
    } catch (error) {
      console.error("automatic detection:", error);
      setStatus(error.message || "自動検出に失敗しました。", true);
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  async function detectPage(page) {
    const { data, error } = await supabaseClient
      .storage
      .from("test-files")
      .createSignedUrl(page.image_path, 600);

    if (error || !data?.signedUrl) {
      throw new Error(`P${page.page_no}画像を取得できません。`);
    }

    const image = await loadImage(data.signedUrl);
    const maxWidth = 1400;
    const scale = Math.min(1, maxWidth / image.naturalWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));

    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("画像解析用Canvasを初期化できません。");

    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    // OpenCVが利用可能なら従来方式、利用不可なら内蔵JavaScript解析に切り替える。
    if (isOpenCVReady()) {
      try {
        return detectWithOpenCV(canvas, page, scale);
      } catch (error) {
        console.warn("OpenCV解析に失敗したため内蔵解析へ切り替えます。", error);
      }
    }

    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    return detectWithJavaScript(imageData, page, scale);
  }


  function detectWithJavaScript(imageData, page, scale) {
    const { data, width, height } = imageData;
    const total = width * height;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    const threshold = 185;
    const minPixels = 24;
    const minBoxArea = total * 0.00018;
    const maxBoxArea = total * 0.35;
    const found = [];

    // 4方向の連結成分を抽出。外部の画像解析CDNに依存しない。
    for (let startIndex = 0; startIndex < total; startIndex++) {
      if (visited[startIndex]) continue;

      const p = startIndex * 4;
      const luminance = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
      if (luminance >= threshold || data[p + 3] < 16) {
        visited[startIndex] = 1;
        continue;
      }

      let head = 0;
      let tail = 0;
      queue[tail++] = startIndex;
      visited[startIndex] = 1;

      let minX = width, minY = height, maxX = 0, maxY = 0;
      while (head < tail) {
        const index = queue[head++];
        const x = index % width;
        const y = (index / width) | 0;

        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        // 配列をピクセルごとに生成しないことで大判画像の解析負荷を抑える。
        if (x > 0) {
          const next = index - 1;
          if (!visited[next]) {
            visited[next] = 1;
            const q = next * 4;
            if (data[q] * 0.299 + data[q + 1] * 0.587 + data[q + 2] * 0.114 < threshold && data[q + 3] >= 16) queue[tail++] = next;
          }
        }
        if (x + 1 < width) {
          const next = index + 1;
          if (!visited[next]) {
            visited[next] = 1;
            const q = next * 4;
            if (data[q] * 0.299 + data[q + 1] * 0.587 + data[q + 2] * 0.114 < threshold && data[q + 3] >= 16) queue[tail++] = next;
          }
        }
        if (y > 0) {
          const next = index - width;
          if (!visited[next]) {
            visited[next] = 1;
            const q = next * 4;
            if (data[q] * 0.299 + data[q + 1] * 0.587 + data[q + 2] * 0.114 < threshold && data[q + 3] >= 16) queue[tail++] = next;
          }
        }
        if (y + 1 < height) {
          const next = index + width;
          if (!visited[next]) {
            visited[next] = 1;
            const q = next * 4;
            if (data[q] * 0.299 + data[q + 1] * 0.587 + data[q + 2] * 0.114 < threshold && data[q + 3] >= 16) queue[tail++] = next;
          }
        }
      }

      if (tail < minPixels) continue;

      const boxWidth = maxX - minX + 1;
      const boxHeight = maxY - minY + 1;
      const area = boxWidth * boxHeight;
      const ratio = boxWidth / Math.max(1, boxHeight);

      if (
        area < minBoxArea ||
        area > maxBoxArea ||
        boxWidth < 18 ||
        boxHeight < 12 ||
        ratio < 0.15 ||
        ratio > 8
      ) continue;

      // 長方形の枠線らしさを確認し、文字の塊を候補にしにくくする。
      const band = Math.max(2, Math.min(4, Math.round(Math.min(boxWidth, boxHeight) * 0.025)));
      let borderDark = 0;
      let borderSamples = 0;
      const x0 = Math.max(0, minX - band);
      const x1 = Math.min(width - 1, maxX + band);
      const y0 = Math.max(0, minY - band);
      const y1 = Math.min(height - 1, maxY + band);

      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (
            x > minX + band && x < maxX - band &&
            y > minY + band && y < maxY - band
          ) continue;

          borderSamples++;
          const q = (y * width + x) * 4;
          const gray = data[q] * 0.299 + data[q + 1] * 0.587 + data[q + 2] * 0.114;
          if (gray < threshold) borderDark++;
        }
      }

      const borderRatio = borderDark / Math.max(1, borderSamples);
      if (borderRatio < 0.025) continue;

      found.push({
        id: crypto.randomUUID(),
        pageNo: Number(page.page_no),
        x: minX / scale,
        y: minY / scale,
        width: boxWidth / scale,
        height: boxHeight / scale
      });
    }

    return deduplicate(found).slice(0, 300);
  }

  function detectWithOpenCV(canvas, page, scale) {
    const src = cv.imread(canvas);
    const gray = new cv.Mat();
    const binary = new cv.Mat();
    const horizontal = new cv.Mat();
    const vertical = new cv.Mat();
    const lineMask = new cv.Mat();
    const closedLines = new cv.Mat();
    const cellMask = new cv.Mat();
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    const kernels = [];

    try {
      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);

      // 薄い罫線も拾えるよう適応的二値化し、横線・縦線を別々に抽出する。
      cv.adaptiveThreshold(
        gray, binary, 255,
        cv.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv.THRESH_BINARY_INV,
        31, 8
      );

      const horizontalKernel = cv.getStructuringElement(
        cv.MORPH_RECT,
        new cv.Size(Math.max(12, Math.round(canvas.width / 55)), 1)
      );
      const verticalKernel = cv.getStructuringElement(
        cv.MORPH_RECT,
        new cv.Size(1, Math.max(12, Math.round(canvas.height / 55)))
      );
      const closeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
      const dilateKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
      kernels.push(horizontalKernel, verticalKernel, closeKernel, dilateKernel);

      cv.morphologyEx(binary, horizontal, cv.MORPH_OPEN, horizontalKernel);
      cv.morphologyEx(binary, vertical, cv.MORPH_OPEN, verticalKernel);
      cv.bitwise_or(horizontal, vertical, lineMask);
      cv.morphologyEx(lineMask, closedLines, cv.MORPH_CLOSE, closeKernel);
      cv.dilate(closedLines, closedLines, dilateKernel);
      // 線で囲まれた各解答欄の内側を輪郭として抽出する。
      cv.bitwise_not(closedLines, cellMask);
      cv.findContours(cellMask, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

      const imageArea = canvas.width * canvas.height;
      const found = [];

      for (let i = 0; i < contours.size(); i++) {
        const contour = contours.get(i);
        const approx = new cv.Mat();
        try {
          const rect = cv.boundingRect(contour);
          const area = rect.width * rect.height;
          const ratio = rect.width / Math.max(1, rect.height);
          const contourArea = Math.abs(cv.contourArea(contour));
          const fillRatio = contourArea / Math.max(1, area);

          if (
            rect.width < 12 ||
            rect.height < 12 ||
            area < imageArea * 0.000025 ||
            area > imageArea * 0.15 ||
            ratio < 0.08 ||
            ratio > 12 ||
            fillRatio < 0.48
          ) continue;

          const perimeter = cv.arcLength(contour, true);
          cv.approxPolyDP(contour, approx, perimeter * 0.025, true);
          if (approx.rows < 4 || approx.rows > 8) continue;

          found.push({
            id: crypto.randomUUID(),
            pageNo: Number(page.page_no),
            x: rect.x / scale,
            y: rect.y / scale,
            width: rect.width / scale,
            height: rect.height / scale
          });
        } finally {
          approx.delete();
          contour.delete();
        }
      }

      // 小さい解答欄を先に採用し、大問などの外枠が内側の枠を隠さないようにする。
      found.sort((a, b) => (a.width * a.height) - (b.width * b.height));
      return deduplicate(found).slice(0, 600);
    } finally {
      src.delete();
      gray.delete();
      binary.delete();
      horizontal.delete();
      vertical.delete();
      lineMask.delete();
      closedLines.delete();
      cellMask.delete();
      contours.delete();
      hierarchy.delete();
      kernels.forEach(kernel => kernel.delete());
    }
  }


  function deduplicate(
    list
  ) {

    const result =
      [];


    for (
      const item of list
    ) {

      const duplicate =
        result.some(
          existing =>
            existing.pageNo ===
            item.pageNo &&
            overlap(
              existing,
              item
            ) > 0.7
        );


      if (!duplicate) {

        result.push(
          item
        );

      }

    }


    return result;

  }


  function overlap(
    a,
    b
  ) {

    const left =
      Math.max(
        a.x,
        b.x
      );


    const top =
      Math.max(
        a.y,
        b.y
      );


    const right =
      Math.min(
        a.x + a.width,
        b.x + b.width
      );


    const bottom =
      Math.min(
        a.y + a.height,
        b.y + b.height
      );


    if (
      right <= left ||
      bottom <= top
    ) {

      return 0;

    }


    const intersection =
      (
        right - left
      ) *
      (
        bottom - top
      );


    return (
      intersection /
      Math.min(
        a.width * a.height,
        b.width * b.height
      )
    );

  }


  function renderCandidate(
    layer,
    page,
    candidate
  ) {

    const element =
      document.createElement(
        "div"
      );


    element.className =
      "auto-box-candidate";
    element.dataset.candidateId = candidate.id;


    const pageWidth =
      Number(
        page.width_px
      ) ||
      1;


    const pageHeight =
      Number(
        page.height_px
      ) ||
      1;


    element.style.left =
      `${
        candidate.x /
        pageWidth *
        100
      }%`;


    element.style.top =
      `${
        candidate.y /
        pageHeight *
        100
      }%`;


    element.style.width =
      `${
        candidate.width /
        pageWidth *
        100
      }%`;


    element.style.height =
      `${
        candidate.height /
        pageHeight *
        100
      }%`;


    element.title =
      "クリックして枠として登録";


    // 候補クリックでビューア全体を再描画しない。
    // 画像の署名URL再取得に失敗して候補・登録枠が一緒に消える問題を防ぐ。
    element.addEventListener(
      "click",
      event => {
        event.preventDefault();
        event.stopPropagation();
        acceptCandidate(candidate, layer, page, element);
      }
    );


    layer.appendChild(
      element
    );

  }


  function acceptCandidate(candidate, layer, page, candidateElement) {
    if (!candidate || boxes.some(box => box.id === candidate.id)) return;

    const role = boxRole?.value || "answer";
    const info = ROLE_INFO[role] || ROLE_INFO.answer;
    const box = {
      id: crypto.randomUUID(),
      test_id: selectedTestId,
      subject_id: selectedSubjectId,
      page_no: Number(candidate.pageNo),
      box_type: info.boxType,
      label: info.label,
      x: Number(candidate.x),
      y: Number(candidate.y),
      width: Number(candidate.width),
      height: Number(candidate.height),
      question_id: null,
      points: info.boxType === "answer" ? 0 : null,
      parent_box_id: null,
      major_no: null,
      minor_no: null,
      box_role: role,
      sort_order: boxes.length,
      subtotal_group: null
    };

    if (
      !Number.isFinite(box.x) || !Number.isFinite(box.y) ||
      !Number.isFinite(box.width) || !Number.isFinite(box.height) ||
      box.width <= 0 || box.height <= 0
    ) {
      setStatus("検出候補の座標が不正なため、枠に登録できません。もう一度自動検出してください。", true);
      return;
    }

    boxes.push(box);
    candidates = candidates.filter(item => item.id !== candidate.id);
    rebuildHierarchy();

    // 既存ページ画像の再取得・再描画をせず、同じレイヤー上で即時に枠へ置換する。
    // これによりSigned URLの期限切れや一時的な通信失敗で追加枠が消えない。
    selectedBoxId = box.id;
    if (candidateElement?.isConnected) candidateElement.remove();
    if (layer?.isConnected && page) {
      renderBox(layer, page, box);
    } else {
      // DOMが更新済みの場合のみ通常の再描画へフォールバックする。
      renderAllPages().catch(error => {
        console.error("render accepted candidate:", error);
        setStatus("枠は画面内に登録しましたが、表示の更新に失敗しました。保存後に再読み込みしてください。", true);
      });
    }

    selectBox(box.id);
    setStatus(`${automaticLabel(box.box_role, box)}として枠を登録しました。保存ボタンで確定してください。`);
  }


  /* =======================================================
     APPLY
  ======================================================= */

  function applySelectedBox() {

    const box =
      getSelectedBox();


    if (!box) {

      setStatus(
        "選択されている枠がありません。",
        true
      );

      return;

    }


    const role =
      boxRole?.value ||
      "answer";


    const info =
      ROLE_INFO[
        role
      ] ||
      ROLE_INFO.answer;

    const wasAnswerBox =
      box.box_type === "answer";

    box.box_role =
      role;


    box.box_type =
      info.boxType;


    box.label =
      info.label;


    box.points =
      info.boxType === "answer"
        ? (wasAnswerBox ? (Number(box.points) || 0) : 0)
        : null;

    box.question_id =
      role === "answer" && info.boxType === "answer"
        ? (box.question_id || null)
        : null;


    clearParent(box);
    rebuildHierarchy();

    // 枠の種類変更で画像を再取得しない。既存レイヤー内の枠だけを差し替える。
    const page = pages.find(item => Number(item.page_no) === Number(box.page_no));
    const layer = viewer?.querySelector(`.page-layer[data-page-no="${Number(box.page_no)}"]`);
    if (layer && page) {
      const oldElement = Array.from(layer.querySelectorAll(".layout-box"))
        .find(element => element.dataset.boxId === box.id);
      oldElement?.remove();
      renderBox(layer, page, box);
      selectBox(box.id);
    } else {
      renderAllPages().catch(error => {
        console.error("refresh changed box:", error);
        setStatus("枠の設定は変更しました。表示を更新できないため、保存後に再読み込みしてください。", true);
      });
    }

    setStatus(
      `${automaticLabel(role, box)}として設定しました。`
    );

  }


  /* =======================================================
     DELETE
  ======================================================= */

  function deleteSelectedBox() {

    if (!selectedBoxId) {

      return;

    }


    const id =
      selectedBoxId;


    boxes =
      boxes.filter(
        box =>
          box.id !== id
      );


    boxes.forEach(
      box => {

        if (
          box.parent_box_id === id
        ) {

          clearParent(
            box
          );

        }

      }
    );


    selectedBoxId = null;

    rebuildHierarchy();

    // ページ画像を再読込せず、該当枠だけをDOMから除去する。
    const pageLayer = viewer?.querySelectorAll(".page-layer");
    if (pageLayer) {
      pageLayer.forEach(layer => {
        const element = Array.from(layer.querySelectorAll(".layout-box"))
          .find(item => item.dataset.boxId === id);
        element?.remove();
      });
    }
    updateAllLabels();
    closeBoxPanel();

    setStatus(
      "選択枠を削除しました。保存するとDBにも反映されます。"
    );

  }


  /* =======================================================
     HIERARCHY
  ======================================================= */

  function clearParent(box) {
    box.parent_box_id = null;
    box.major_no = null;
    box.minor_no = null;
    box.subtotal_group = null;
  }

  function fullyInside(child, parent) {
    if (Number(child.page_no) !== Number(parent.page_no)) return false;
    const cx = Number(child.x), cy = Number(child.y), cw = Number(child.width), ch = Number(child.height);
    const px = Number(parent.x), py = Number(parent.y), pw = Number(parent.width), ph = Number(parent.height);
    if (![cx,cy,cw,ch,px,py,pw,ph].every(Number.isFinite) || cw <= 0 || ch <= 0 || pw <= 0 || ph <= 0) return false;
    const tolerance = 1;
    return cx >= px - tolerance && cy >= py - tolerance &&
      cx + cw <= px + pw + tolerance && cy + ch <= py + ph + tolerance;
  }

  function findGeometricParent(box) {
    if (!["minor","answer","subtotal"].includes(box.box_role)) return null;
    const candidates = boxes.filter(parent =>
      parent.id !== box.id &&
      (box.box_role === "minor" ? parent.box_role === "major" : ["major","minor"].includes(parent.box_role)) &&
      fullyInside(box, parent)
    );
    candidates.sort((a,b) => {
      const areaA = Number(a.width) * Number(a.height);
      const areaB = Number(b.width) * Number(b.height);
      return areaA - areaB || compareBoxes(a,b);
    });
    return candidates[0] || null;
  }

  function updateParent(box) {
    const parent = findGeometricParent(box);
    if (!parent) { clearParent(box); return; }
    box.parent_box_id = parent.id;
    if (parent.box_role === "major") {
      box.major_no = parent.major_no;
      box.minor_no = null;
      box.subtotal_group = parent.major_no;
    } else {
      const major = boxes.find(item => item.id === parent.parent_box_id && item.box_role === "major");
      if (!major) { clearParent(box); return; }
      box.major_no = major.major_no;
      box.minor_no = parent.minor_no;
      box.subtotal_group = major.major_no;
    }
  }

  function rebuildHierarchy() {
    const majors = sortReadingOrder(boxes.filter(box => box.box_role === "major"));
    majors.forEach((major,index) => {
      clearParent(major);
      major.major_no = index + 1;
    });

    // 所属は枠の完全な内包関係だけで決定する。ドロップダウン選択や近接位置では推測しない。
    const minors = boxes.filter(box => box.box_role === "minor");
    minors.forEach(box => updateParent(box));
    majors.forEach(major => {
      sortReadingOrder(minors.filter(box => box.parent_box_id === major.id))
        .forEach((box,index) => {
          box.major_no = major.major_no;
          box.minor_no = index + 1;
          box.subtotal_group = major.major_no;
        });
    });

    const children = boxes.filter(box => ["answer","subtotal"].includes(box.box_role));
    children.forEach(box => updateParent(box));

    // 小計枠は大問ごとに1つ。大問内に置かれた枠はその大問へ、
    // 大問の外に置かれた枠は読み順で未割当の大問へ自動対応させる。
    const subtotalBoxes = sortReadingOrder(boxes.filter(box => box.box_role === "subtotal"));
    if (subtotalBoxes.length) {
      if (subtotalBoxes.length !== majors.length) {
        throw new Error("小計枠は大問の数と同じ数だけ配置してください。大問 " + majors.length + " 個に対して小計枠 " + subtotalBoxes.length + " 個です。");
      }
      const assignedMajorNos = new Set(subtotalBoxes
        .map(box => Number(box.major_no))
        .filter(value => Number.isInteger(value) && value > 0));
      const unassignedMajors = majors.filter(major => !assignedMajorNos.has(Number(major.major_no)));
      const unassignedSubtotals = subtotalBoxes.filter(box => !(Number(box.major_no) > 0));
      if (unassignedMajors.length !== unassignedSubtotals.length) {
        throw new Error("小計枠と大問の対応が重複しています。各大問に小計枠を1つずつ対応させてください。");
      }
      unassignedSubtotals.forEach((box, index) => {
        const major = unassignedMajors[index];
        box.parent_box_id = null;
        box.major_no = major.major_no;
        box.minor_no = null;
        box.subtotal_group = major.major_no;
      });
      const groupCounts = new Map();
      subtotalBoxes.forEach(box => {
        const key = Number(box.major_no);
        groupCounts.set(key, (groupCounts.get(key) || 0) + 1);
      });
      if (majors.some(major => groupCounts.get(Number(major.major_no)) !== 1)) {
        throw new Error("各大問に小計枠を1つずつ割り当ててください。");
      }
    }

    majors.forEach(major => {
      const directItems = [
        ...minors.filter(box => box.parent_box_id === major.id),
        ...children.filter(box => box.parent_box_id === major.id)
      ];
      const orderedItems = sortReadingOrder(directItems);
      orderedItems.forEach((box,index) => {
        box.major_no = major.major_no;
        box.minor_no = index + 1;
        box.subtotal_group = major.major_no;
      });
      children.filter(box => {
        const parent = boxes.find(item => item.id === box.parent_box_id);
        return parent?.box_role === "minor" && parent.parent_box_id === major.id;
      }).forEach(box => {
        box.major_no = major.major_no;
        box.minor_no = boxes.find(item => item.id === box.parent_box_id)?.minor_no || null;
        box.subtotal_group = major.major_no;
      });
    });

    // 大問枠の外にある解答欄は大問番号を付けない。
    const independent = sortReadingOrder([...minors.filter(box => !box.parent_box_id), ...children.filter(box => !box.parent_box_id && box.box_role !== "subtotal")]);
    independent.forEach((box,index) => {
      box.major_no = null;
      box.minor_no = index + 1;
      box.subtotal_group = null;
    });

    boxes.filter(box => box.box_role === "total").forEach(box => {
      box.parent_box_id = null; box.major_no = null; box.minor_no = null; box.subtotal_group = -1;
    });
    boxes.filter(box => ["qr","name","student_no","instruction","other"].includes(box.box_role)).forEach(clearParent);
  }

      function toJapaneseNumber(value) {
    const n = Number(value);
    const digits = ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
    if (!Number.isInteger(n) || n < 0) return String(value ?? "");
    if (n < 10) return digits[n];
    if (n === 10) return "十";
    if (n < 20) return "十" + digits[n % 10];
    if (n < 100) return digits[Math.floor(n / 10)] + "十" + (n % 10 ? digits[n % 10] : "");
    return String(n);
  }

  /* =======================================================
     LABEL
  ======================================================= */

  function automaticLabel(role, box) {
    switch (role) {
      case "major":
        return `大問${box.major_no || 1}`;
      case "minor":
      case "answer":
        return box.major_no != null ? `大問${box.major_no}（${box.minor_no || 1}）` : `小問${box.minor_no || 1}`;
      case "qr":
        return "QR";
      case "subtotal":
        return box.major_no != null ? `大問${box.major_no} 小問${box.minor_no || 1}` : "小計";
      case "total":
        return "総計";
      case "name":
        return "氏名";
      case "student_no":
        return "生徒番号";
      case "instruction":
        return "説明";
      default:
        return "その他";
    }
  }


  function updateAllLabels() {

    document
      .querySelectorAll(
        ".layout-box"
      )
      .forEach(
        element => {

          const box =
            boxes.find(
              item =>
                item.id ===
                element.dataset.boxId
            );


          if (!box) {

            return;

          }


          const label =
            element.querySelector(
              ".layout-box-label"
            );


          if (label) {

            label.textContent =
              automaticLabel(
                box.box_role,
                box
              );

          }


          applyRoleStyle(
            element,
            box.box_role
          );


          element.classList.toggle(
            "selected",
            selectedBoxId ===
            box.id
          );

        }
      );

  }


  /* =======================================================
     SAVE
  ======================================================= */

  async function saveBoxes() {
    if (!selectedTestId) {
      setStatus("テストIDがありません。", true);
      return;
    }
    if (saveButton) saveButton.disabled = true;
    try {
      rebuildHierarchy();
      validateBoxes();

      // 既存IDを維持してupsertする。親子枠の参照IDも維持され、
      // 保存失敗時に既存枠を先に消してしまう事故を防ぐ。
      const rows = sortReadingOrder(boxes.slice())
        .map((box, index) => {
          const info = ROLE_INFO[box.box_role] || ROLE_INFO.other;
          if (!isUuid(box.id)) {
            throw new Error("枠IDが不正です。画面を再読み込みしてからやり直してください。");
          }
          return {
            id: box.id,
            test_id: selectedTestId,
            subject_id: selectedSubjectId,
            page_no: Number(box.page_no) || 1,
            box_type: info.boxType,
            label: automaticLabel(box.box_role, box),
            x: Number(box.x) || 0,
            y: Number(box.y) || 0,
            width: Number(box.width) || 0,
            height: Number(box.height) || 0,
            question_id: box.box_role === 'answer' ? (box.question_id || null) : null,
            points: info.boxType === "answer" ? Number(box.points) || 0 : null,
            parent_box_id: isUuid(box.parent_box_id) ? box.parent_box_id : null,
            major_no: box.major_no || null,
            minor_no: box.minor_no || null,
            box_role: box.box_role || "other",
            sort_order: index,
            subtotal_group: Number.isInteger(Number(box.subtotal_group)) && box.subtotal_group !== null && box.subtotal_group !== '' ? Number(box.subtotal_group) : null
          };
        });

      setStatus("枠設定を保存しています...");
      if (rows.length) {
        const { error: upsertError } = await supabaseClient
          .from("layout_boxes")
          .upsert(rows, { onConflict: "id" });
        if (upsertError) throw upsertError;
      }

      // 新しい枠の保存がすべて成功してから、画面上で削除された枠だけを削除。
      const keepIds = new Set(rows.map(row => row.id));
      const removedIds = boxes
        .filter(box => isUuid(box.id) && !keepIds.has(box.id))
        .map(box => box.id);

      // boxes配列には現在の枠しかないため、DB上の既存枠との差分を再取得。
      const { data: persisted, error: persistedError } = await supabaseClient
        .from("layout_boxes")
        .select("id")
        .eq("test_id", selectedTestId).eq("subject_id", selectedSubjectId);
      if (persistedError) throw persistedError;

      const desiredIds = new Set(rows.map(row => row.id));
      const staleIds = (persisted || [])
        .map(row => row.id)
        .filter(id => !desiredIds.has(id));

      for (const id of staleIds) {
        const { error: deleteError } = await supabaseClient
          .from("layout_boxes")
          .delete()
          .eq("id", id)
          .eq("test_id", selectedTestId);
        if (deleteError) {
          throw new Error("削除対象の枠を整理できませんでした。採点データが紐付いている可能性があります。既存データを保護するため削除を中止しました。");
        }
      }

      await loadLayout();
      updateAnswerFrameLockButton();
      setStatus(`枠設定を保存しました。${rows.length}個の枠を登録しました。配点設定へ移動します。`);
      const next = "/teacher/tests/points?test=" + encodeURIComponent(selectedTestId) + "&subject=" + encodeURIComponent(selectedSubjectId);
      window.location.assign(next);
    } catch (error) {
      console.error("saveBoxes:", error);
      showError(error.message || "枠設定を保存できませんでした。");
    } finally {
      if (saveButton) saveButton.disabled = false;
    }
  }

  /* =======================================================
     VALIDATE
  ======================================================= */

  function validateBoxes() {

    const ids =
      new Set();


    boxes.forEach(
      box => {

        if (
          ids.has(
            box.id
          )
        ) {

          throw new Error(
            "枠IDが重複しています。"
          );

        }


        ids.add(
          box.id
        );


        if (
          Number(
            box.width
          ) <= 0 ||
          Number(
            box.height
          ) <= 0
        ) {

          throw new Error(
            "枠サイズが不正です。"
          );

        }


        if (
          !ROLE_INFO[
            box.box_role
          ]
        ) {

          throw new Error(
            `不明な枠種類です: ${box.box_role}`
          );

        }


        if (box.parent_box_id) {
          const parent = boxes.find(item => item.id === box.parent_box_id);
          const allowedParents = box.box_role === "minor" ? ["major"] : ["major", "minor"];

          if (!parent || !allowedParents.includes(parent.box_role)) {
            throw new Error("親枠の種類が不正です。");
          }

          const ownerMajor = parent.box_role === "major"
            ? parent
            : boxes.find(item => item.id === parent.parent_box_id && item.box_role === "major");

          if (!ownerMajor) {
            throw new Error("紐づけ先の大問がありません。大問枠と親枠の選択を確認してください。");
          }

          if (box.major_no != null && Number(box.major_no) !== Number(ownerMajor.major_no)) {
            throw new Error("大問番号と親枠の紐づけが一致していません。枠設定を確認してください。");
          }
        }

        if (box.parent_box_id && !fullyInside(box, boxes.find(item => item.id === box.parent_box_id))) {
          throw new Error("親枠の内側に完全に入っていないため、大問・小問との紐づけを解除しました。");
        }

        if (box.box_role === "total" && Number(box.subtotal_group) !== -1) {
          throw new Error("総計枠の集計対象が設定されていません。");
        }

      }
    );

  }


  /* =======================================================
     ROLE HELP
  ======================================================= */

  function refreshParentOptions(box) {
    if (!parentBoxSelect) return;
    const role = boxRole?.value || box?.box_role || "answer";
    const allowed = role === "minor" ? ["major"] : ["major", "minor"];
    const options = boxes.filter(item => item.id !== box?.id && allowed.includes(item.box_role))
      .sort((a,b) => ((a.box_role === "major" ? 0 : 1) - (b.box_role === "major" ? 0 : 1)) || compareBoxes(a,b));
    parentBoxSelect.replaceChildren();
    const empty = document.createElement("option"); empty.value = ""; empty.textContent = "紐づけ先を選択"; parentBoxSelect.appendChild(empty);
    options.forEach(parent => { const option = document.createElement("option"); option.value = parent.id; option.textContent = automaticLabel(parent.box_role,parent) + "（" + Number(parent.page_no) + "ページ）"; parentBoxSelect.appendChild(option); });
    parentBoxSelect.value = box?.parent_box_id || "";
    parentBoxSelect.disabled = !box || !["minor","answer","subtotal"].includes(role);
  }

  function applyParentSelection() {
    const box = getSelectedBox(); if (!box) return;
    const id = parentBoxSelect?.value || "";
    const parent = boxes.find(item => item.id === id);
    if (!id) clearParent(box);
    else if (!parent || !["major","minor"].includes(parent.box_role) || (box.box_role === "minor" && parent.box_role !== "major")) {
      setStatus("有効な大問・小問を選択してください。", true); refreshParentOptions(box); return;
    } else box.parent_box_id = parent.id;
    rebuildHierarchy(); refreshParentOptions(box); updateAllLabels();
    setStatus(parent ? automaticLabel(box.box_role,box)+"に紐づけました。保存ボタンで確定してください。" : "紐づけを解除しました。");
  }

  function updateRoleHelp() {

    if (!parentInfo) {

      return;

    }


    const box =
      getSelectedBox();


    const role =
      boxRole?.value ||
      box?.box_role ||
      "answer";


    const messages = {

      major:
        "大問の範囲をドラッグしてください。",

      minor:
        "小問枠を大問枠の内側に完全に入れてください。番号は大問ごとに（1）から始まります。",

      answer:
        "解答欄を大問枠または小問枠の内側に完全に入れてください。外側の枠には大問番号を付けません。",

      qr:
        "QRコード本体と周囲の白い余白を含めて、画像上をドラッグして手動で枠を作成してください。",

      subtotal:
        "小計枠を集計対象の大問枠または小問枠の内側に完全に入れてください。外側にある小計枠には大問番号を付けません。",

      total:
        "テスト全体の合計です。",

instruction:
        "説明・指示の範囲です。",

      other:
        "その他の範囲です。"

    };


    parentInfo.textContent =
      messages[role] ||
      messages.other;

  }


  /* =======================================================
     PANEL
  ======================================================= */

  function openBoxPanel() {

    if (!boxPanel) {

      return;

    }


    boxPanel.classList.add(
      "open"
    );


    boxPanel.style.display =
      "block";

  }


  function closeBoxPanel() {

    if (!boxPanel) {

      return;

    }


    boxPanel.classList.remove(
      "open"
    );


    /*
     * 「閉じる」でツール自体を消す。
     * 再び枠を選択したら開く。
     */

    boxPanel.style.display =
      "none";

  }


  /* =======================================================
     STYLE
  ======================================================= */

  function applyRoleStyle(
    element,
    role
  ) {

    element.style.border =
      "2px solid #666";


    element.style.background =
      "rgba(0,0,0,.04)";


    if (
      selectedBoxId ===
      element.dataset.boxId
    ) {

      element.style.outline =
        "3px solid #111";

      element.style.outlineOffset =
        "1px";

    } else {

      element.style.outline =
        "";

    }


    switch (role) {

      case "major":

        element.style.border =
          "3px solid #2468a8";

        break;


      case "minor":

        element.style.border =
          "2px solid #d00000";

        break;


      case "qr":

        element.style.border =
          "3px dashed #333";

        break;


      case "name":

      case "student_no":

        element.style.border =
          "2px solid #26734d";

        break;


      case "subtotal":

        element.style.border =
          "2px dashed #555";

        break;


      case "total":

        element.style.border =
          "3px double #333";

        break;

    }

  }


  /* =======================================================
     KEYBOARD
  ======================================================= */

  function handleKeyboard(
    event
  ) {

    const tag =
      event.target?.tagName;


    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT"
    ) {

      return;

    }


    if (
      event.key ===
      "Delete"
    ) {

      if (selectedBoxId) {

        event.preventDefault();

        deleteSelectedBox();

      }

    }


    if (
      event.key ===
      "Escape"
    ) {

      cancelDrawing();

      dragMode =
        null;

      selectedBoxId =
        null;

      updateAllLabels();

    }

  }


  /* =======================================================
     GEOMETRY
  ======================================================= */

  function getPageScale(
    layer,
    page
  ) {

    const rect =
      layer.getBoundingClientRect();


    const sourceWidth =
      Number(
        page.width_px
      ) ||
      rect.width;


    if (
      !sourceWidth
    ) {

      return 1;

    }


    return (
      rect.width /
      sourceWidth
    );

  }


  function getPoint(
    event,
    rect
  ) {

    return {

      x:
        clamp(
          event.clientX -
          rect.left,
          0,
          rect.width
        ),

      y:
        clamp(
          event.clientY -
          rect.top,
          0,
          rect.height
        )

    };

  }


  function getCenter(
    box
  ) {

    return {

      x:
        Number(box.x) +
        Number(box.width) /
        2,

      y:
        Number(box.y) +
        Number(box.height) /
        2

    };

  }


  function pointInside(
    point,
    box
  ) {

    return (
      point.x >= Number(box.x) &&
      point.y >= Number(box.y) &&
      point.x <=
        Number(box.x) +
        Number(box.width) &&
      point.y <=
        Number(box.y) +
        Number(box.height)
    );

  }


  function clamp(
    value,
    min,
    max
  ) {

    return Math.max(
      min,
      Math.min(
        max,
        value
      )
    );

  }


  function compareBoxes(a,b) {
    const page = Number(a.page_no) - Number(b.page_no);
    if (page) return page;
    const y = (Number(a.y) || 0) - (Number(b.y) || 0);
    if (y) return y;
    const x = (Number(a.x) || 0) - (Number(b.x) || 0);
    if (x) return x;
    return String(a.id || "").localeCompare(String(b.id || ""));
  }

  function sortReadingOrder(items) {
    const result = [];
    const pageNos = [...new Set(items.map(item => Number(item.page_no) || 1))].sort((a,b) => a-b);
    for (const pageNo of pageNos) {
      const pageItems = items.filter(item => (Number(item.page_no) || 1) === pageNo).slice().sort(compareBoxes);
      const rows = [];
      for (const item of pageItems) {
        const y = Number(item.y) || 0;
        const h = Math.max(1, Number(item.height) || 1);
        let row = rows.find(candidate => Math.abs(y - candidate.anchorY) <= Math.max(3, Math.min(h,candidate.minHeight) * 0.35));
        if (!row) {
          row = {anchorY:y,minHeight:h,items:[]};
          rows.push(row);
        }
        row.minHeight = Math.min(row.minHeight,h);
        row.items.push(item);
      }
      rows.sort((a,b) => a.anchorY-b.anchorY);
      rows.forEach(row => result.push(...row.items.sort((a,b) => {
        const x = (Number(a.x)||0)-(Number(b.x)||0);
        return x || String(a.id||"").localeCompare(String(b.id||""));
      })));
    }
    return result;
  }

  /* =======================================================
     IMAGE
  ======================================================= */

  function loadImage(
    src
  ) {

    return new Promise(
      (
        resolve,
        reject
      ) => {

        const image =
          new Image();


        image.onload =
          () =>
            resolve(
              image
            );


        image.onerror =
          () =>
            reject(
              new Error(
                "画像を読み込めませんでした。"
              )
            );


        image.crossOrigin = "anonymous";


        image.src =
          src;

      }
    );

  }


  /* =======================================================
     PDF
  ======================================================= */

  function loadPdfJs() {

    if (pdfPromise) {

      return pdfPromise;

    }


    pdfPromise =
      new Promise(
        (
          resolve,
          reject
        ) => {

          if (
            window.pdfjsLib
          ) {

            resolve(
              window.pdfjsLib
            );

            return;

          }


          const script =
            document.createElement(
              "script"
            );


          script.src =
            "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";


          script.onload =
            () => {

              if (
                !window.pdfjsLib
              ) {

                reject(
                  new Error(
                    "PDF.jsを読み込めませんでした。"
                  )
                );

                return;

              }


              window.pdfjsLib
                .GlobalWorkerOptions
                .workerSrc =
                "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";


              resolve(
                window.pdfjsLib
              );

            };


          script.onerror =
            () =>
              reject(
                new Error(
                  "PDF.jsの読み込みに失敗しました。"
                )
              );


          document.head.appendChild(
            script
          );

        }
      );


    return pdfPromise;

  }


  /* =======================================================
     FILE PARSER
  ======================================================= */

  async function fileToPages(file) {
    if (!window.TEST_SCORE_FILES?.parseFile) {
      throw new Error("共通ファイル変換ライブラリが読み込まれていません。画面を再読み込みしてください。");
    }

    const parsed = await window.TEST_SCORE_FILES.parseFile(file);
    const result = [];

    for (const page of parsed) {
      const url = URL.createObjectURL(page.blob);
      try {
        const image = await loadImage(url);
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth || page.width;
        canvas.height = image.naturalHeight || page.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("ページ画像を作成できませんでした。");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        result.push({ canvas, width: canvas.width, height: canvas.height });
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    return result;
  }

  async function convertPdf(
    file
  ) {

    const pdfjs =
      await loadPdfJs();


    const buffer =
      await file.arrayBuffer();


    const pdf =
      await pdfjs
        .getDocument({
          data:
            buffer
        })
        .promise;


    const result =
      [];


    for (
      let pageNo = 1;
      pageNo <=
      pdf.numPages;
      pageNo++
    ) {

      const page =
        await pdf.getPage(
          pageNo
        );


      const base =
        page.getViewport({
          scale: 1
        });


      const scale =
        Math.min(
          3,
          Math.max(
            1,
            3500 /
            Math.max(
              base.width,
              base.height
            )
          )
        );


      const viewport =
        page.getViewport({
          scale
        });


      const canvas =
        document.createElement(
          "canvas"
        );


      canvas.width =
        Math.ceil(
          viewport.width
        );


      canvas.height =
        Math.ceil(
          viewport.height
        );


      await page.render({

        canvasContext:
          canvas.getContext(
            "2d"
          ),

        viewport

      }).promise;


      result.push({

        canvas,

        width:
          canvas.width,

        height:
          canvas.height

      });

    }


    return result;

  }


  async function convertImage(
    file
  ) {

    const url =
      URL.createObjectURL(
        file
      );


    try {

      const image =
        await loadImage(
          url
        );


      const canvas =
        document.createElement(
          "canvas"
        );


      canvas.width =
        image.naturalWidth;


      canvas.height =
        image.naturalHeight;


      canvas
        .getContext("2d")
        .drawImage(
          image,
          0,
          0
        );


      return {

        canvas,

        width:
          canvas.width,

        height:
          canvas.height

      };

    } finally {

      URL.revokeObjectURL(
        url
      );

    }

  }


  /* =======================================================
     CANVAS -> BLOB
  ======================================================= */

  async function canvasToBlob(canvas, type = "image/png", quality) {
    if (!canvas || !(canvas instanceof HTMLCanvasElement)) {
      throw new Error("画像変換対象のCanvasがありません。");
    }
    if (!Number.isFinite(canvas.width) || !Number.isFinite(canvas.height)
        || canvas.width < 1 || canvas.height < 1) {
      throw new Error("画像サイズが不正です。解答用紙を再読み込みしてください。");
    }

    // Safari等のtoBlob実装差に備え、convertToBlobも利用する。
    if (typeof canvas.toBlob === "function") {
      const blob = await new Promise((resolve, reject) => {
        try {
          canvas.toBlob(result => {
            if (result && result.size > 0) resolve(result);
            else reject(new Error("Canvas画像をBlobに変換できませんでした。"));
          }, type, quality);
        } catch (error) {
          reject(error);
        }
      });
      return blob;
    }

    if (typeof canvas.convertToBlob === "function") {
      const blob = await canvas.convertToBlob({ type, quality });
      if (blob && blob.size > 0) return blob;
    }

    throw new Error("このブラウザはCanvas画像の保存に対応していません。");
  }

  /* =======================================================
     UPLOAD ANSWER SHEET
  ======================================================= */

  async function uploadAnswerSheet() {

    if (!selectedTestId) {

      setStatus(
        "テストIDが取得できません。",
        true
      );

      return;

    }


    const file =
      answerFile?.files?.[0];


    if (!file) {

      setStatus(
        "解答用紙ファイルを選択してください。",
        true
      );

      return;

    }


    uploadButton.disabled =
      true;


    try {

      const pageImages =
        await fileToPages(
          file
        );


      if (!pageImages.length) {

        throw new Error(
          "ページを取得できませんでした。"
        );

      }


      /*
       * 既存ページがある場合でも、
       * 新しいページ番号から追加。
       */

      let nextPageNo =
        pages.length
          ? Math.max(
              ...pages.map(
                page =>
                  Number(
                    page.page_no
                  ) || 0
              )
            ) + 1
          : 1;


      const uploaded =
        [];


      for (
        const page
        of pageImages
      ) {

        const pageNo =
          nextPageNo++;


        const blob =
          await canvasToBlob(
            page.canvas,
            "image/png"
          );


        const path =
          [
            selectedTestId,
            "answer-sheet",
            crypto.randomUUID(),
            `page-${String(
              pageNo
            ).padStart(
              3,
              "0"
            )}.png`
          ].join(
            "/"
          );


        setStatus(
          `解答用紙を保存しています... P${pageNo}`
        );


        const {
          error
        } =
          await supabaseClient
            .storage
            .from(
              "test-files"
            )
            .upload(
              path,
              blob,
              {
                contentType:
                  "image/png",

                cacheControl:
                  "3600",

                upsert:
                  false
              }
            );


        if (error) {

          throw error;

        }


        uploaded.push({

          pageNo,

          path,

          width:
            page.width,

          height:
            page.height,

          previewUrl:
            URL.createObjectURL(blob)

        });

      }


      const rows =
        uploaded.map(
          item => ({

            test_id:
              selectedTestId,
            subject_id: selectedSubjectId,

            page_no:
              item.pageNo,

            image_path:
              item.path,

            width_px:
              item.width,

            height_px:
              item.height,

            original_name:
              file.name

          })
        );


      const {
        data:
          inserted,
        error:
          insertError
      } =
        await supabaseClient
          .from(
            "test_pages"
          )
          .insert(
            rows
          )
          .select();


      if (insertError) {

        await supabaseClient
          .storage
          .from(
            "test-files"
          )
          .remove(
            uploaded.map(
              item =>
                item.path
            )
          );


        throw insertError;

      }


      pages =
        [
          ...pages,
          ...(inserted || []).map((row, index) => ({
            ...row,
            previewUrl: uploaded[index]?.previewUrl || null
          }))
        ];


      answerFile.value =
        "";


      candidates =
        [];


      await renderAllPages();


      /*
       * アップロード直後に自動検出。
       */

      setStatus(
        "解答用紙を登録しました。枠を自動検出しています..."
      );


      await detectAllPages();


    } catch (error) {

      console.error(
        "uploadAnswerSheet:",
        error
      );


      setStatus(
        error.message ||
        "解答用紙の登録に失敗しました。",
        true
      );

    } finally {

      uploadButton.disabled =
        false;

    }

  }


  /* =======================================================
     STATUS / NAVIGATION
  ======================================================= */

  function setStatus(message, isError = false) {
    if (!statusElement) return;
    statusElement.textContent = String(message || "");
    statusElement.style.color = isError ? "#b42318" : "#555";
    statusElement.style.background = isError ? "#fff1f0" : "#f5f6f7";
    statusElement.setAttribute("role", isError ? "alert" : "status");
    statusElement.setAttribute("aria-live", "polite");
  }

  function showError(message) {
    setStatus(message || "画面の読み込みに失敗しました。", true);
    if (viewer && !pages.length) {
      viewer.innerHTML = "";
      const panel = document.createElement("div");
      panel.className = "empty-view";
      const heading = document.createElement("strong");
      heading.textContent = "読み込みエラー";
      const detail = document.createElement("p");
      detail.textContent = String(message || "画面の読み込みに失敗しました。");
      panel.append(heading, detail);
      viewer.appendChild(panel);
    }
  }

  function goBack() {
    const params = new URLSearchParams(window.location.search);
    const testId = params.get("test") || selectedTestId;
    if (testId) {
      window.location.href = "/teacher/tests/preview?test=" + encodeURIComponent(testId);
    } else {
      window.location.href = "/teacher/tests";
    }
  }


  /* =======================================================
     UTIL
  ======================================================= */

  function getExtension(
    value
  ) {

    const clean =
      String(
        value || ""
      )
        .split("?")[0]
        .split("#")[0];


    const parts =
      clean.split(".");


    return (
      parts.length > 1
        ? parts.pop().toLowerCase()
        : ""
    );

  }


  function inferRole(
    box
  ) {

    switch (
      box.box_type
    ) {

      case "qr":
        return "qr";

case "answer": {
        const label = String(box.label || "").trim();
        if (/^大問/.test(label)) return "major";
        if (/^(?:小問|問)\s*\d/.test(label)) return "minor";
        return "answer";
      }

      default:
        return "other";

    }

  }


  function normalizeBoxType(
    value
  ) {

    const type =
      String(
        value ||
        ""
      )
        .trim()
        .toLowerCase();


    return ALLOWED_BOX_TYPES.includes(
      type
    )
      ? type
      : "other";

  }


  function isUuid(
    value
  ) {

    return (
      typeof value ===
      "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
        .test(
          value
        )
    );

  }


  /* =======================================================
     START
  ======================================================= */

  initialize();

})();
