# セキュリティ運用・バックアップ／復旧手順

## 現在の制約

このプロジェクトのSupabase組織はFreeプランです。Freeプランでは自動データベースバックアップとPoint-in-Time Recoveryは提供されません。また、Supabaseの通常のデータベースダンプは `auth` と `storage` などの管理スキーマを除外するため、Storageの実ファイルと認証ユーザーは別途扱う必要があります。

- Supabase料金表: https://supabase.com/pricing
- Supabase本番チェックリスト: https://supabase.com/docs/guides/deployment/going-into-prod
- CLIバックアップ／復旧: https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore
- Storageオブジェクトのダウンロード: https://supabase.com/docs/guides/storage/management/download-objects

## バックアップ先の要件

答案・氏名・成績などの個人情報を含むため、GitHubリポジトリや公開フォルダには保存しない。暗号化された別サービス／別アカウントの非公開領域に保管し、アクセス権を最小限にする。バックアップ用の資格情報はリポジトリへ登録しない。

## データベースのバックアップ

Supabase CLIとPostgreSQLクライアントを使える信頼済み端末で実施する。接続文字列は環境変数などの秘密領域に置き、コマンド履歴・ログ・ソースコードに残さない。

```bash
mkdir -p backups
supabase db dump --remote="$SUPABASE_DB_URL" -f backups/roles.sql --role-only
supabase db dump --remote="$SUPABASE_DB_URL" -f backups/schema.sql
supabase db dump --remote="$SUPABASE_DB_URL" -f backups/data.sql --use-copy --data-only -x "storage.buckets_vectors" -x "storage.vector_indexes"
```

このダンプにはSupabase管理スキーマの認証ユーザー、Storageのメタデータ／実ファイルは含まれない。データベースのスキーマとアプリケーションデータだけで完全復旧できると考えないこと。

## Storageファイルのバックアップ

現在の非公開バケット4つをそれぞれ別途エクスポートする。Supabase CLIのStorageコピー機能を使い、暗号化されたバックアップ領域へコピーする。

```bash
supabase storage cp ss:///answer-files backups/storage/answer-files -r --experimental --remote
supabase storage cp ss:///model-answers backups/storage/model-answers -r --experimental --remote
supabase storage cp ss:///student-answers backups/storage/student-answers -r --experimental --remote
supabase storage cp ss:///test-files backups/storage/test-files -r --experimental --remote
```

コピー後、バケットごとのファイル数・合計容量を記録し、数件を実際に開いてハッシュまたはサイズを照合する。バックアップ先は本番Supabaseプロジェクトと別の障害ドメインにする。

## 復旧テスト

本番プロジェクトへ直接復元しない。先に別の復旧先プロジェクトを用意し、次の順で検証する。

1. ロール、スキーマ、データを復元する。
2. マイグレーションを適用し、RLS・Storageバケット・ポリシーを再構成する。
3. 4バケットの実ファイルを戻す。
4. 認証ユーザーは安全な再発行／招待フローで再作成し、既存パスワードをバックアップから復元しない。
5. 教員・生徒アカウントでログインし、他人の答案・成績を読めないことを確認する。
6. 代表的なテストの答案画像・採点結果・公開状態・集計値を照合する。

## 完了判定

バックアップファイルが作成できただけでは完了としない。別プロジェクトへの復元、Storageファイルの復元、教員／生徒のログイン、権限検査、答案・成績の照合が成功して初めて「復元テスト済み」と記録する。

現時点では外部バックアップ先が未設定のため、自動バックアップと復元テストは未完了。
