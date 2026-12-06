import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";

const self="10000000-0000-4000-8000-000000000001";
const peer="10000000-0000-4000-8000-000000000002";
const group="20000000-0000-4000-8000-000000000001";
const otherGroup="20000000-0000-4000-8000-000000000002";
const taskId=(n:number)=>"30000000-0000-4000-8000-"+String(n).padStart(12,"0");
const row=(n:number,workspace=group)=>({id:taskId(n),workspace_id:workspace,title:"Shared item "+n,
  assigned_to:self,completed:true,due_date:"2026-12-10",ate_workspaces:{id:workspace,name:"Synthetic team"},
  forbidden:"not projected"});

function clientSetup(respond:(url:URL,init:RequestInit)=>Promise<Response>){
  const request=vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"mine-jwt",refresh_token:"fixture",expires_in:3600,user:{id:self,email:"fixture@example.edu"},
    });
    if(url.endsWith("/ate_my_workspace_tasks_v2"))return new Response(null,{status:404});
    return respond(new URL(url),init);
  });
  const client=new SharedCloudClient(request);
  client.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  return {client,request,login:()=>client.login({email:"fixture@example.edu",password:"fixture-pass"})};
}

it("queries only the authenticated assignee before the limit and returns minimal projected references",async()=>{
  const f=clientSetup(async(url,init)=>{
    expect(init.headers).toMatchObject({Authorization:"Bearer mine-jwt"});
    expect(init.method).toBe("GET");
    if(url.pathname.endsWith("/ate_workspace_tasks")){
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        assigned_to:"eq."+self,limit:"21",order:"completed.asc,due_date.asc.nullslast,id.asc",
        select:"id,workspace_id,title,due_date,assigned_to,completed,ate_workspaces!inner(id,name)",
      });
      return Response.json(Array.from({length:21},(_,i)=>row(i+1,i===1?otherGroup:group)));
    }
    expect(url.pathname).toBe("/rest/v1/ate_workspace_task_reviews");
    expect(url.searchParams.get("task_id")).toContain(taskId(20));
    expect(url.searchParams.get("task_id")).not.toContain(taskId(21));
    return Response.json([{task_id:taskId(2),workspace_id:otherGroup,reviewer_id:peer,state:"submitted",revision:1}]);
  });
  await expect(f.client.mySharedTasks()).rejects.toThrow("Log in");
  await f.login();
  const result=await f.client.mySharedTasks();
  expect(result).toMatchObject({accountId:self,hasMore:true});
  expect(result.items).toHaveLength(20);
  expect(result.items[1]).toEqual({
    id:taskId(2),workspaceId:otherGroup,workspaceName:"Synthetic team",title:"Shared item 2",
    dueDate:"2026-12-10",completed:false,reviewState:"submitted",
  });
  expect(f.request).toHaveBeenCalledTimes(4);
});

it("rejects other members, inconsistent workspace joins and mismatched review rows",async()=>{
  const values=[
    [{...row(1),assigned_to:peer}],
    [{...row(1),ate_workspaces:{id:otherGroup,name:"Unrelated"}}],
  ];
  for(const rows of values){
    const f=clientSetup(async()=>Response.json(rows));await f.login();
    await expect(f.client.mySharedTasks()).rejects.toThrow("Malformed personal shared task");
  }
  const f=clientSetup(async url=>url.pathname.endsWith("/ate_workspace_tasks")?Response.json([row(1)]):
    Response.json([{task_id:taskId(1),workspace_id:otherGroup,reviewer_id:peer,state:"approved",revision:2}]));
  await f.login();
  await expect(f.client.mySharedTasks()).rejects.toThrow("Malformed task review status");
});

it("does not use a delayed result after sign-out or make a review request on the new session",async()=>{
  let supply:(v:Response)=>void=()=>{},started:()=>void=()=>{};
  const entered=new Promise<void>(r=>{started=r;});
  const f=clientSetup(async (url)=>{
    expect(url.pathname.endsWith("/ate_workspace_tasks")).toBe(true);
    return new Promise<Response>(r=>{supply=r;started();});
  });
  await f.login();
  const pending=expect(f.client.mySharedTasks()).rejects.toThrow("changed during request");
  await entered;
  f.client.signOut();
  supply(Response.json([row(1)]));
  await pending;
  expect(f.request).toHaveBeenCalledTimes(3);
});
