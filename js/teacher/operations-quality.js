"use strict";
let DB=null,USER=null,TESTS=[],CHANNEL=null;
const $=id=>document.getElementById(id);
document.addEventListener("DOMContentLoaded",init);
window.addEventListener("online",renderNetwork);
window.addEventListener("offline",renderNetwork);
async function init(){
 try{
  DB=window.supabaseClient||window.SB;if(!DB)throw new Error("Supabase Clientを初期化できません。");
  const auth=await requireRole("teacher");if(!auth)return;USER=auth.user?.id;
  $("teacherName").textContent=auth.profile?.name||"先生";
  renderNetwork();
  const {data,error}=await DB.from("tests").select("id,name,test_date,created_by,shared_marking_enabled,results_published").order("test_date",{ascending:false});
  if(error)throw error;TESTS=data||[];
  $("qualityTest").innerHTML=TESTS.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+' ('+esc(t.test_date||"日付未設定")+')</option>').join("");
  $("qualityTest").addEventListener("change",loadSelected);
  $("fullCreditBtn").onclick=()=>applyAdjustment("full_credit");
  $("excludeBtn").onclick=()=>applyAdjustment("exclude");
  $("retentionPreview").onclick=previewRetention;
  await loadPolicies();await loadSelected();
 }catch(e){status(e.message,true);}
}
function status(message,error=false){$("qualityStatus").textContent=message;$("qualityStatus").classList.toggle("error",error);}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function renderNetwork(){$("networkState").textContent=navigator.onLine?"オンライン：共同採点・サーバー保存を利用できます。":"オフライン：共同採点・サーバー保存を停止しています。";$("offlineQueue").textContent="この端末の未同期採点キューはまだ有効化されていません。";}
async function loadSelected(){
 const testId=$("qualityTest").value;if(!testId)return;
 try{status("選択したテストの進捗と確認対象を取得しています…");
  if(CHANNEL)await DB.removeChannel(CHANNEL);
  CHANNEL=DB.channel("quality-"+testId).on("postgres_changes",{event:"*",schema:"public",table:"shared_marking_assignments",filter:"test_id=eq."+testId},()=>loadProgress(testId)).on("postgres_changes",{event:"*",schema:"public",table:"scores"},()=>loadProgress(testId)).subscribe();
  await Promise.all([loadProgress(testId),loadReviews(testId),loadQuestions(testId)]);
  status("読み込みが完了しました。");
 }catch(e){status(e.message,true);}
}
async function loadProgress(testId){
 const [{data:assignments,error:aErr},{data:boxes,error:bErr},{data:answers,error:sErr}]=await Promise.all([
 DB.from("shared_marking_assignments").select("id,layout_box_id,assigned_teacher_id,assigned_at,lease_expires_at,completed_at").eq("test_id",testId),
 DB.from("layout_boxes").select("id").eq("test_id",testId).eq("box_type","answer").in("box_role",["answer","minor"]),
 DB.from("answer_sheets").select("id,status").eq("test_id",testId).not("student_id","is",null)
 ]);
 if(aErr)throw aErr;if(bErr)throw bErr;if(sErr)throw sErr;
 const total=(boxes||[]).length,done=(assignments||[]).filter(x=>x.completed_at).length,active=(assignments||[]).filter(x=>!x.completed_at&&new Date(x.lease_expires_at)>new Date()).length;
 $("progressSummary").textContent="解答枠 "+total+"件 / 完了 "+done+"件 / 担当中 "+active+"件";
 $("progressRows").innerHTML='<div class="quality-status">答案登録 '+(answers||[]).length+'件　・　分担完了 '+done+' / '+total+'</div>';
}
async function loadQuestions(testId){
 const {data,error}=await DB.from("layout_boxes").select("id,label,question_id,points,major_no,minor_no,sort_order").eq("test_id",testId).eq("box_type","answer").in("box_role",["answer","minor"]).order("sort_order");
 if(error)throw error;
 const seen=new Set(),rows=[];
 (data||[]).forEach(x=>{const id=x.question_id||x.id;if(!seen.has(id)){seen.add(id);rows.push({id,label:x.label||((x.major_no||"")+"-"+(x.minor_no||"")),points:x.points});}});
 $("qualityQuestion").innerHTML=rows.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.label||"問題")+'（'+esc(x.points||"")+'点）</option>').join("");
}
async function loadReviews(testId){
 const {data,error}=await DB.from("marking_review_cases").select("*").eq("test_id",testId).neq("status","resolved").order("created_at",{ascending:false});
 if(error)throw error;
 $("reviewQueue").innerHTML=(data||[]).map(r=>'<div style="border-top:1px solid #e2e8f0;padding:10px 0"><strong>'+esc(r.status==="third_review"?"第三者確認":r.status==="second_review"?"二次採点":"確認待ち")+'</strong><div class="quality-muted">答案 '+esc(r.answer_sheet_id)+' / 問題 '+esc(r.question_id)+' / 一次 '+esc(r.primary_score)+'点</div>'+reviewControls(r)+'</div>').join("")||'<div class="quality-muted">未解決の確認案件はありません。</div>';
 (data||[]).forEach(r=>{
  const second=$("second-"+r.id),third=$("third-"+r.id);
  second?.addEventListener("click",()=>saveSecond(r.id));
  third?.addEventListener("click",()=>saveThird(r.id));
 });
}
function reviewControls(r){
 if(r.status==="second_review")return '<label>二次採点</label><input id="second-score-'+r.id+'" type="number" step="0.1" style="width:100px;padding:6px"><button class="quality-btn" id="second-'+r.id+'">二次採点を確定</button>';
 if(r.status==="third_review")return '<div class="quality-muted">二次採点 '+esc(r.secondary_score)+'点（一次と不一致）</div><label>第三者の確定点</label><input id="third-score-'+r.id+'" type="number" step="0.1" style="width:100px;padding:6px"><button class="quality-btn" id="third-'+r.id+'">第三者判定を確定</button>';
 return "";
}
async function saveSecond(id){
 const val=Number($("second-score-"+id).value);if(!Number.isFinite(val)||val<0)return alert("二次採点の点数を入力してください。");
 const {data:row,error}=await DB.from("marking_review_cases").select("*").eq("id",id).single();if(error)throw error;
 if(row.primary_grader_id===USER)return alert("一次採点者とは別の先生が確認してください。");
 const same=Math.abs(Number(row.primary_score)-val)<0.0001;
 const {error:saveError}=await DB.from("marking_review_cases").update({secondary_score:val,secondary_grader_id:USER,status:same?"resolved":"third_review",updated_at:new Date().toISOString(),resolution_note:same?"一次・二次採点一致":null}).eq("id",id);
 if(saveError)throw saveError;
 if(same){const {error:updateError}=await DB.from("scores").update({score:val,marked_by:USER,marked_at:new Date().toISOString()}).eq("answer_sheet_id",row.answer_sheet_id).eq("question_id",row.question_id);if(updateError)throw updateError;}
 await loadReviews(row.test_id);
}
async function saveThird(id){
 const val=Number($("third-score-"+id).value);if(!Number.isFinite(val)||val<0)return alert("第三者の確定点を入力してください。");
 const {data:row,error}=await DB.from("marking_review_cases").select("*").eq("id",id).single();if(error)throw error;
 if([row.primary_grader_id,row.secondary_grader_id].includes(USER))return alert("一次・二次採点者とは別の先生が第三者確認してください。");
 const {error:updateError}=await DB.from("scores").update({score:val,marked_by:USER,marked_at:new Date().toISOString()}).eq("answer_sheet_id",row.answer_sheet_id).eq("question_id",row.question_id);if(updateError)throw updateError;
 const {error:caseError}=await DB.from("marking_review_cases").update({third_score:val,third_reviewer_id:USER,status:"resolved",resolution_note:"第三者判定で確定",updated_at:new Date().toISOString()}).eq("id",id);if(caseError)throw caseError;
 await loadReviews(row.test_id);
}
async function applyAdjustment(type){
 const testId=$("qualityTest").value,questionId=$("qualityQuestion").value,reason=$("adjustReason").value.trim();
 if(!testId||!questionId||reason.length<3)return alert("問題と3文字以上の変更理由を入力してください。");
 if(!confirm(type==="full_credit"?"対象問題の採点済み答案を全員満点にします。実行しますか？":"対象問題を採点対象外として全員0点にします。実行しますか？"))return;
 const {data,error}=await DB.rpc("apply_question_score_adjustment",{p_test_id:testId,p_question_id:questionId,p_adjustment_type:type,p_reason:reason});
 if(error)throw error;$("adjustResult").textContent=(data||0)+"件を変更しました。変更履歴に記録されています。";
}
async function loadPolicies(){
 const {data,error}=await DB.from("data_retention_policies").select("*").order("policy_key");if(error)throw error;
 $("retentionPolicies").innerHTML=(data||[]).map(p=>'<div class="quality-status"><strong>'+esc(p.display_name)+'</strong><div class="quality-muted">'+esc(p.description)+'</div><div>実行設定：'+(p.execution_enabled?"有効":"無効")+' / '+(p.retain_indefinitely?"長期保管":esc(p.retention_years)+"年")+'</div></div>').join("");
}
async function previewRetention(){
 const {data:tests,error}=await DB.from("tests").select("id,test_date").not("test_date","is",null);if(error)throw error;
 const cutoff=new Date();cutoff.setFullYear(cutoff.getFullYear()-2);
 const eligible=(tests||[]).filter(t=>new Date(t.test_date+"T00:00:00")<=cutoff).map(t=>t.id);
 const {data:answers,error:aErr}=eligible.length?await DB.from("answer_sheets").select("id,original_file_path").in("test_id",eligible):{data:[],error:null};if(aErr)throw aErr;
 const {data:graduates,error:gErr}=await DB.from("students").select("id,graduated_at").not("graduated_at","is",null).lte("graduated_at",new Date().toISOString().slice(0,10));if(gErr)throw gErr;
 $("retentionPreviewResult").innerHTML='答案画像の削除候補：'+(answers||[]).filter(a=>a.original_file_path).length+'件<br>卒業済み個人情報の匿名化候補：'+(graduates||[]).length+'件<br><span class="quality-muted">これは候補件数の確認のみです。実データの削除・匿名化はまだ実行していません。</span>';
}
