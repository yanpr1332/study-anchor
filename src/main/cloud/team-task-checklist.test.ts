import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";

const workspace="20000000-0000-4000-8000-000000000021";
const task="30000000-0000-4000-8000-000000000021";
const item="40000000-0000-4000-8000-000000000021";
const actor="10000000-0000-4000-8000-000000000022";

async function setup(respond:(url:URL,init:RequestInit)=>Promise<Response>){
  const request=vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"signed-in-jwt",refresh_token:"fixture",expires_in:3600,user:{id:actor,email:"fixture@example.edu"},
    });
    expect(init.headers).toMatchObject({Authorization:"Bearer signed-in-jwt"});
    return respond(new URL(url),init);
  });
  const client=new SharedCloudClient(request);
  client.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await client.login({email:"fixture@example.edu",password:"fixture-password"});
  return {client,request};
}

it("uses a version-bound mutation scoped to a single workspace and task",async()=>{
  const value={id:item,title:"Prepare notes",done:true,revision:4};
  const f=await setup(async(url,init)=>{
    expect(url.pathname).toBe("/rest/v1/rpc/ate_task_checklist");
    expect(JSON.parse(String(init.body))).toEqual({p_workspace:workspace,p_task:task,p_action:"set",
      p_item:item,p_title:null,p_done:true,p_revision:3});
    return Response.json({workspaceId:workspace,taskId:task,editable:true,items:[value]});
  });
  await expect(f.client.taskChecklist(workspace,task,{kind:"set",id:item,done:true,revision:3,actor})).rejects.toThrow("Invalid");
  expect(await f.client.taskChecklist(workspace,task,{kind:"set",id:item,done:true,revision:3}))
    .toEqual({kind:"ready",editable:true,items:[value]});
  expect(f.request).toHaveBeenCalledTimes(2);
});

it("never turns mismatched data, stale writes or absent migration into confirmation",async()=>{
  const wrong=await setup(async()=>Response.json({workspaceId:task,taskId:task,editable:true,items:[]}));
  await expect(wrong.client.taskChecklist(workspace,task,{kind:"list"})).rejects.toThrow("Malformed");
  const stale=await setup(async()=>new Response(null,{status:409}));
  expect(await stale.client.taskChecklist(workspace,task,{kind:"remove",id:item,revision:0})).toEqual({kind:"unknown"});
  expect(stale.request).toHaveBeenCalledTimes(2);
  const missing=await setup(async()=>new Response(null,{status:404}));
  expect(await missing.client.taskChecklist(workspace,task,{kind:"list"})).toEqual({kind:"unavailable"});
});
