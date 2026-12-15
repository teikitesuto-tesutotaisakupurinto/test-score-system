import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.0";
const APP_ORIGIN = "https://test-score-system.onrender.com";
const cors = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-retention-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin"
};
Deno.serve(async(req:Request)=>{
 const requestOrigin = req.headers.get("Origin");
 if (requestOrigin && requestOrigin !== APP_ORIGIN) return reply({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({error:"POST only"},405);
 try{
  const url=Deno.env.get("SUPABASE_URL")!,key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  if(!url||!key)throw new Error("Supabase service credentials are unavailable.");
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:authorized,error:authError}=await admin.rpc("verify_retention_cron_token",{p_token:req.headers.get("x-retention-token")||""});
  if(authError||authorized!==true)return reply({error:"Unauthorized"},401);
  const body=await req.json().catch(()=>({})),preview=body?.dry_run===true;
  const [imagePolicy,personalPolicy]=await Promise.all([
   admin.from("data_retention_policies").select("execution_enabled,retention_years").eq("policy_key","answer_images").single(),
   admin.from("data_retention_policies").select("execution_enabled,retention_years").eq("policy_key","student_personal_data").single()
  ]);
  if(imagePolicy.error||personalPolicy.error)throw new Error("保持ポリシーを取得できません。");
  const result:any={dry_run:preview,answer_images:{candidates:0,processed:0,failed:0},student_personal_data:{candidates:0,processed:0,failed:0}};
  const cutoff=new Date();cutoff.setUTCFullYear(cutoff.getUTCFullYear()-2);
  const [ended,legacy]=await Promise.all([
   admin.from("tests").select("id").not("ended_at","is",null).lte("ended_at",cutoff.toISOString()),
   admin.from("tests").select("id").is("ended_at",null).lte("test_date",cutoff.toISOString().slice(0,10))
  ]);
  if(ended.error||legacy.error)throw new Error("試験の保持期限を取得できません。");
  const testIds=[...new Set([...(ended.data||[]),...(legacy.data||[])].map(x=>x.id))];
  if(imagePolicy.data.execution_enabled&&testIds.length){
   const {data:answers,error}=await admin.from("answer_sheets").select("id,original_file_path,rendered_file_path").in("test_id",testIds);
   if(error)throw error;result.answer_images.candidates=(answers||[]).length;
   if(!preview)for(const answer of answers||[])try{
    const [pages,regions]=await Promise.all([
     admin.from("answer_sheet_pages").select("file_path").eq("answer_sheet_id",answer.id),
     admin.from("answer_regions").select("image_path").eq("answer_sheet_id",answer.id).not("image_path","is",null)
    ]);
    if(pages.error||regions.error)throw new Error("答案画像の参照を取得できません。");
    const paths=[...new Set([answer.original_file_path,answer.rendered_file_path,...(pages.data||[]).map(x=>x.file_path),...(regions.data||[]).map(x=>x.image_path)].filter(Boolean))];
    for(let i=0;i<paths.length;i+=100){const {error:e}=await admin.storage.from("test-files").remove(paths.slice(i,i+100));if(e)throw e;}
    const [a,b,c]=await Promise.all([
     admin.from("answer_sheets").update({original_file_path:null,rendered_file_path:null,updated_at:new Date().toISOString()}).eq("id",answer.id),
     admin.from("answer_regions").update({image_path:null}).eq("answer_sheet_id",answer.id),
     admin.from("answer_sheet_pages").delete().eq("answer_sheet_id",answer.id)
    ]);
    if(a.error||b.error||c.error)throw new Error("答案画像の参照情報を整理できません。");
    result.answer_images.processed++;
   }catch(e){result.answer_images.failed++;console.error("答案画像保持期限処理",answer.id,e);}
  }
  if(personalPolicy.data.execution_enabled){
   const {data:graduates,error}=await admin.from("students").select("id,auth_user_id,name").not("graduated_at","is",null).lte("graduated_at",new Date().toISOString().slice(0,10));
   if(error)throw error;
   const pending=(graduates||[]).filter(s=>s.name!=="卒業生"||s.auth_user_id);
   result.student_personal_data.candidates=pending.length;
   if(!preview)for(const s of pending)try{
    const anon="ANON-"+s.id.replaceAll("-","").slice(0,20);
    const {error:e}=await admin.rpc("anonymize_graduated_student",{p_student_id:s.id,p_anonymous_no:anon});
    if(e)throw e;
    if(s.auth_user_id){
     const {error:authDeleteError}=await admin.auth.admin.deleteUser(s.auth_user_id);
     if(authDeleteError)throw authDeleteError;
     const {error:clearError}=await admin.from("students").update({auth_user_id:null,updated_at:new Date().toISOString()}).eq("id",s.id);
     if(clearError)throw clearError;
    }
    result.student_personal_data.processed++;
   }catch(e){result.student_personal_data.failed++;console.error("生徒個人情報匿名化",s.id,e);}
  }
  const state=preview?"preview":(result.answer_images.failed+result.student_personal_data.failed?"partial":"completed");
  const {error:logError}=await admin.from("retention_execution_log").insert([
   {data_category:"answer_image",retention_rule:"試験終了から2年",candidate_count:result.answer_images.candidates,processed_count:result.answer_images.processed,failed_count:result.answer_images.failed,execution_status:state,details:result},
   {data_category:"student_personal_data",retention_rule:"卒業日から0年",candidate_count:result.student_personal_data.candidates,processed_count:result.student_personal_data.processed,failed_count:result.student_personal_data.failed,execution_status:state,details:result}
  ]);
  if(logError)throw logError;
  return reply(result,200);
 }catch(e){console.error("Retention worker failed",e);return reply({error:e instanceof Error?e.message:String(e)},500);}
});
function reply(body:unknown,status:number){return new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});}