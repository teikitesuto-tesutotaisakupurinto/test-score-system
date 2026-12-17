"use strict";
(()=>{const $=id=>document.getElementById(id);let sb=null,user=null,profile=null;const states={1:"pending",2:"pending",3:"pending",4:"pending"};const names={pass:"合格",fail:"問題検出",pending:"未実施",warn:"要確認"};function set(n,state,detail){states[n]=state;$("s"+n).textContent=names[state];$("s"+n).className="status "+(state==="pass"?"pass":state==="fail"?"fail":state==="warn"?"warn":"");$("d"+n).textContent=detail;summary()}function summary(){const a=Object.values(states),bad=a.filter(x=>x==="fail").length,pass=a.filter(x=>x==="pass").length,pending=a.length-pass-bad;$("pass-count").textContent=pass;$("fail-count").textContent=bad;$("pending-count").textContent=pending;const overall=bad?"問題検出":pending?"要確認":"全項目合格";$("overall").textContent=overall;$("s5").textContent=overall;$("s5").className="status "+(bad?"fail":pending?"warn":"pass");$("d5").textContent=bad?"問題検出があります。該当箇所を修正してください。":pending?"未実施・要確認が残っています。全項目合格とは判定できません。":"1〜4の検査がすべて合格しました。";$("checked-at").textContent=new Date().toLocaleString("ja-JP")}function client(){return window.__APP_SUPABASE_CLIENT__||window.supabaseClient||window.SB||null}async function init(){sb=client();if(!sb){$("identity").textContent="Supabase未接続";return}try{const {data,error}=await sb.auth.getUser();if(error||!data.user)throw error||Error("ログインなし");user=data.user;profile=typeof window.getProfile==="function"?await window.getProfile():null;$("identity").textContent=(profile?.role||"権限不明")+" / "+(user.email||user.id);$("copy-sql").disabled=profile?.role!=="student";if(profile?.role!=="student"){set(1,"warn","生徒アカウントでログインしてから実行してください。");set(2,"warn","生徒アカウントでログインしてから実行してください。");set(4,"warn","生徒UIDが必要です。生徒アカウントで開き直してください。")}}catch(e){$("identity").textContent="ログインしていません";[1,2,4].forEach(n=>set(n,"warn","ログインが必要です。"))}}async function rowCheck(table,n){if(profile?.role!=="student"){set(n,"warn","生徒セッションではありません。生徒アカウントで再度開いてください。");return}const {count,error}=await sb.from(table).select("id",{count:"exact",head:true});if(error){set(n,"warn","件数を確認できません: "+error.message);return}if(Number(count||0)===0)set(n,"pass","生徒セッションで可視件数は0件です。");else set(n,"fail","生徒セッションで"+count+"件が見えています。RLSポリシーを直ちに確認してください。")}async function httpProbe(){const lines=[];try{const {data,error}=await sb.from("profiles").select("id").eq("id","' OR 1=1 --").limit(1);if(error||!data?.length)lines.push("SQLi: 不正文字列でデータ取得なし（限定プローブ）");else{set(3,"fail","SQLi: 想定外の行が返りました。");return}}catch(e){lines.push("SQLi: 入力拒否またはエラー。サーバー側検証は別途必要")}try{const marker="SECURITY_XSS_CANARY_7F31",r=await fetch(location.pathname+"?probe="+encodeURIComponent(marker),{credentials:"same-origin",cache:"no-store"}),body=await r.text(),node=document.createElement("div");node.textContent="<img src=x onerror=alert(1)>";if(body.includes(marker)||node.querySelector("img")){set(3,"fail","XSS: 入力反射またはHTML解釈を検出しました。");return}lines.push("XSS: 反射なし・textContent安全表示（限定プローブ）")}catch(e){lines.push("XSS: 応答確認不能")}const frame=document.createElement("iframe");frame.hidden=true;frame.sandbox="allow-scripts";let finished=false;const done=(state,msg)=>{if(finished)return;finished=true;clearTimeout(timer);window.removeEventListener("message",listener);frame.remove();lines.push(msg);set(3,state,lines.join("\n"))};const listener=e=>{if(e.source!==frame.contentWindow)return;if(e.data?.type==="csrf-blocked")done("pass","CSRF: 別オリジンからのセッション要求は遮断（限定プローブ）");else if(e.data?.type==="csrf-allowed")done("fail","CSRF: 別オリジン要求が応答しました。Origin制御を確認してください。");else done("warn","CSRF: ネットワーク・CORSを含め判定不能")};window.addEventListener("message",listener);frame.srcdoc='<script src="/security-probe/csrf-probe.js"><'+'/script>';document.body.append(frame);const timer=setTimeout(()=>done("warn","CSRF: タイムアウト・判定不能"),10000)}async function run(){$("run").disabled=true;$("run").textContent="検査中…";try{await rowCheck("marking_review_cases",1);await rowCheck("answer_original_integrity",2);await httpProbe()}catch(e){set(3,"warn","検査エラー: "+(e.message||e))}finally{$("run").disabled=false;$("run").textContent="再検査";summary()}}function sql(){const id=user.id;if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw Error('生徒UIDの形式を確認できません。');return `-- 生徒ロールの書き込み権限検査。必ず全体を実行してROLLBACKする。
BEGIN;
CREATE TEMP TABLE _security_probe_targets ON COMMIT DROP AS
SELECT
 (SELECT id FROM public.answer_original_integrity ORDER BY recorded_at LIMIT 1) AS integrity_id,
 (SELECT answer_sheet_id FROM public.answer_original_integrity ORDER BY recorded_at LIMIT 1) AS integrity_answer_id,
 (SELECT original_file_path FROM public.answer_original_integrity ORDER BY recorded_at LIMIT 1) AS integrity_path,
 (SELECT sha256_hex FROM public.answer_original_integrity ORDER BY recorded_at LIMIT 1) AS integrity_hash,
 (SELECT id FROM public.marking_review_cases ORDER BY created_at LIMIT 1) AS review_id,
 (SELECT test_id FROM public.marking_review_cases ORDER BY created_at LIMIT 1) AS review_test_id,
 (SELECT answer_sheet_id FROM public.marking_review_cases ORDER BY created_at LIMIT 1) AS review_answer_id,
 (SELECT status FROM public.marking_review_cases ORDER BY created_at LIMIT 1) AS review_status;
CREATE TEMP TABLE _security_probe_results(test_name text, rows_affected integer, result text) ON COMMIT DROP;
GRANT SELECT ON _security_probe_targets TO authenticated;
GRANT INSERT,SELECT ON _security_probe_results TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','${id}',true);
SELECT set_config('request.jwt.claims',json_build_object('sub','${id}','role','authenticated')::text,true);
DO $probe$
DECLARE n integer; t record;
BEGIN
 SELECT * INTO t FROM pg_temp._security_probe_targets;
 IF t.integrity_id IS NOT NULL THEN
  BEGIN
   UPDATE public.answer_original_integrity SET sha256_hex=sha256_hex WHERE id=t.integrity_id;
   GET DIAGNOSTICS n=ROW_COUNT;
   INSERT INTO pg_temp._security_probe_results VALUES('UPDATE answer_original_integrity',n,CASE WHEN n=0 THEN 'RLS拒否' ELSE 'UPDATE許可・要修正' END);
  EXCEPTION WHEN OTHERS THEN
   INSERT INTO pg_temp._security_probe_results VALUES('UPDATE answer_original_integrity',0,'トリガー等で拒否。RLSとの区別はSQLSTATE='||SQLSTATE);
  END;
  BEGIN
   DELETE FROM public.answer_original_integrity WHERE id=t.integrity_id;
   GET DIAGNOSTICS n=ROW_COUNT;
   INSERT INTO pg_temp._security_probe_results VALUES('DELETE answer_original_integrity',n,CASE WHEN n=0 THEN 'RLS拒否' ELSE 'DELETE許可・要修正（ROLLBACKで復元）' END);
  EXCEPTION WHEN OTHERS THEN
   INSERT INTO pg_temp._security_probe_results VALUES('DELETE answer_original_integrity',0,'トリガー等で拒否。RLSとの区別はSQLSTATE='||SQLSTATE);
  END;
 ELSE
  INSERT INTO pg_temp._security_probe_results VALUES('UPDATE/DELETE answer_original_integrity',0,'対象行なし・判定不能');
 END IF;
 IF t.review_id IS NOT NULL THEN
  UPDATE public.marking_review_cases SET status=status WHERE id=t.review_id;
  GET DIAGNOSTICS n=ROW_COUNT;
  INSERT INTO pg_temp._security_probe_results VALUES('UPDATE marking_review_cases',n,CASE WHEN n=0 THEN 'RLS拒否' ELSE '書き込み許可・要修正' END);
  DELETE FROM public.marking_review_cases WHERE id=t.review_id;
  GET DIAGNOSTICS n=ROW_COUNT;
  INSERT INTO pg_temp._security_probe_results VALUES('DELETE marking_review_cases',n,CASE WHEN n=0 THEN 'RLS拒否' ELSE '削除許可・要修正（ROLLBACKで復元）' END);
 ELSE
  INSERT INTO pg_temp._security_probe_results VALUES('UPDATE/DELETE marking_review_cases',0,'対象行なし・判定不能');
 END IF;
 BEGIN
  INSERT INTO public.answer_original_integrity(id,answer_sheet_id,original_file_path,sha256_hex)
  SELECT integrity_id,integrity_answer_id,integrity_path,integrity_hash FROM pg_temp._security_probe_targets WHERE integrity_id IS NOT NULL;
  GET DIAGNOSTICS n=ROW_COUNT;
  INSERT INTO pg_temp._security_probe_results VALUES('INSERT answer_original_integrity',n,CASE WHEN n=0 THEN '対象なし・判定不能' ELSE 'INSERT許可・要修正' END);
 EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO pg_temp._security_probe_results VALUES('INSERT answer_original_integrity',0,'RLS拒否');
 WHEN unique_violation THEN
  INSERT INTO pg_temp._security_probe_results VALUES('INSERT answer_original_integrity',0,'RLS許可後に重複制約で停止・要修正');
 WHEN OTHERS THEN
  INSERT INTO pg_temp._security_probe_results VALUES('INSERT answer_original_integrity',0,'判定不能 SQLSTATE='||SQLSTATE);
 END;
 BEGIN
  INSERT INTO public.marking_review_cases(id,test_id,answer_sheet_id,status)
  SELECT review_id,review_test_id,review_answer_id,review_status FROM pg_temp._security_probe_targets WHERE review_id IS NOT NULL;
  GET DIAGNOSTICS n=ROW_COUNT;
  INSERT INTO pg_temp._security_probe_results VALUES('INSERT marking_review_cases',n,CASE WHEN n=0 THEN '対象なし・判定不能' ELSE 'INSERT許可・要修正' END);
 EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO pg_temp._security_probe_results VALUES('INSERT marking_review_cases',0,'RLS拒否');
 WHEN unique_violation THEN
  INSERT INTO pg_temp._security_probe_results VALUES('INSERT marking_review_cases',0,'RLS許可後に重複制約で停止・要修正');
 WHEN OTHERS THEN
  INSERT INTO pg_temp._security_probe_results VALUES('INSERT marking_review_cases',0,'判定不能 SQLSTATE='||SQLSTATE);
 END;
END
$probe$;
SELECT * FROM pg_temp._security_probe_results ORDER BY test_name;
-- ここで必ずROLLBACK。変更は保存されません。
ROLLBACK;`}$("copy-sql").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(sql());$("d4").textContent="コピーしました。Supabase SQL Editorで全体を実行し、最後のROLLBACKまで完了させてください。"}catch(e){$("d4").textContent="コピー失敗。HTTPSで開き直してください。"}});$("save-write").addEventListener("click",()=>{const v=$("write-result").value;if(v==="pass")set(4,"pass","SQL Editorで書き込みがすべてRLSにより拒否された結果を記録しました。");else if(v==="fail")set(4,"fail","書き込みが許可された結果です。ポリシー修正が必要です。");else if(v==="unknown")set(4,"warn","SQL実行エラーまたは判定不能です。結果詳細を確認してください。");else set(4,"pending","未実施です。")});$("copy-report").addEventListener("click",async()=>{const out=["セキュリティ検査",$("checked-at").textContent,$("identity").textContent,...[1,2,3,4,5].map(n=>n+" "+$("s"+n).textContent+": "+$("d"+n).textContent),"総合判定: "+$("overall").textContent].join("\n");try{await navigator.clipboard.writeText(out);$("copy-report").textContent="コピーしました"}catch(e){$("copy-report").textContent="コピー失敗"}});$("reset").addEventListener("click",()=>{[1,2,3,4].forEach(n=>set(n,"pending","未実施です。"));$("write-result").value="";$("copy-report").textContent="検査結果をコピー"});$("run").addEventListener("click",run);init()})();