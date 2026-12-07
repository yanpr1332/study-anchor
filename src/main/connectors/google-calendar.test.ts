import {createHash,randomBytes} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach,describe,expect,it,vi} from "vitest";
import {GOOGLE_CALENDAR_SCOPE,googleDesktopClient,googleLoopbackCode} from "./google-calendar-oauth";
import {GoogleCalendarService,GoogleCalendarVault,fetchGooglePrimaryCalendar} from "./google-calendar";

const client={id:"1234-test123.apps.googleusercontent.com",secret:"test-secret"};
const now=new Date("2026-12-01T12:00:00Z");
const future={id:"meeting-a",summary:"Synthetic title",start:{dateTime:"2026-12-02T21:00:00+08:00"},end:{dateTime:"2026-12-02T22:30:00+08:00"}};
const holiday={id:"holiday-b",summary:"Fixture day",start:{date:"2026-12-02"},end:{date:"2026-12-04"}};
const token={access_token:"fake-access-token",refresh_token:"fake-refresh-token",token_type:"Bearer",scope:GOOGLE_CALENDAR_SCOPE};
const directories:string[]=[];
afterEach(async()=>{for(const dir of directories.splice(0))await rm(dir,{recursive:true,force:true});});

async function vaultFixture(){
  const dir=await mkdtemp(join(tmpdir(),"sa-google-"));directories.push(dir);
  const file=join(dir,"calendar.enc"),key=randomBytes(15);
  // Test-only reversible stand-in; production uses Electron OS safeStorage.
  const mask=(bytes:Buffer)=>Buffer.from(bytes.map((b,i)=>b^key[i%key.length]));
  const vault=new GoogleCalendarVault(file,{isAsyncEncryptionAvailable:async()=>true,
    encryptStringAsync:async value=>mask(Buffer.from(value)),
    decryptStringAsync:async value=>({result:mask(value).toString(),shouldReEncrypt:false})});
  return {file,vault};
}

describe("Google desktop calendar read-only connector",()=>{
  it("opens only Google's browser consent, validates loopback state and uses S256 PKCE",async()=>{
    let challenge="";
    const open=vi.fn(async(value:string)=>{
      const u=new URL(value);
      expect(u.origin+u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
      expect(u.searchParams.get("scope")).toBe(GOOGLE_CALENDAR_SCOPE);
      expect(u.searchParams.get("code_challenge_method")).toBe("S256");
      expect(u.searchParams.has("client_secret")).toBe(false);
      challenge=u.searchParams.get("code_challenge")!;
      const redirect=new URL(u.searchParams.get("redirect_uri")!);
      expect(redirect.hostname).toBe("127.0.0.1");
      redirect.searchParams.set("code","mock-code");
      redirect.searchParams.set("state","different-state");
      expect((await fetch(redirect)).status).toBe(400);
      redirect.searchParams.set("state",u.searchParams.get("state")!);
      expect((await fetch(redirect)).status).toBe(200);
    });
    const result=await googleLoopbackCode(client,open,new AbortController().signal);
    expect(result.code).toBe("mock-code");
    expect(createHash("sha256").update(result.verifier).digest("base64url")).toBe(challenge);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("can cancel a real loopback listener and rejects non-Google configuration",async()=>{
    expect(googleDesktopClient({STUDY_ANCHOR_GOOGLE_CLIENT_ID:"evil.example"})).toBeNull();
    expect(googleDesktopClient({STUDY_ANCHOR_GOOGLE_CLIENT_ID:client.id,STUDY_ANCHOR_GOOGLE_CLIENT_SECRET:client.secret})).toEqual(client);
    const controller=new AbortController();
    await expect(googleLoopbackCode(client,async()=>controller.abort(),controller.signal)).rejects.toThrow("已取消");
  });

  it("uses read-only scoped credentials and atomically caches the primary calendar; failures do not erase it",async()=>{
    const {file,vault}=await vaultFixture();
    let mode:"initial"|"failed"|"revoked"|"resync"="initial";
    const transport:typeof fetch=vi.fn(async(input,init)=>{
      expect(init?.redirect).toBe("error");
      const url=new URL(String(input));
      if(url.hostname==="oauth2.googleapis.com"){
        const options=init!.body as URLSearchParams;
        expect(options.get("client_id")).toBe(client.id);
        expect(options.get("client_secret")).toBe(client.secret);
        expect(new Headers(init?.headers).has("Authorization")).toBe(false);
        if(options.get("grant_type")==="authorization_code"){
          expect(options.get("code_verifier")).toBe("mock-verifier");
          return Response.json(token);
        }
        expect(options.get("refresh_token")).toBe("fake-refresh-token");
        return mode==="revoked"?Response.json({error:"invalid_grant"},{status:400}):
          Response.json({access_token:"fresh-access",token_type:"Bearer"});
      }
      expect(url.origin+url.pathname).toBe("https://www.googleapis.com/calendar/v3/calendars/primary/events");
      expect(init?.method).toBe("GET");
      expect(url.searchParams.get("fields")).not.toMatch(/description|attendees|attachments|location/);
      expect(url.searchParams.get("singleEvents")).toBe("true");
      expect(url.searchParams.get("timeMin")).toBe("2026-11-01T12:00:00.000Z");
      expect(url.searchParams.get("timeMax")).toBe("2027-03-01T12:00:00.000Z");
      expect(new Headers(init?.headers).get("Authorization")).toBe(mode==="initial"?"Bearer fake-access-token":"Bearer fresh-access");
      if(!url.searchParams.has("pageToken"))return Response.json({items:[future,{id:"gone",status:"cancelled"}],nextPageToken:"second"});
      if(mode==="failed")return Response.json({error:"never echo this"},{status:429});
      return Response.json({items:mode==="initial"?[holiday]:[]});
    });
    const authorize=vi.fn(async()=>({code:"mock-code",verifier:"mock-verifier",redirectUri:"http://127.0.0.1:11223/oauth2/callback"}));
    const open=vi.fn(async()=>undefined);
    const s=new GoogleCalendarService(client,vault,open,transport,authorize,()=>now);
    expect(await s.status()).toMatchObject({configured:true,connected:false,events:[]});
    expect(transport).not.toHaveBeenCalled();
    const connected=await s.connect();
    expect(connected.events).toEqual([
      {id:holiday.id,title:holiday.summary,start:"2026-12-02",end:"2026-12-04",allDay:true},
      {id:future.id,title:future.summary,start:"2026-12-02T13:00:00.000Z",end:"2026-12-02T14:30:00.000Z",allDay:false},
    ]);
    const bytes=await readFile(file);
    expect(bytes.toString()).not.toContain("fake-refresh-token");
    expect(bytes.toString()).not.toContain("Synthetic title");
    expect(await new GoogleCalendarService(client,vault,open,transport).status()).toEqual(connected);
    expect(await new GoogleCalendarService({...client,secret:"another-secret"},vault,open,transport).status())
      .toMatchObject({connected:false,events:[],issue:"configuration-changed"});
    mode="failed";
    await expect(s.sync()).rejects.toThrow("限流");
    expect(await s.status()).toEqual(connected);
    expect(await readFile(file)).toEqual(bytes);
    mode="resync";
    expect((await s.sync()).events.map(item=>item.id)).toEqual([future.id]);
    mode="revoked";
    await expect(s.sync()).rejects.toThrow("授权已失效");
    expect(await s.status()).toMatchObject({connected:false,events:[],issue:"authorization-expired"});
    await expect(readFile(file)).rejects.toMatchObject({code:"ENOENT"});
  });

  it("rejects broader authorization and pathological pagination without storing credentials",async()=>{
    const {file,vault}=await vaultFixture();
    const transport=vi.fn(async()=>Response.json({...token,scope:GOOGLE_CALENDAR_SCOPE+" https://www.googleapis.com/auth/calendar"}));
    const a=async()=>({code:"code",verifier:"verifier",redirectUri:"http://127.0.0.1:11223/oauth2/callback"});
    const s=new GoogleCalendarService(client,vault,async()=>undefined,transport,a);
    await expect(s.connect()).rejects.toThrow("只读权限");
    expect(transport).toHaveBeenCalledTimes(1);
    await expect(readFile(file)).rejects.toMatchObject({code:"ENOENT"});
    const repeating=vi.fn(async()=>Response.json({nextPageToken:"same",items:[]}));
    await expect(fetchGooglePrimaryCalendar("test-token",now,new AbortController().signal,repeating)).rejects.toThrow("分页异常");
    expect(repeating).toHaveBeenCalledTimes(2);
  });

  it("exposes only nearby time ranges from an authorized local cache, never more network reads",async()=>{
    const {vault}=await vaultFixture();
    let clock=now;
    const distant={id:"distant",summary:"Private distant title",start:{date:"2026-12-23"},end:{date:"2026-12-25"}};
    const transport=vi.fn<typeof fetch>(async input=>String(input).includes("oauth2.googleapis.com")?
      Response.json(token):Response.json({items:[future,holiday,distant]}));
    const auth=vi.fn(async()=>({code:"mock-code",verifier:"mock-verifier",redirectUri:"http://127.0.0.1:11223/oauth2/callback"}));
    const service=new GoogleCalendarService(client,vault,async()=>undefined,transport,auth,()=>clock);
    expect(await service.projectBusySnapshot()).toBeNull();
    expect(transport).not.toHaveBeenCalled();
    await service.connect();
    const snapshot=(await service.projectBusySnapshot())!;
    expect(snapshot.events).toEqual([
      {start:"2026-12-02",end:"2026-12-04",allDay:true},
      {start:"2026-12-02T13:00:00.000Z",end:"2026-12-02T14:30:00.000Z",allDay:false},
    ]);
    expect(snapshot.isCurrent()).toBe(true);
    expect(JSON.stringify(snapshot)).not.toMatch(/Synthetic title|fixture day|fake-refresh-token|meeting-a/i);
    expect(transport).toHaveBeenCalledTimes(2);
    clock=new Date(now.getTime()+86_400_000);
    expect(snapshot.isCurrent()).toBe(false);
    expect(await service.projectBusySnapshot()).toBeNull();
    clock=now;
    const beforeDisconnect=(await service.projectBusySnapshot())!;
    await service.disconnect();
    expect(beforeDisconnect.isCurrent()).toBe(false);
    expect(await service.projectBusySnapshot()).toBeNull();
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("cancels an in-flight consent and prevents an old request from repopulating a disconnected vault",async()=>{
    const {file,vault}=await vaultFixture();
    const transport=vi.fn(async()=>Response.json(token));
    const authorize:typeof googleLoopbackCode=async(_config,_open,signal)=>{
      if(!signal.aborted)await new Promise<void>(resolve=>signal.addEventListener("abort",()=>resolve(),{once:true}));
      // Simulate a late reply that ignores the cancellation.
      return {code:"late",verifier:"late",redirectUri:"http://127.0.0.1:11223/oauth2/callback"};
    };
    const s=new GoogleCalendarService(client,vault,async()=>undefined,transport,authorize);
    const result=s.connect();const old=expect(result).rejects.toMatchObject({name:"AbortError"});
    expect(await s.disconnect()).toMatchObject({connected:false,events:[]});
    await old;
    expect(transport).not.toHaveBeenCalled();
    await expect(readFile(file)).rejects.toMatchObject({code:"ENOENT"});
  });
});

describe("Google Calendar atomic incremental refresh",()=>{
  const later=(id:string,start:string,end:string,summary=id)=>({id,summary,start:{dateTime:start},end:{dateTime:end}});
  const stable=later("stable","2026-12-08T11:00:00Z","2026-12-08T12:00:00Z");
  const original=later("move","2026-12-05T08:00:00Z","2026-12-05T09:00:00Z","Original");
  const removed=later("removed","2026-12-06T08:00:00Z","2026-12-06T09:00:00Z");
  const authorize=async()=>({code:"mock",verifier:"mock",redirectUri:"http://127.0.0.1:54321/oauth2/callback"});
  const reply=(items:unknown[],cursor:string)=>Response.json({items,nextSyncToken:cursor});

  it("continues a persisted cursor on every delta page, applies deletes/moves and ignores events outside the window",async()=>{
    const {vault,file}=await vaultFixture();
    let round=0;
    const transport:typeof fetch=vi.fn(async(input)=>{
      const url=new URL(String(input));
      if(url.hostname==="oauth2.googleapis.com")return Response.json(token);
      const q=url.searchParams;
      expect(q.get("singleEvents")).toBe("true");
      expect(q.get("showDeleted")).toBe("true");
      expect(q.has("orderBy")).toBe(false);
      expect(q.get("fields")).toContain("nextSyncToken");
      if(round===0){
        expect(q.has("syncToken")).toBe(false);
        expect(q.has("timeMin")&&q.has("timeMax")).toBe(true);
        return reply([stable,original,removed,future],"cursor-for-first");
      }
      expect(q.has("timeMin")||q.has("timeMax")).toBe(false);
      expect(q.get("syncToken")).toBe(round===3?"cursor-after-success":"cursor-for-first");
      if(round===3)return reply([],"cursor-after-empty");
      if(!q.has("pageToken"))return Response.json({nextPageToken:"more",
        items:[{id:removed.id,status:"cancelled"},later(original.id,"2026-12-07T08:00:00Z","2026-12-07T09:00:00Z","Moved")]});
      expect(q.get("pageToken")).toBe("more");
      if(round===1)return Response.json({}, {status:429});
      return reply([later(future.id,"2027-04-02T08:00:00Z","2027-04-02T09:00:00Z"),
        later("new","2026-12-07T10:00:00Z","2026-12-07T11:00:00Z"),
        later("outside","2026-08-08T11:00:00Z","2026-08-08T12:00:00Z")],"cursor-after-success");
    });
    const initial=new GoogleCalendarService(client,vault,async()=>undefined,transport,authorize,()=>now);
    const before=await initial.connect();
    expect(before.syncMode).toBe("full");
    const bytes=await readFile(file);
    expect(bytes.toString()).not.toContain("cursor-for-first");
    expect(Object.keys(before)).not.toContain("cursor");
    const restarted=new GoogleCalendarService(client,vault,async()=>undefined,transport,authorize,()=>now);
    round=1;
    await expect(restarted.sync()).rejects.toThrow("限流");
    expect(await restarted.status()).toEqual(before);
    expect(await readFile(file)).toEqual(bytes);
    round=2;
    expect(await restarted.sync()).toMatchObject({syncMode:"incremental",events:[
      {id:"move",title:"Moved"},{id:"new"},{id:"stable"},
    ]});
    round=3;
    expect((await restarted.sync()).events.map(e=>e.id)).toEqual(["move","new","stable"]);
  });

  it("invalidates a 410 snapshot before a bounded rebuild and does not display it if the rebuild fails",async()=>{
    const {vault}=await vaultFixture();
    let round=0;
    const transport:typeof fetch=vi.fn(async(input)=>{
      const url=new URL(String(input));
      if(url.hostname==="oauth2.googleapis.com")return Response.json(token);
      if(round===0)return reply([original],"old-cursor");
      if(url.searchParams.has("syncToken")){
        expect(round).toBe(1);
        return Response.json({}, {status:410});
      }
      expect(url.searchParams.has("timeMin")&&url.searchParams.has("timeMax")).toBe(true);
      if(round===1)return Response.json({}, {status:503});
      return reply([stable],"recovered-cursor");
    });
    const make=()=>new GoogleCalendarService(client,vault,async()=>undefined,transport,authorize,()=>now);
    const service=make();
    await service.connect();
    round=1;
    await expect(service.sync()).rejects.toThrow("暂不可用");
    expect(await make().status()).toMatchObject({connected:true,issue:"snapshot-expired",events:[],syncMode:null,syncedAt:null});
    round=2;
    expect(await make().sync()).toMatchObject({connected:true,issue:null,syncMode:"full",events:[{id:"stable"}]});
  });

  it("rebuilds for recurring and all-day changes, and reanchors the window after a day",async()=>{
    const {vault}=await vaultFixture();
    let at=now,round=0,deltas=0,fulls=0;
    const transport:typeof fetch=vi.fn(async(input)=>{
      const url=new URL(String(input));
      if(url.hostname==="oauth2.googleapis.com")return Response.json(token);
      if(url.searchParams.has("syncToken")){
        deltas++;
        if(round===1)return reply([{...original,recurringEventId:"series"}],"not-committed");
        if(round===2)return reply([holiday],"not-committed");
        throw Error("next-day refresh must not use previous window");
      }
      fulls++;
      if(round===3)expect(url.searchParams.get("timeMin")).toBe("2026-11-02T12:00:00.000Z");
      return reply(round===2?[stable,holiday]:[stable],"new-cursor-"+round);
    });
    const s=new GoogleCalendarService(client,vault,async()=>undefined,transport,authorize,()=>at);
    await s.connect();
    round=1;
    expect(await s.sync()).toMatchObject({syncMode:"full",events:[{id:"stable"}]});
    round=2;
    expect(await s.sync()).toMatchObject({syncMode:"full",events:[{id:holiday.id},{id:"stable"}]});
    round=3;at=new Date(now.getTime()+86_400_000);
    expect(await s.sync()).toMatchObject({syncMode:"full",events:[{id:"stable"}]});
    expect(deltas).toBe(2);
    expect(fulls).toBe(4);
  });

  it("upgrades a previous full-only cache without inventing a cursor",async()=>{
    const {vault}=await vaultFixture();
    const queries:URL[]=[];
    let version=0;
    const transport:typeof fetch=vi.fn(async(input)=>{
      const url=new URL(String(input));
      if(url.hostname==="oauth2.googleapis.com")return Response.json(token);
      queries.push(url);
      return version?reply([stable],"real-cursor"):Response.json({items:[original]});
    });
    const s=new GoogleCalendarService(client,vault,async()=>undefined,transport,authorize,()=>now);
    expect((await s.connect()).events.map(e=>e.id)).toEqual(["move"]);
    version=1;
    expect((await s.sync()).events.map(e=>e.id)).toEqual(["stable"]);
    expect(queries.every(query=>!query.searchParams.has("syncToken"))).toBe(true);
  });
});
