-- ============================================================
-- 全テスト・答案データを初期状態に戻す（Supabase SQL Editor用）
-- ============================================================
-- 注意：
--   このSQLは全テスト・答案・採点・テスト設定を削除します。
--   生徒・クラス・profiles・Authユーザー・academic_years は削除しません。
--   Storage内の画像/PDFファイルはこのSQLだけでは削除されません。
--   Storageファイルも削除する場合は、管理者画面の「全テストデータを初期化」を使用してください。
--   実行前にSupabaseのバックアップを取得してください。
--
-- 対象：
--   全テスト、答案、答案ページ、答案クロップ、採点記号、得点、
--   解答欄、模範解答、用紙ページ、問題・統計・公開結果、QR関連データ
--
-- 実行はトランザクション内です。途中でエラーになった場合はROLLBACKしてください。
-- ============================================================

BEGIN;

DO $reset$
DECLARE
  v_table text;
  v_rows bigint;
  v_total bigint := 0;
  v_child_tables text[] := ARRAY[
    'answer_regions',
    'answer_sheet_pages',
    'mark_objects',
    'scores'
  ];
  v_test_tables text[] := ARRAY[
    'test_publications',
    'test_statistics',
    'item_statistics',
    'student_test_results',
    'viewpoint_results',
    'test_model_pages',
    'model_answer_pages',
    'test_pages',
    'layout_boxes',
    'questions',
    'qr_stickers',
    'qr_sticker_batches',
    'answer_sheets'
  ];
BEGIN
  -- 答案IDを参照する子テーブルから削除
  FOREACH v_table IN ARRAY v_child_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = v_table
           AND column_name = 'answer_sheet_id'
       ) THEN
      EXECUTE format(
        'DELETE FROM public.%I WHERE answer_sheet_id IN (SELECT id FROM public.answer_sheets)',
        v_table
      );
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_total := v_total + v_rows;
      RAISE NOTICE '%: % rows deleted', v_table, v_rows;
    END IF;
  END LOOP;

  -- QRシールがバッチIDだけを持つ旧スキーマにも対応
  IF to_regclass('public.qr_stickers') IS NOT NULL
     AND to_regclass('public.qr_sticker_batches') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public'
         AND table_name='qr_stickers'
         AND column_name='batch_id'
     ) THEN
    EXECUTE 'DELETE FROM public.qr_stickers WHERE batch_id IN (SELECT id FROM public.qr_sticker_batches)';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_total := v_total + v_rows;
    RAISE NOTICE 'qr_stickers by batch_id: % rows deleted', v_rows;
  END IF;

  -- test_idを持つテスト関連テーブルを依存順に削除
  FOREACH v_table IN ARRAY v_test_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = v_table
           AND column_name = 'test_id'
       ) THEN
      EXECUTE format('DELETE FROM public.%I WHERE test_id IN (SELECT id FROM public.tests)', v_table);
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_total := v_total + v_rows;
      RAISE NOTICE '%: % rows deleted', v_table, v_rows;
    END IF;
  END LOOP;

  DELETE FROM public.tests;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  RAISE NOTICE 'tests: % rows deleted', v_rows;
  RAISE NOTICE 'Total deleted rows: %', v_total;
END
$reset$;

COMMIT;
