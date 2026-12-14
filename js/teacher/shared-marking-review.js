"use strict";
let DB=null,TEST_ID=null,USER_ID=null,CURRENT=null,STAGE=null,MAX_POINTS=0;
const $=id=>document.getElementById(id);
document.addEventListener("DOMContentLoaded",init);
async function init(){
 try{
  DB=window.supabaseClient||window.SB;
  const auth=await requireRole("teacher");if(!auth)return;
  USER_ID=auth.user.id;$("teacherName").textContent=auth.profile?.name||"先生";
  $("logoutButton").addEventListener("click",async()=>{ $("logoutButton").disabled=true;await (window.signOut||window.logout)();});
  TEST_ID=new URLSearchParams(location.search).get("test");
  if(!TEST_ID)throw new Error("テストIDが指定されていません。");
  const subjectId=new URLSearchParams(location.search).get("subject");\n  $("backToMarking").href="/teacher/marking/mark?test="+encodeURIComponent(TEST_ID)+(subjectId?"&subject="+encodeURIComponent(subjectId):"");
  const {data:test,error}=await DB.from("tests").select("id,name,shared_marking_enabled").eq("id",TEST_ID).maybeSingle();
  if(error)throw error;if(!test||test.shared_marking_enabled!==true)throw new Error("このテストでは二重確認を利用できません。");
  await claimNext();
 }catch(e){status(e.message,true);}
}
function status(message,error=false){$("reviewStatus").textContent=message;$("reviewStatus").classList.toggle("error",error);}
async function claimNext(){
 $("reviewCase").hidden=true;$("reviewEmpty").hidden=true;$("nextReview").disabled=true;
 status("確認対象を取得しています...");
 const {data:reviewId,error}=await DB.rpc("claim_shared_marking_review",{p_test_id:TEST_ID});
 if(error)throw error;
 if(!reviewId){$("reviewEmpty").hidden=false;status("現在、確認対象はありません。");return;}
 const {data:r,error:reviewError}=await DB.from("marking_review_cases").select("id,test_id,answer_sheet_id,question_id,layout_box_id,primary_score,primary_grader_id,secondary_score,secondary_grader_id,status,third_score,third_reviewer_id").eq("id",reviewId).single();
 if(reviewError)throw reviewError;
 const [{data:a,error:ae},{data:b,error:be},{data:region,error:re}]=await Promise.all([
  DB.from("answer_sheets").select("id,student_id,subject_id,original_file_path").eq("id",r.answer_sheet_id).single(),
  DB.from("layout_boxes").select("id,label,points,major_no,minor_no,page_no").eq("id",r.layout_box_id).single(),
  DB.from("answer_regions").select("image_path,page_no").eq("answer_sheet_id",r.answer_sheet_id).eq("layout_box_id",r.layout_box_id).maybeSingle()
 ]);
 if(ae)throw ae;if(be)throw be;if(re)throw re;
 const {data:student,error:se}=await DB.from("students").select("student_no,name,grade,class_name").eq("id",a.student_id).maybeSingle();
 if(se)throw se;
 let imagePath=region?.image_path||a.original_file_path;
 let signedUrl=null;
 if(imagePath){const imageBucket=region?.image_path?"student-answers":"test-files";const {data:signed,error:signedError}=await DB.storage.from(imageBucket).createSignedUrl(imagePath,1800);if(!signedError)signedUrl=signed.signedUrl;}
 CURRENT=r;STAGE=r.status==="third_review"?"third":"second";MAX_POINTS=Number(b.points)||0;
 $("studentLabel").textContent=[student?.student_no,student?.name,student?.grade,student?.class_name].filter(Boolean).join(" / ")||"生徒情報";
 $("questionLabel").textContent=b.label||("大問 "+(b.major_no??"")+" / 小問 "+(b.minor_no??""));
 $("stageLabel").textContent=STAGE==="second"?"二次確認":"第三者確認";
 $("priorScores").textContent=STAGE==="second"?"一次採点："+r.primary_score+"点":"一次採点："+r.primary_score+"点　／　二次採点："+r.secondary_score+"点";
 $("maxPoints").textContent="配点："+MAX_POINTS+"点";
 $("reviewScore").value="";
 $("reviewScore").max=String(MAX_POINTS);
 const visual=$("answerVisual");visual.innerHTML="";
 if(signedUrl){
  const ext=(imagePath.split(".").pop()||"").toLowerCase();
  if(["pdf"].includes(ext)){const frame=document.createElement("iframe");frame.className="review-frame";frame.src=signedUrl;visual.appendChild(frame);}
  else{const img=document.createElement("img");img.className="review-image";img.src=signedUrl;img.alt="確認する答案";visual.appendChild(img);}
 }else{visual.textContent="答案画像を読み込めませんでした。画像ファイルの権限またはクロップデータを確認してください。";}
 $("reviewCase").hidden=false;
 $("submitReview").disabled=false;
 $("submitReview").onclick=submitReview;
 status("答案を確認し、一次採点者とは独立して点数を入力してください。");
}
async function submitReview(){
 const score=Number($("reviewScore").value);
 if($("reviewScore").value.trim()===""||!Number.isFinite(score)||score<0||score>MAX_POINTS){status("0点以上、配点以下の点数を入力してください。",true);return;}
 const button=$("submitReview");button.disabled=true;
 try{
  const {data,error}=await DB.rpc("submit_marking_review_score",{p_review_id:CURRENT.id,p_stage:STAGE,p_score:score});
  if(error)throw error;
  const message=data==="resolved"?(STAGE==="second"?"一次・二次採点が一致しました。確認完了です。":"第三者確認で確定しました。確認完了です。"):"一次・二次採点が一致しません。第三者確認へ回しました。";
  status(message);
  $("nextReview").disabled=false;
  $("nextReview").onclick=async()=>{try{await claimNext();}catch(e){status(e.message,true);}};
 }catch(e){status(e.message||"確認結果を保存できませんでした。",true);button.disabled=false;}
}
