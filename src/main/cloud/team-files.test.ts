import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";
import {teamFileDigest} from "../team-file-io";
import {teamFileFolder,teamFileName} from "../../shared/team-files";
const workspace="20000000-0000-4000-8000-000000000071",user="10000000-0000-4000-8000-000000000072";
const id="40000000-0000-4000-8000-000000000071",data=Uint8Array.from([0,1,2,255,128]);
const sha256=teamFileDigest(data);
const choice={id,filename:"学习资料.pdf",folder:"复习",audience:"owner",bytes:data.length} as const;
async function client(respond:(body:Record<string,unknown>)=>Response|Promise<Response>){
  const f=new SharedCloudClient(vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"fixture",refresh_token:"fixture",expires_in:3600,user:{id:user,email:"fixture@example.edu"},
    });
    expect(new URL(url).pathname).toBe("/rest/v1/rpc/ate_workspace_file");
    expect(init.headers).toMatchObject({Authorization:"Bearer fixture"});
    return respond(JSON.parse(String(init.body)));
  }));
  f.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await f.login({email:"fixture@example.edu",password:"test-password"});
  return f;
}
it("uploads the exact scoped native payload and checks the confirmed metadata",async()=>{
  const f=await client(body=>{
    expect(body).toEqual({p_workspace:workspace,p_action:"upload",p_id:id,p_audience:"owner",
      p_folder:"复习",p_filename:choice.filename,p_contents:"AAEC/4A=",p_digest:sha256});
    return Response.json({accountId:user,workspaceId:workspace,changedId:id,
      items:[{...choice,uploaderId:user,sha256,createdAt:"2026-12-06T09:00:00Z",mayWithdraw:true}]});
  });
  expect(await f.teamFiles(workspace,"upload",id,{choice,content:data})).toMatchObject({kind:"ready"});
});
it("requires the requested file, viewer and workspace and verifies canonical bytes against listing SHA-256",async()=>{
  const respond=(newData:string,hash=sha256,accountId=user)=>Response.json({id,accountId,workspaceId:workspace,
    filename:choice.filename,bytes:data.length,sha256:hash,base64:newData});
  const f=await client(body=>{
    expect(body).toMatchObject({p_workspace:workspace,p_id:id,p_action:"download",p_contents:null});
    return respond("AAEC/4A=");
  });
  expect(await f.downloadTeamFile(workspace,id,choice.filename,sha256)).toEqual(Buffer.from(data));
  const mismatch=await client(()=>respond("AAEC/4E="));
  await expect(mismatch.downloadTeamFile(workspace,id,choice.filename,sha256)).rejects.toThrow("完整性");
  const other=await client(()=>respond("AAEC/4A=",sha256,workspace));
  await expect(other.downloadTeamFile(workspace,id,choice.filename,sha256)).rejects.toThrow("变化");
});
it("validates a user-facing folder as a label, and does not accept paths or unsafe filenames",()=>{
  expect(teamFileFolder("读书会")).toBe("读书会");
  for(const bad of ["..","some/sub","a\\b"," leading","a\x00"])expect(()=>teamFileFolder(bad)).toThrow();
  for(const unsafe of ["../a.pdf","NUL.pdf","notes.exe","a.pdf:hidden"])expect(()=>teamFileName(unsafe)).toThrow();
});
