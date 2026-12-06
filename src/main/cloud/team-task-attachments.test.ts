import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";
import {teamFileDigest} from "../team-file-io";

const workspace="20000000-0000-4000-8000-000000000081",user="10000000-0000-4000-8000-000000000083";
const task="30000000-0000-4000-8000-000000000081",fileId="40000000-0000-4000-8000-000000000081";
const id="50000000-0000-4000-8000-000000000081",data=Buffer.from([0,1,2,255,128]),digest=teamFileDigest(data);
const item={id,fileId,filename:"Review.pdf",bytes:data.length,sha256:digest};
async function client(respond:(body:Record<string,unknown>)=>Response){
  const f=new SharedCloudClient(vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"fixture",refresh_token:"fixture",expires_in:3600,user:{id:user,email:"fixture@example.edu"},
    });
    expect(new URL(url).pathname).toBe("/rest/v1/rpc/ate_task_attachments");
    return respond(JSON.parse(String(init.body)));
  }));
  f.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await f.login({email:"fixture@example.edu",password:"test-password"});
  return f;
}
it("associates only a file ID, verifying the task scope and resulting association",async()=>{
  const f=await client(body=>{
    expect(body).toEqual({p_workspace:workspace,p_task:task,p_action:"attach",p_id:id,p_file:fileId});
    return Response.json({workspaceId:workspace,taskId:task,accountId:user,changedId:id,
      editable:true,items:[item],options:[]});
  });
  expect(await f.taskAttachments(workspace,task,{kind:"attach",id,fileId})).toEqual({
    kind:"ready",editable:true,items:[item],options:[],
  });
  await expect(f.taskAttachments(workspace,task,{kind:"attach",id,fileId,filename:"x"})).rejects.toThrow("Invalid");
});
it("does not treat another task or link response as permission to save",async()=>{
  const response={workspaceId:workspace,taskId:task,accountId:user,linkId:id,id:fileId,
    filename:item.filename,bytes:item.bytes,sha256:digest,base64:"AAEC/4A="};
  const f=await client(body=>{
    expect(body).toEqual({p_workspace:workspace,p_task:task,p_action:"download",p_id:id,p_file:null});
    return Response.json(response);
  });
  expect(await f.downloadTaskAttachment(workspace,task,id,fileId,item.filename,digest)).toEqual(data);
  const switched=await client(()=>Response.json({...response,taskId:fileId}));
  await expect(switched.downloadTaskAttachment(workspace,task,id,fileId,item.filename,digest)).rejects.toThrow("变化");
  const corrupt=await client(()=>Response.json({...response,base64:"AAEC/4E="}));
  await expect(corrupt.downloadTaskAttachment(workspace,task,id,fileId,item.filename,digest)).rejects.toThrow("完整性");
});
