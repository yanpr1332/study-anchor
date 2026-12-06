import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";
import type {SharedTask} from "../../shared/cloud-model";

const workspace="20000000-0000-4000-8000-000000000001";
const user="10000000-0000-4000-8000-000000000001";
const taskId="30000000-0000-4000-8000-000000000001";
const task:SharedTask={id:taskId,workspace_id:workspace,created_by:user,title:"Review me",
  due_date:null,assigned_to:null,completed:false,created_at:"2026-12-06T00:00:00Z",updated_at:"2026-12-06T00:00:00Z"};
const summary={workspace_id:workspace,task_id:taskId,reviewer_id:user,state:"submitted",revision:1};

async function setup(send:(url:URL,init:RequestInit)=>Promise<Response>){
  const fetcher=vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/"))return Response.json({
      access_token:"user-jwt",refresh_token:"fixture-refresh",expires_in:3600,
      user:{id:user,email:"fixture@example.edu"},
    });
    expect(init.headers).toMatchObject({Authorization:"Bearer user-jwt"});
    return send(new URL(url),init);
  });
  const client=new SharedCloudClient(fetcher);
  client.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await client.login({email:"fixture@example.edu",password:"fixture-password"});
  return {client,fetcher};
}
it("requires the server review RPC and never silently makes an ordinary task",async()=>{
  const f=await setup(async(url)=>{expect(url.pathname).toBe("/rest/v1/rpc/ate_create_review_task");
    return new Response(null,{status:404});});
  await expect(f.client.createTask(workspace,{title:"Needs review",reviewRequired:true})).rejects.toThrow("未改为普通任务");
  expect(f.fetcher).toHaveBeenCalledTimes(2);
});

it("hydrates only the selected workspace and trusts the latest review state, not stale completed flags",async()=>{
  const f=await setup(async url=>{
    expect(url.searchParams.get("workspace_id")).toBe("eq."+workspace);
    expect(url.searchParams.get("task_id")).toBe("in.("+taskId+")");
    return Response.json([summary]);
  });
  expect(await f.client.withTaskReviews(workspace,[{...task,completed:true}]))
    .toEqual([{...task,review:summary}]);
});

it("reads old projects without review metadata but rejects unrelated rows and authorization failures",async()=>{
  const legacy=await setup(async()=>new Response(null,{status:404}));
  expect(await legacy.client.withTaskReviews(workspace,[task])).toEqual([task]);
  const unrelated=await setup(async()=>Response.json([{...summary,task_id:user}]));
  await expect(unrelated.client.withTaskReviews(workspace,[task])).rejects.toThrow("Malformed");
  const denied=await setup(async()=>new Response(null,{status:403}));
  await expect(denied.client.withTaskReviews(workspace,[task])).rejects.toThrow("authorization failed");
});

it("sends one revision-bound transition and refuses an unverified result",async()=>{
  const f=await setup(async(url,init)=>{
    expect(url.pathname).toBe("/rest/v1/rpc/ate_transition_task_review");
    expect(JSON.parse(init.body as string)).toEqual({p_workspace:workspace,p_task:taskId,
      p_action:"return",p_revision:1,p_note:"Needs revisions"});
    return Response.json(5);
  });
  await expect(f.client.taskReview(workspace,taskId,{kind:"transition",action:"return",revision:1,
    note:" Needs revisions "})).rejects.toThrow("未能核对");
  expect(f.fetcher).toHaveBeenCalledTimes(2);
});
