import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";

const workspace="20000000-0000-4000-8000-000000000041";
const self="10000000-0000-4000-8000-000000000042";
const id="40000000-0000-4000-8000-000000000041";
const from="2026-12-06T16:00:00.000Z",until="2026-12-13T16:00:00.000Z";
const startsAt="2026-12-07T03:00:00.000Z",endsAt="2026-12-07T04:00:00.000Z";
const result={workspaceId:workspace,accountId:self,from,until,changedId:id,
  items:[{id,userId:self,startsAt,endsAt}]};
async function setup(respond:(url:URL,init:RequestInit)=>Promise<Response>){
  const request=vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/token"))return Response.json({
      access_token:"jwt",refresh_token:"fixture",expires_in:3600,user:{id:self,email:"fixture@example.edu"},
    });
    expect(init.headers).toMatchObject({Authorization:"Bearer jwt"});
    return respond(new URL(url),init);
  });
  const client=new SharedCloudClient(request);
  client.configure({projectUrl:"https://isolated-test.supabase.co",publishableKey:"sb_publishable_abcdefghijklmnopqrstuvwxyz12345"});
  await client.login({email:"fixture@example.edu",password:"fixture-password"});
  return {client,request};
}
it("shares a manually provided interval only, with no account override or private calendar fields",async()=>{
  const f=await setup(async(url,init)=>{
    expect(url.pathname).toBe("/rest/v1/rpc/ate_team_availability_window");
    expect(JSON.parse(String(init.body))).toEqual({p_workspace:workspace,p_from:from,p_until:until,
      p_action:"share",p_id:id,p_start:startsAt,p_end:endsAt});
    return Response.json(result);
  });
  const req={kind:"share",id,startsAt,endsAt};
  await expect(f.client.teamAvailability(workspace,from,until,{...req,userId:self})).rejects.toThrow("Invalid");
  expect(await f.client.teamAvailability(workspace,from,until,req))
    .toEqual({kind:"ready",accountId:self,items:result.items});
  expect(f.request).toHaveBeenCalledTimes(2);
});
it("a withdrawal requires the exact receipt and no remaining visible slot",async()=>{
  const f=await setup(async()=>Response.json(result));
  expect(await f.client.teamAvailability(workspace,from,until,{kind:"withdraw",id}))
    .toEqual({kind:"unknown"});
  const confirmed=await setup(async()=>Response.json({...result,items:[]}));
  expect(await confirmed.client.teamAvailability(workspace,from,until,{kind:"withdraw",id}))
    .toEqual({kind:"ready",accountId:self,items:[]});
});
