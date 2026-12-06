import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";

const workspace="20000000-0000-4000-8000-000000000051",task="30000000-0000-4000-8000-000000000051";
const member="10000000-0000-4000-8000-000000000053",lead="10000000-0000-4000-8000-000000000052";
async function setup(respond:(url:URL,init:RequestInit)=>Promise<Response>){
  const request=vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"jwt",refresh_token:"fixture",expires_in:3600,user:{id:member,email:"fixture@example.edu"},
    });
    expect(init.headers).toMatchObject({Authorization:"Bearer jwt"});
    return respond(new URL(url),init);
  });
  const client=new SharedCloudClient(request);
  client.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await client.login({email:"fixture@example.edu",password:"test-password"});
  return {client,request};
}
it("gets a true shared-task reference for a participant without pretending they are lead",async()=>{
  const f=await setup(async url=>{
    if(url.pathname.endsWith("ate_my_workspace_tasks_v2"))return Response.json([{
      id:task,workspace_id:workspace,title:"Shared",due_date:null,completed:false,assigned_to:lead,
      role:"participant",ate_workspaces:{id:workspace,name:"Fixture team"},
    }]);
    expect(url.pathname.endsWith("ate_workspace_task_reviews")).toBe(true);
    return Response.json([]);
  });
  expect((await f.client.mySharedTasks()).items).toEqual([{
    id:task,workspaceId:workspace,workspaceName:"Fixture team",title:"Shared",dueDate:null,
    completed:false,reviewState:null,role:"participant",
  }]);
});
it("uses a scoped roster compare-and-replace and does not accept a mismatched receipt",async()=>{
  const f=await setup(async(url,init)=>{
    expect(url.pathname).toBe("/rest/v1/rpc/ate_replace_task_participants");
    expect(JSON.parse(String(init.body))).toEqual({p_workspace:workspace,p_task:task,p_expected:[],p_participants:[member]});
    return Response.json({workspaceId:workspace,taskId:task,participantIds:[]});
  });
  await expect(f.client.replaceTaskParticipants(workspace,task,[],[member,member])).rejects.toThrow("Duplicate");
  expect(await f.client.replaceTaskParticipants(workspace,task,[],[member])).toEqual({kind:"unknown"});
  expect(f.request).toHaveBeenCalledTimes(2);
});
