# セキュリティ運用・バックアップ／復旧手順

## 現在の制約

このプロジェクトのSupabase組織はFreeプランです。FreeプランではSupabaseが保持するデータベースバックアップをDashboardからダウンロードできず、Point-in-Time Recovery（PITR）も利用できません。必要な時点の外部保管には、CLI等による手動／定期ダンプを別途構成する必要があります。また、Supabaseの通常のデータベースダンプは `auth` と `storage` などの管理スキーマを除外するため、Storageの実ファイルと認証ユーザーは別途扱う必要があります。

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

## ランサムウェア・不正アクセス発生時の初動

1. **採点・答案アップロードを停止**し、影響範囲を広げない。Renderの公開停止が必要な場合は、担当者がDashboardから対象サービスを停止する。停止操作は生徒・先生の利用に影響するため、平時の診断では実行しない。
2. **Supabaseの認証セッションを失効**し、侵害された可能性のある先生アカウントを無効化する。Supabase組織・GitHub・Renderの管理者アカウントも別端末から確認し、MFAを有効化する。
3. **サービスロールキー、DBパスワード、バックアップ資格情報**が漏れた疑いがある場合は、Supabase Dashboardからローテーションする。秘密値をチャット・GitHub・ログへ貼り付けない。
4. **ログと証拠を保全**する。認証ログ、Storageログ、Postgresログ、Renderデプロイ履歴、GitHub Actions履歴を時刻付きで保存し、原因が分かる前に証拠や元データを消さない。
5. **本番環境へ直接戻さない**。隔離した復旧先にDBと4バケットを復元し、RLS・Storageポリシー、先生／生徒の権限、答案画像、採点結果、公開状態を検査する。
6. 検査が終わった復旧先へ切り替える。管理者・先生の認証情報を再発行し、関係者へ必要な範囲で連絡する。
7. 復旧後も原因修正・資格情報ローテーション・アクセス検査が終わるまで通常運用へ戻さない。

## 原本の暗号化・改ざん検知

- HTTPSで通信し、Supabase Storageの保存時暗号化はSupabaseの管理範囲で提供される。アプリ側で暗号鍵を独自管理しているわけではない。
- 答案原本はアップロード時にブラウザのWeb Crypto APIでSHA-256を計算し、answer_original_integrity に記録する。
- 同テーブルには記録のUPDATE／DELETEを拒否するトリガーがある。これはハッシュ記録の改変を防ぐ仕組みであり、Storage内の原本自体を物理的に変更不能にする機能ではない。
- ハッシュの記録が存在することと、現在のファイル内容が一致することは別の検査である。復旧・監査時にはStorageから取得した原本を再ハッシュして比較する。

## 自動化の前提と未完了事項

Supabase FreeプランではDashboardからDBバックアップをダウンロードできず、PITRも利用できない。CLI等による外部ダンプは別途構成可能だが、保存先・資格情報が必要。外部の暗号化バックアップ先と専用資格情報が未設定のままでは、Render Cron等を作っても信頼できるバックアップにはならない。個人情報を含む答案・成績をGitHubや一時ディスクへ保存する運用は採用しない。

2026-12-17のDB実測では、答案原本6件すべてにSHA-256記録が存在する。既存の記録は変更・削除しない。ハッシュ記録の存在確認と、現在のStorage原本を再取得してハッシュ値を照合する検査は別であるため、定期監査では両方を実施する。

自動バックアップを完了するには、暗号化された外部保存先（例：利用者が管理する非公開オブジェクトストレージ）と資格情報をRenderのSecret Environment Variables等へ登録し、DBダンプと4バケットのStorageファイルを別々に保存する必要がある。保存先・資格情報なしに本番データを外部送信しない。
