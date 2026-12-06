import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";

const workspace="20000000-0000-4000-8000-000000000011";
const task="30000000-0000-4000-8000-000000000011";
const author="10000000-0000-4000-8000-000000000012";
const id=(n:number)=>"40000000-0000-4000-8000-"+String(n).padStart(12,"0");
const created_at="2026-12-06T08:01:00.123456+00:00";
const item=(n:number)=>({id:id(n),task_id:task,workspace_id:workspace,author_id:author,body:"Feedback",created_at});

async function setup(respond:(url:URL,init:RequestInit)=>Promise<Response>){
  const request=vi.fn(async (url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"user-jwt",refresh_token:"test",expires_in:3600,user:{id:author,email:"fixture@example.edu"},
    });
    expect(init.headers).toMatchObject({Authorization:"Bearer user-jwt"});
    return respond(new URL(url),init);
  });
  const cloud=new SharedCloudClient(request);
  cloud.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await cloud.login({email:"fixture@example.edu",password:"test-password"});
  return {cloud,request};
}

it("paginates within one task and preserves a cursor timestamp including microseconds",async()=>{
  const f=await setup(async url=>{
    expect(url.pathname).toBe("/rest/v1/ate_workspace_task_comments");
    expect(url.searchParams.get("workspace_id")).toBe("eq."+workspace);
    expect(url.searchParams.get("task_id")).toBe("eq."+task);
    expect(url.searchParams.get("order")).toBe("created_at.desc,id.desc");
    const cursor=url.searchParams.get("or");
    if(!cursor)return Response.json(Array.from({length:21},(_,i)=>item(21-i)));
    expect(cursor).toBe(`(created_at.lt.${created_at},and(created_at.eq.${created_at},id.lt.${id(2)}))`);
    return Response.json([item(1)]);
  });
  const first=await f.cloud.taskComments(workspace,task,{kind:"list"});
  expect(first.kind).toBe("list");
  if(first.kind!=="list")throw Error("Expected list");
  expect(first.comments).toHaveLength(20);
  expect(first.next).toEqual({id:id(2),createdAt:created_at});
  expect(await f.cloud.taskComments(workspace,task,{kind:"list",before:first.next}))
    .toEqual({kind:"list",comments:[item(1)],next:null});
});

it("posts one scoped operation without accepting an actor override or auto-retrying",async()=>{
  const f=await setup(async (url,init)=>{
    expect(url.pathname).toBe("/rest/v1/rpc/ate_add_task_comment");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({p_workspace:workspace,p_task:task,p_comment:id(1),p_body:"Feedback"});
    throw Error("interrupted");
  });
  await expect(f.cloud.taskComments(workspace,task,{kind:"post",id:id(1),body:"Feedback",author_id:author}))
    .rejects.toThrow("Invalid");
  expect(await f.cloud.taskComments(workspace,task,{kind:"post",id:id(1),body:" Feedback "}))
    .toEqual({kind:"unknown"});
  expect(f.request).toHaveBeenCalledTimes(2);
});

it("rejects results from other tasks and marks an uninstalled migration as unavailable",async()=>{
  const f=await setup(async()=>Response.json([{...item(1),task_id:workspace}]));
  await expect(f.cloud.taskComments(workspace,task,{kind:"list"})).rejects.toThrow("Malformed task comment");
  const legacy=await setup(async()=>new Response(null,{status:404}));
  expect(await legacy.cloud.taskComments(workspace,task,{kind:"list"})).toEqual({kind:"unavailable"});
  expect(await legacy.cloud.taskComments(workspace,task,{kind:"post",id:id(1),body:"Feedback"}))
    .toEqual({kind:"unavailable"});
});
