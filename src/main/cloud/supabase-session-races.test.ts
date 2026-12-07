import { afterEach, describe, expect, it, vi } from "vitest";
import { SharedCloudClient } from "./supabase-client";

const URL="https://alpha-rehearsal.supabase.co";
const OTHER_URL="https://alpha-rotated.supabase.co";
const KEY="sb_publishable_abcdefghijklmnopqrstuvwxyz12345";
const A="aae9ac05-b37d-4898-aee4-5848fa28e01b";
const B="9db8a5cb-1d6c-4e93-807e-e18be4b482a1";
const W="3babcb78-c10d-4f4e-ab3e-f47f6ad72447";

function deferred<T>(){
  let resolve!:(result:T)=>void;
  let reject!:(reason:unknown)=>void;
  const promise=new Promise<T>((r,j)=>{resolve=r;reject=j;});
  return {promise,resolve,reject};
}
async function flush(){
  for(let i=0;i<8;i++)await Promise.resolve();
}
function auth(id:string,tag:string,seconds=3600){
  return new Response(JSON.stringify({
    access_token:"jwt-"+tag,refresh_token:"refresh-"+tag,expires_in:seconds,
    user:{id,email:tag+"@example.edu"},
  }));
}
function workspace(){
  return new Response(JSON.stringify([{id:W,name:"Synthetic group",created_at:"2026-11-25"}]));
}
function configured(fetcher:ConstructorParameters<typeof SharedCloudClient>[0]){
  const cloud=new SharedCloudClient(fetcher);
  cloud.configure({projectUrl:URL,publishableKey:KEY});
  return cloud;
}
afterEach(()=>vi.useRealTimers());

describe("cloud session generation isolation under concurrent network responses",()=>{
  it("a login response cannot reauthenticate after explicit logout",async()=>{
    const blocked=deferred<Response>();
    const cloud=configured(async()=>blocked.promise);
    const pending=cloud.login({email:"a@example.edu",password:"valid-password"});
    await flush();
    cloud.signOut();
    blocked.resolve(auth(A,"a"));
    await expect(pending).rejects.toThrow(/changed|cancelled/);
    expect(cloud.status()).toMatchObject({authenticated:false,userId:null});
  });

  it("a slow previous login cannot overwrite a later successful login",async()=>{
    const first=deferred<Response>();
    const cloud=configured(async(url,init)=>{
      const body=JSON.parse(String(init.body)) as {email:string};
      if(!url.includes("/auth/v1/token"))throw Error("unexpected endpoint");
      return body.email.startsWith("a@") ? first.promise : auth(B,"b");
    });
    const pendingA=cloud.login({email:"a@example.edu",password:"valid-password"});
    await flush();
    await cloud.login({email:"b@example.edu",password:"valid-password"});
    first.resolve(auth(A,"a"));
    await expect(pendingA).rejects.toThrow(/changed|cancelled/);
    expect(cloud.status()).toMatchObject({authenticated:true,userId:B,email:"b@example.edu"});
  });

  it("configuration switch cancels a pending signup or login; old credentials stay unavailable",async()=>{
    const pendingResponse=deferred<Response>();
    const cloud=configured(async()=>pendingResponse.promise);
    const pending=cloud.login({email:"a@example.edu",password:"valid-password"});
    await flush();
    cloud.configure({projectUrl:OTHER_URL,publishableKey:KEY});
    pendingResponse.resolve(auth(A,"a"));
    await expect(pending).rejects.toThrow(/changed|cancelled/);
    expect(cloud.status()).toMatchObject({configured:true,authenticated:false,userId:null});
    await expect(cloud.listWorkspaces()).rejects.toThrow("Log in");
  });

  it("refresh from account A cannot sign out account B or resurrect account A",async()=>{
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-25T01:00:00Z"));
    const stalled=deferred<Response>();
    const calls:string[]=[];
    const cloud=configured(async(url,init)=>{
      if(url.includes("grant_type=password")){
        const body=JSON.parse(String(init.body)) as {email:string};
        return body.email.startsWith("a@")?auth(A,"a",120):auth(B,"b");
      }
      if(url.includes("grant_type=refresh_token")){
        calls.push("old-refresh");
        return stalled.promise;
      }
      calls.push((init.headers as Record<string,string>).Authorization);
      return workspace();
    });
    await cloud.login({email:"a@example.edu",password:"valid-password"});
    vi.setSystemTime(new Date("2026-11-25T01:01:05Z"));
    const pending=cloud.listWorkspaces();
    await flush();
    expect(calls).toEqual(["old-refresh"]);
    cloud.signOut();
    await cloud.login({email:"b@example.edu",password:"valid-password"});
    stalled.resolve(auth(A,"a-new"));
    await expect(pending).rejects.toThrow(/changed|expired/);
    expect(cloud.status()).toMatchObject({authenticated:true,userId:B});
    expect((await cloud.listWorkspaces())[0].name).toBe("Synthetic group");
    expect(calls).toContain("Bearer jwt-b");
    expect(calls).not.toContain("Bearer jwt-a-new");
  });

  it("discard an already-sent stale REST response when the user switches accounts",async()=>{
    const pendingResponse=deferred<Response>();
    let firstRead=true;
    const tokens:string[]=[];
    const cloud=configured(async(url,init)=>{
      if(url.includes("/auth/v1/token")){
        const body=JSON.parse(String(init.body)) as {email:string};
        return body.email.startsWith("a@")?auth(A,"a"):auth(B,"b");
      }
      tokens.push((init.headers as Record<string,string>).Authorization);
      if(firstRead){firstRead=false;return pendingResponse.promise;}
      return workspace();
    });
    await cloud.login({email:"a@example.edu",password:"valid-password"});
    const oldRead=cloud.listWorkspaces();
    await flush();
    cloud.signOut();
    await cloud.login({email:"b@example.edu",password:"valid-password"});
    pendingResponse.resolve(workspace());
    await expect(oldRead).rejects.toThrow("changed");
    await cloud.listWorkspaces();
    expect(tokens).toEqual(["Bearer jwt-a","Bearer jwt-b"]);
    expect(cloud.status().userId).toBe(B);
  });

  it("a refresh token cannot silently switch the signed-in user identity",async()=>{
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-25T01:00:00Z"));
    const cloud=configured(async(url)=>{
      if(url.includes("grant_type=password"))return auth(A,"a",120);
      if(url.includes("grant_type=refresh_token"))return auth(B,"wrong-user");
      throw Error("No user-scoped request should occur after identity mismatch");
    });
    await cloud.login({email:"a@example.edu",password:"valid-password"});
    vi.setSystemTime(new Date("2026-11-25T01:01:05Z"));
    await expect(cloud.listWorkspaces()).rejects.toThrow("Cloud session expired");
    expect(cloud.status()).toMatchObject({authenticated:false,userId:null});
  });

  it("stale realtime credentials cannot escape after project change during refresh",async()=>{
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-25T01:00:00Z"));
    const oldRefresh=deferred<Response>();
    const cloud=configured(async(url)=>{
      if(url.includes("grant_type=password"))return auth(A,"a",120);
      if(url.includes("grant_type=refresh_token"))return oldRefresh.promise;
      throw Error("unexpected call");
    });
    await cloud.login({email:"a@example.edu",password:"valid-password"});
    vi.setSystemTime(new Date("2026-11-25T01:01:05Z"));
    const pending=cloud.realtimeCredentials();
    await flush();
    cloud.configure({projectUrl:OTHER_URL,publishableKey:KEY});
    oldRefresh.resolve(auth(A,"a-renewed"));
    await expect(pending).rejects.toThrow(/changed|expired/);
    expect(cloud.status()).toMatchObject({authenticated:false,userId:null});
  });

  it("two simultaneous protected reads share one valid refresh, not two independent refreshes",async()=>{
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-25T01:00:00Z"));
    const wait=deferred<Response>();
    let refreshed=0;
    const protectedTokens:string[]=[];
    const cloud=configured(async(url,init)=>{
      if(url.includes("grant_type=password"))return auth(A,"a",120);
      if(url.includes("grant_type=refresh_token")){refreshed++;return wait.promise;}
      protectedTokens.push((init.headers as Record<string,string>).Authorization);
      return workspace();
    });
    await cloud.login({email:"a@example.edu",password:"valid-password"});
    vi.setSystemTime(new Date("2026-11-25T01:01:05Z"));
    const first=cloud.listWorkspaces(),second=cloud.listMembers(W);
    await flush();
    expect(refreshed).toBe(1);
    wait.resolve(auth(A,"a-renewed"));
    const [workspaces,members]=await Promise.all([first,second]);
    expect(workspaces).toHaveLength(1);
    expect(members).toEqual([{id:W,name:"Synthetic group",created_at:"2026-11-25"}]);
    expect(protectedTokens).toEqual(["Bearer jwt-a-renewed","Bearer jwt-a-renewed"]);
  });
});

describe("AI assigned-task projection",()=>{
  const task="bcacd1ba-db99-4c87-9f6d-daea45b3f014";
  it("reads only the scoped columns with the signed-in user's token and rejects rows from another team or account",async()=>{
    let wrong:"assignee"|"workspace"|null=null;
    const record={id:task,workspace_id:W,assigned_to:A,title:"Synthetic task",due_date:"2026-12-09",completed:false,
      private_note:"never forwarded"};
    const calls:Array<{method:string|undefined;authorization:string|null;url:URL}>=[];
    const cloud=configured(async(url,init)=>{
      if(url.includes("/auth/v1/token"))return auth(A,"a");
      calls.push({method:init.method,authorization:new Headers(init.headers).get("Authorization"),url:new globalThis.URL(url)});
      return Response.json([{...record,...(wrong==="workspace"?{workspace_id:B}:wrong==="assignee"?{assigned_to:B}:{})}]);
    });
    await cloud.login({email:"a@example.edu",password:"valid-password"});
    const scope=await cloud.aiAssignedTaskScope(W);
    expect(scope.rows).toEqual([{id:task,title:record.title,dueDate:record.due_date,completed:false}]);
    expect(await scope.read([task])).toEqual(scope.rows);
    expect(calls).toHaveLength(2);
    for(const [index,call] of calls.entries()){
      expect(call.method).toBe("GET");
      expect(call.authorization).toBe("Bearer jwt-a");
      expect(call.url.pathname).toBe("/rest/v1/ate_workspace_tasks");
      expect(call.url.searchParams.get("workspace_id")).toBe("eq."+W);
      expect(call.url.searchParams.get("assigned_to")).toBe("eq."+A);
      expect(call.url.searchParams.get("select")).toBe("id,workspace_id,assigned_to,title,due_date,completed");
      expect(call.url.searchParams.get("id")).toBe(index?"in.("+task+")":null);
    }
    for(const mismatch of ["workspace","assignee"] as const){
      wrong=mismatch;
      await expect(scope.read([task])).rejects.toThrow("范围");
    }
    cloud.signOut();
    expect(scope.isCurrent()).toBe(false);
    await expect(scope.read([task])).rejects.toThrow("会话");
  });
});
