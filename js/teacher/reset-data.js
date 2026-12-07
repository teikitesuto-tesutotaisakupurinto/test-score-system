"use strict";
let DB=null, tests=[];
document.addEventListener("DOMContentLoaded",initResetData);
async function initResetData(){
 try{
  DB=window.supabaseClient||window.SB;
  if(!DB)throw new Error("Supabase接続を初期化できません。");
  const auth=await requireRole("teacher");if(!auth)return;
  document.getElementById("teacherName").textContent=auth.profile?.name||"先生";
  document.getElementById("logoutButton").addEventListener("click",logout);
  document.getElementById("resetTestButton").addEventListener("click",resetOne);
  document.getElementById("resetAllButton").addEventListener("click",resetAll);
  await loadTests();
 }catch(e){status("resetTestStatus",e.message,true);}
}
async function loadTests(){
 tests=[];for(let from=0;;from+=1000){
  const {data,error}=await DB.from("tests").select("id,name,subject,grade,class_name,created_at").order("created_at",{ascending:false}).range(from,from+999);
  if(error)throw error;tests.push(...(data||[]));if(!data||data.length<1000)break;
 }
 const select=document.getElementById("resetTestSelect");select.replaceChildren(new Option("テストを選択してください",""));
 tests.forEach(t=>select.add(new Option([t.name,t.subject,t.grade,t.class_name].filter(Boolean).join(" / "),t.id)));
}
async function getAllStoragePaths(){
 const {data,error}=await DB.rpc("get_all_test_storage_paths");
 if(error)throw error;
 return data||[];
}
async function getStoragePathsForTest(testId){
 const {data,error}=await DB.rpc("get_test_storage_paths",{p_test_id:testId});
 if(error)throw error;
 return data||[];
}
async function removeStorage(paths){
 const buckets=new Map();
 (paths||[]).forEach(x=>{if(!x.bucket_id||!x.object_path)return;if(!buckets.has(x.bucket_id))buckets.set(x.bucket_id,new Set());buckets.get(x.bucket_id).add(x.object_path);});
 for(const [bucket,set] of buckets){
  const items=[...set];for(let i=0;i<items.length;i+=100){const {error}=await DB.storage.from(bucket).remove(items.slice(i,i+100));if(error)throw new Error(bucket+" のファイル削除に失敗しました: "+error.message);}
 }
}
async function resetOne(){
 const id=document.getElementById("resetTestSelect").value,phrase=document.getElementById("resetTestConfirm").value;
 if(!id)return status("resetTestStatus","初期化するテストを選択してください。",true);
 if(phrase!=="RESET TEST DATA")return status("resetTestStatus","確認文字列が一致しません。",true);
 const test=tests.find(x=>x.id===id);
 if(!confirm("「"+(test?.name||"選択テスト")+"」の答案・採点・設問・テスト設定を削除します。元に戻せません。続行しますか？"))return;
 const button=document.getElementById("resetTestButton");button.disabled=true;let dbDone=false;
 try{
  status("resetTestStatus","関連ファイルを確認しています...");
  const paths=await getStoragePathsForTest(id);
  const {data,error}=await DB.rpc("reset_test_data",{p_test_id:id,p_confirmation:"RESET TEST DATA"});if(error)throw error;dbDone=true;
  status("resetTestStatus","データベースを初期化しました。ファイルを削除しています...");
  await removeStorage(paths);status("resetTestStatus","初期化しました。削除行数："+(data?.deleted_rows??"—"));
  document.getElementById("resetTestConfirm").value="";await loadTests();
 }catch(e){status("resetTestStatus",(dbDone?"データベース初期化済み。Storageの後処理が未完了です: ":"初期化に失敗しました: ")+e.message,true);if(dbDone)await loadTests();}
 finally{button.disabled=false;}
}
async function resetAll(){
 if(document.getElementById("resetAllConfirm").value!=="RESET ALL TEST DATA")return status("resetAllStatus","確認文字列が一致しません。",true);
 if(!confirm("全テスト・全答案・全採点・模範解答・テスト設定を削除します。生徒・クラス・ログイン情報・年度は保持します。この操作は取り消せません。続行しますか？"))return;
 const button=document.getElementById("resetAllButton");button.disabled=true;let dbDone=false;
 try{
  status("resetAllStatus","関連ファイルを確認しています...");
  const paths=await getAllStoragePaths();
  const {data,error}=await DB.rpc("reset_all_test_data",{p_confirmation:"RESET ALL TEST DATA"});if(error)throw error;dbDone=true;
  status("resetAllStatus","データベースを初期化しました。保存ファイルを削除しています...");
  await removeStorage(paths);status("resetAllStatus","全初期化が完了しました。削除テスト数："+data+"件");
  document.getElementById("resetAllConfirm").value="";await loadTests();
 }catch(e){status("resetAllStatus",(dbDone?"データベース初期化済み。Storageの後処理が未完了です: ":"初期化に失敗しました: ")+e.message,true);if(dbDone)await loadTests();}
 finally{button.disabled=false;}
}
function status(id,message,error=false){const el=document.getElementById(id);el.textContent=message;el.style.color=error?"#b42318":"";}
