import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";
const ws="20000000-0000-4000-8000-000000000111",user="10000000-0000-4000-8000-000000000111";
const file="40000000-0000-4000-8000-000000000111",id="50000000-0000-4000-8000-000000000111";
const input={id,fileId:file,body:"Team file"};
const message={id,workspace_id:ws,author_id:user,body:input.body,created_at:"2026-12-06T12:00:00Z"};
async function fixture(handler:(path:string,init:RequestInit)=>Response|Promise<Response>){
  const f=new SharedCloudClient(vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"fixture",refresh_token:"fixture",expires_in:3600,user:{id:user,email:"fixture@example.edu"},
    });
    expect(init.headers).toMatchObject({Authorization:"Bearer fixture"});
    return handler(new URL(url).pathname,init);
  }));
  f.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await f.login({email:"fixture@example.edu",password:"test-password"});
  return f;
}
it("keeps the original mutation ID after a network failure and needs the exact authenticated receipt",async()=>{
  const replies=[()=>{throw Error("Timeout");},()=>Response.json({accountId:user,fileId:file,message})];
  const f=await fixture((path,init)=>{
    expect(path).toBe("/rest/v1/rpc/ate_send_workspace_file_message");
    expect(JSON.parse(String(init.body))).toEqual({p_workspace:ws,p_message:id,p_body:"Team file",p_file:file});
    return replies.shift()!();
  });
  expect(await f.sendChatFile(ws,input)).toEqual({kind:"unknown"});
  expect(await f.sendChatFile(ws,input)).toEqual({kind:"sent",message});
  const wrong=await fixture(()=>Response.json({accountId:user,fileId:id,message}));
  expect(await wrong.sendChatFile(ws,input)).toEqual({kind:"unknown"});
});
it("reads only attachments for explicitly requested messages and handles missing migration",async()=>{
  const f=await fixture((path,init)=>{
    expect(path).toBe("/rest/v1/rpc/ate_workspace_message_files");
    expect(JSON.parse(String(init.body))).toEqual({p_workspace:ws,p_messages:[id],p_download:null});
    return Response.json({workspaceId:ws,accountId:user,items:[
      {messageId:file,fileId:file,filename:"Review.pdf",sha256:"0".repeat(64),bytes:5},
    ]});
  });
  await expect(f.chatFiles(ws,[id])).rejects.toThrow("Invalid chat attachment");
  const legacy=await fixture(()=>new Response(null,{status:404}));
  expect(await legacy.sendChatFile(ws,input)).toEqual({kind:"unavailable"});
  expect(await legacy.chatFiles(ws,[id])).toEqual({kind:"unavailable"});
});
