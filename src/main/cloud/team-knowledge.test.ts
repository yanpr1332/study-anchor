import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";
const workspace="20000000-0000-4000-8000-000000000001",user="10000000-0000-4000-8000-000000000003";
const id="30000000-0000-4000-8000-000000000001";
const text={sourceKind:"node",audience:"member",title:"Review",excerpt:"plain <> text"} as const;
const item={...text,id,authorId:user,createdAt:"2026-12-06T00:00:00Z"};
async function client(respond:(init:RequestInit)=>Response|Promise<Response>){
  const f=new SharedCloudClient(vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"fixture",refresh_token:"fixture",expires_in:3600,user:{id:user,email:"fixture@example.edu"},
    });
    expect(new URL(url).pathname).toBe("/rest/v1/rpc/ate_workspace_knowledge_share");
    expect(init.headers).toMatchObject({Authorization:"Bearer fixture"});
    return respond(init);
  }));
  f.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await f.login({email:"fixture@example.edu",password:"test-password"});
  return f;
}
it("sends only the reviewed snapshot and checks the matching receipt",async()=>{
  const f=await client(init=>{
    expect(JSON.parse(String(init.body))).toEqual({p_workspace:workspace,p_action:"share",p_id:id,
      p_source_kind:"node",p_audience:"member",p_title:text.title,p_excerpt:text.excerpt});
    return Response.json({accountId:user,workspaceId:workspace,changedId:id,items:[item]});
  });
  expect(await f.teamKnowledge(workspace,"share",id,text)).toEqual({kind:"ready",accountId:user,items:[item]});
});
it("rejects another workspace or a different mutation receipt; missing migration is explicit",async()=>{
  const mismatch=await client(()=>Response.json({accountId:user,workspaceId:id,changedId:null,items:[item]}));
  await expect(mismatch.teamKnowledge(workspace,"list")).rejects.toThrow("scope");
  const detail=await client(()=>Response.json({accountId:user,workspaceId:workspace,changedId:id,
    items:[{...item,excerpt:"other text"}]}));
  expect(await detail.teamKnowledge(workspace,"share",id,text)).toEqual({kind:"unknown"});
  const missing=await client(()=>new Response(null,{status:404}));
  expect(await missing.teamKnowledge(workspace,"list")).toEqual({kind:"unavailable"});
});
