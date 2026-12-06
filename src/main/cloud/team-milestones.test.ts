import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";

const workspace="20000000-0000-4000-8000-000000000031";
const id="40000000-0000-4000-8000-000000000031";
const week="2026-12-28";
const row={id,title:"Review report",dueDate:"2027-01-03",completed:false,revision:0};

async function setup(respond:(url:URL,init:RequestInit)=>Promise<Response>){
  const request=vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"user-jwt",refresh_token:"fixture",expires_in:3600,
      user:{id:"10000000-0000-4000-8000-000000000031",email:"fixture@example.edu"},
    });
    expect(init.headers).toMatchObject({Authorization:"Bearer user-jwt"});
    return respond(new URL(url),init);
  });
  const client=new SharedCloudClient(request);
  client.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await client.login({email:"fixture@example.edu",password:"test-password"});
  return {client,request};
}

it("validates the Monday week and preserves the milestone civil day across a year boundary",async()=>{
  const f=await setup(async(url,init)=>{
    expect(url.pathname).toBe("/rest/v1/rpc/ate_workspace_milestone_week");
    expect(JSON.parse(String(init.body))).toEqual({p_workspace:workspace,p_week:week,p_action:"add",
      p_id:id,p_title:"Review report",p_due:"2027-01-03",p_completed:null,p_revision:null});
    return Response.json({workspaceId:workspace,weekStart:week,editable:true,items:[row]});
  });
  await expect(f.client.milestoneWeek(workspace,"2026-12-29",{kind:"list"})).rejects.toThrow("Invalid milestone week");
  await expect(f.client.milestoneWeek(workspace,week,{kind:"add",id,title:row.title,dueDate:"2027-01-04"}))
    .rejects.toThrow("displayed week");
  expect(await f.client.milestoneWeek(workspace,week,{kind:"add",id,title:row.title,dueDate:row.dueDate}))
    .toEqual({kind:"ready",editable:true,items:[row]});
  expect(f.request).toHaveBeenCalledTimes(2);
});

it("rejects mismatched scope and never claims that an unacknowledged edit succeeded",async()=>{
  const wrong=await setup(async()=>Response.json({workspaceId:id,weekStart:week,editable:false,items:[row]}));
  await expect(wrong.client.milestoneWeek(workspace,week,{kind:"list"})).rejects.toThrow("Malformed");
  const stale=await setup(async()=>Response.json({workspaceId:workspace,weekStart:week,editable:true,items:[row]}));
  expect(await stale.client.milestoneWeek(workspace,week,{kind:"set",id,completed:true,revision:0}))
    .toEqual({kind:"unknown"});
  const missing=await setup(async()=>new Response(null,{status:404}));
  expect(await missing.client.milestoneWeek(workspace,week,{kind:"list"})).toEqual({kind:"unavailable"});
});
