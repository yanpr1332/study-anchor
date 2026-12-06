import {expect,it,vi} from "vitest";
import {SharedCloudClient} from "./supabase-client";

const projectUrl="https://isolated-test.supabase.co";
const publishableKey="sb_publishable_abcdefghijklmnopqrstuvwxyz12345";
const members=["d2270e99-fca1-496f-9327-76dcf25e092e","d2270e99-fca1-496f-9327-76dcf25e092f"];
const workspace="6fe14e93-83cc-46d6-b425-61f5b94a1d90";
const task="8efad974-12bd-4d26-a49c-c6078c48e157";
const acknowledgment=(member:number)=>[{id:task,workspace_id:workspace,assigned_to:members[member],completed:false}];

function setup(member:number,send:(url:string,init:RequestInit)=>Promise<Response>){
  const fetcher=vi.fn(async(url:string,init:RequestInit)=>{
    if(url.includes("/auth/v1/"))return Response.json({
      access_token:`jwt-${member}`,refresh_token:`refresh-${member}`,expires_in:3600,
      user:{id:members[member],email:"member@example.edu"},
    });
    return send(url,init);
  });
  const client=new SharedCloudClient(fetcher);
  client.configure({projectUrl,publishableKey});
  return {client,fetcher,login:()=>client.login({email:"member@example.edu",password:"fixture-password"})};
}
it("uses one tenant-and-task-scoped conditional PATCH with the active user and no extra fields",async()=>{
  const f=setup(0,async(url,init)=>{
    const full=new URL(url);
    expect(full.origin).toBe(projectUrl);
    expect(full.pathname).toBe("/rest/v1/ate_workspace_tasks");
    expect(Object.fromEntries(full.searchParams)).toEqual({id:"eq."+task,workspace_id:"eq."+workspace,
      assigned_to:"is.null",completed:"eq.false",select:"id,workspace_id,assigned_to,completed"});
    expect(init.method).toBe("PATCH");
    expect(init.headers).toMatchObject({Authorization:"Bearer jwt-0",Prefer:"return=representation"});
    expect(JSON.parse(init.body as string)).toEqual({assigned_to:members[0]});
    return Response.json(acknowledgment(0));
  });
  await expect(f.client.claimTask(workspace,task)).rejects.toThrow("Log in");
  await f.login();
  await expect(f.client.claimTask(workspace,task+";bogus")).rejects.toThrow("identifier");
  expect(await f.client.claimTask(workspace,task)).toEqual({status:"claimed"});
  expect(f.fetcher).toHaveBeenCalledTimes(2);
});

it("enforces server wins on a conditional claim and never overwrites the first member",async()=>{
  let assigned:null|string=null;
  const send=async(url:string,init:RequestInit)=>{
    expect(new URL(url).searchParams.get("assigned_to")).toBe("is.null");
    if(assigned!==null)return Response.json([]);
    assigned=JSON.parse(init.body as string).assigned_to;
    return Response.json([{id:task,workspace_id:workspace,assigned_to:assigned,completed:false}]);
  };
  const one=setup(0,send),two=setup(1,send);
  await Promise.all([one.login(),two.login()]);
  expect((await Promise.all([one.client.claimTask(workspace,task),two.client.claimTask(workspace,task)]))
    .map(r=>r.status).sort()).toEqual(["claimed","unavailable"]);
  expect(assigned).toBe(members[0]);
});

it("does not retry uncertain results or accept unexpected rows as success",async()=>{
  const outcomes=[
    () => {throw Error("network cut after request");},
    () => Response.json(acknowledgment(1)),
    () => Response.json([{...acknowledgment(0)[0],workspace_id:task}]),
    () => Response.json([{...acknowledgment(0)[0],completed:true}]),
    () => Response.json(acknowledgment(0).concat(acknowledgment(0))),
    () => new Response(null,{status:204}),
  ];
  const send=vi.fn(async()=>outcomes.shift()!());
  const f=setup(0,send);await f.login();
  for(let i=0;i<6;i++)expect(await f.client.claimTask(workspace,task)).toEqual({status:"unknown"});
  expect(send).toHaveBeenCalledTimes(6);
});

it("surfaces denial and ignores responses from a session that has signed out",async()=>{
  const denied=setup(0,async()=>new Response(JSON.stringify({secret:"hidden"}),{status:403}));
  await denied.login();
  await expect(denied.client.claimTask(workspace,task)).rejects.toThrow("authorization failed");
  let settled:(response:Response)=>void=()=>{},entered:()=>void=()=>{};
  const sent=new Promise<void>(r=>{entered=r;});
  const late=setup(0,async()=>new Promise<Response>(r=>{settled=r;entered();}));
  await late.login();
  const action=late.client.claimTask(workspace,task);
  await sent;late.client.signOut();settled(Response.json(acknowledgment(0)));
  await expect(action).rejects.toThrow("account or project changed");
});
