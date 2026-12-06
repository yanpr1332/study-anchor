import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";
const ws="20000000-0000-4000-8000-000000000091",user="10000000-0000-4000-8000-000000000093";
const author="10000000-0000-4000-8000-000000000092",id="40000000-0000-4000-8000-000000000091";
const item={id,authorId:author,sourceKind:"document",audience:"member",title:"Copy",excerpt:"Latest",revision:2,
  createdAt:"2026-12-06T12:00:00Z",audienceCanEdit:true,mayEdit:true,mayManageAccess:false};
async function client(respond:(body:Record<string,unknown>)=>Response){
  const f=new SharedCloudClient(vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"fixture",refresh_token:"fixture",expires_in:3600,user:{id:user,email:"fixture@example.edu"},
    });
    expect(new URL(url).pathname).toBe("/rest/v1/rpc/ate_workspace_knowledge_edit");
    return respond(JSON.parse(String(init.body)));
  }));
  f.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await f.login({email:"fixture@example.edu",password:"test-password"});
  return f;
}
it("returns the newer copy on a revision conflict without treating the old draft as saved",async()=>{
  const f=await client(payload=>{
    expect(payload).toEqual({p_workspace:ws,p_action:"edit",p_id:id,p_revision:1,
      p_editable:null,p_title:"Copy",p_excerpt:"Stale"});
    return Response.json({workspaceId:ws,accountId:user,changedId:id,status:"conflict",items:[item]});
  });
  expect(await f.teamKnowledgeEdit(ws,{kind:"edit",id,revision:1,title:"Copy",excerpt:"Stale"}))
    .toEqual({kind:"conflict",accountId:user,items:[item]});
});
it("rejects a forged access grant in the receipt and reports old server support separately",async()=>{
  const f=await client(()=>Response.json({workspaceId:ws,accountId:user,changedId:null,status:"ready",
    items:[{...item,mayManageAccess:true}]}));
  await expect(f.teamKnowledgeEdit(ws,{kind:"list"})).rejects.toThrow("capabilities");
  const old=await client(()=>new Response(null,{status:404}));
  expect(await old.teamKnowledgeEdit(ws,{kind:"list"})).toEqual({kind:"unavailable"});
});
