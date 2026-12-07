import {createHash} from "node:crypto";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach,expect,it,vi} from "vitest";
import {GoogleCalendarVault} from "./google-calendar";
import {exchangeOutlookToken,outlookCalendarService,outlookDesktopClient,outlookLoopbackCode,readOutlookCalendar} from "./outlook-calendar";

const client={id:"11111111-2222-3333-4444-555555555555",tenant:"common"};
const granted={access_token:"outlook-access",refresh_token:"outlook-refresh",token_type:"Bearer",scope:"Calendars.ReadBasic"};
const timed={id:"timed",subject:"A private title",isAllDay:false,isCancelled:false,
  start:{dateTime:"2026-12-03T15:00:00.0000000",timeZone:"UTC"},
  end:{dateTime:"2026-12-03T16:00:00.0000000",timeZone:"UTC"}};
const allDay={id:"day",subject:"Fixture all-day",isAllDay:true,isCancelled:false,
  originalStartTimeZone:"China Standard Time",originalEndTimeZone:"China Standard Time",
  start:{dateTime:"2026-12-01T16:00:00.0000000",timeZone:"UTC"},
  end:{dateTime:"2026-12-03T16:00:00.0000000",timeZone:"UTC"}};
const source="https://graph.microsoft.com/v1.0/me/calendar/calendarView";
const second=source+"?%24skiptoken=next-opaque";
const now=new Date("2026-12-03T12:00:00Z");
const authResult={code:"synthetic",verifier:"synthetic",redirectUri:"http://localhost:44881/outlook/callback"};
const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
const mockCrypto={isAsyncEncryptionAvailable:async()=>true,
  encryptStringAsync:async(s:string)=>Buffer.from(Array.from(Buffer.from(s),b=>b^0x91)),
  decryptStringAsync:async(buf:Buffer)=>({result:Buffer.from(Array.from(buf,b=>b^0x91)).toString(),shouldReEncrypt:false})};

it("uses only the Microsoft public-client authorization endpoint, scope, and loopback state/PKCE",async()=>{
  expect(outlookDesktopClient({STUDY_ANCHOR_OUTLOOK_CLIENT_ID:client.id})).toEqual(client);
  expect(outlookDesktopClient({STUDY_ANCHOR_OUTLOOK_CLIENT_ID:client.id,STUDY_ANCHOR_OUTLOOK_TENANT:"evil.example/"})).toBeNull();
  let challenge="";
  const open=async(value:string)=>{
    const u=new URL(value);
    expect(u.origin+u.pathname).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    expect(u.searchParams.get("scope")).toBe("https://graph.microsoft.com/Calendars.ReadBasic offline_access");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    challenge=u.searchParams.get("code_challenge")!;
    const url=new URL(u.searchParams.get("redirect_uri")!);
    expect(url.hostname).toBe("localhost");
    expect(url.pathname).toBe("/outlook/callback");
    url.searchParams.set("code","mock");
    url.searchParams.set("state","wrong-state");
    expect((await fetch(url)).status).toBe(400);
    url.searchParams.set("state",u.searchParams.get("state")!);
    expect((await fetch(url)).status).toBe(200);
  };
  const result=await outlookLoopbackCode(client,open,new AbortController().signal);
  expect(result.code).toBe("mock");
  expect(createHash("sha256").update(result.verifier).digest("base64url")).toBe(challenge);
});

it("paginates only the default Graph calendar, projects the day correctly, and rejects foreign links before sending a token",async()=>{
  const fake:typeof fetch=vi.fn(async(input,init)=>{
    const url=new URL(String(input));
    expect(url.origin+url.pathname).toBe(source);
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer outlook-access");
    expect(new Headers(init?.headers).get("Prefer")).toContain('outlook.timezone="UTC"');
    if(url.href===second)return Response.json({value:[timed,{id:"cancelled",isCancelled:true}]});
    expect(url.searchParams.get("$select")).not.toMatch(/body|attendees|location|attachment|organizer/i);
    expect(url.searchParams.get("startDateTime")).toBe("2026-11-03T12:00:00.000Z");
    expect(url.searchParams.get("endDateTime")).toBe("2027-03-03T12:00:00.000Z");
    return Response.json({value:[allDay],"@odata.nextLink":second});
  });
  const read=await readOutlookCalendar("outlook-access",now,new AbortController().signal,fake);
  expect(read.cursor).toBeNull();
  expect(read.events).toEqual([
    {id:"day",title:"Fixture all-day",allDay:true,start:"2026-12-02",end:"2026-12-04"},
    {id:"timed",title:"A private title",allDay:false,start:"2026-12-03T15:00:00.000Z",end:"2026-12-03T16:00:00.000Z"},
  ]);
  for(const href of ["https://evil.example/v1.0/me/calendar/calendarView?$skip=250",
    "https://graph.microsoft.com/v1.0/me/messages?$skip=250",
    "https://graph.microsoft.com@evil.example/v1.0/me/calendar/calendarView?$skip=250"]){
    const redirect=vi.fn(async()=>Response.json({value:[],"@odata.nextLink":href}));
    await expect(readOutlookCalendar("outlook-access",now,new AbortController().signal,redirect)).rejects.toThrow("不受信任");
    expect(redirect).toHaveBeenCalledTimes(1);
  }
});

it("requires delegated read-only consent and reports organization refusal without persisting broader scopes",async()=>{
  for(const over of ["Calendars.ReadWrite","Calendars.ReadBasic Mail.Read","User.Read Calendars.ReadBasic"]){
    await expect(exchangeOutlookToken(client,authResult,new AbortController().signal,
      async()=>Response.json({...granted,scope:over}))).rejects.toThrow("只读权限");
  }
  await expect(readOutlookCalendar("outlook-access",now,new AbortController().signal,
    async()=>Response.json({}, {status:403}))).rejects.toThrow("组织审批");
});

it("isolates encrypted Outlook data from Google, preserves a successful snapshot on partial errors and erases on disconnect",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"sa-outlook-"));dirs.push(dir);
  const outlookFile=join(dir,"outlook.enc"),googleFile=join(dir,"google.enc");
  const vault=new GoogleCalendarVault(outlookFile,mockCrypto,()=>true,"Outlook");
  const google=new GoogleCalendarVault(googleFile,mockCrypto);
  await google.save({clientKey:"e".repeat(64),refreshToken:"google-secret",syncedAt:now.toISOString(),events:[]});
  const googleBytes=await readFile(googleFile);
  let mode="initial";
  const transport:typeof fetch=vi.fn(async(input,init)=>{
    const url=new URL(String(input));
    if(url.hostname==="login.microsoftonline.com"){
      expect(url.pathname).toBe("/common/oauth2/v2.0/token");
      const data=init?.body as URLSearchParams;
      expect(data.has("client_secret")).toBe(false);
      if(mode!=="initial")expect(data.get("refresh_token")).toBe("outlook-refresh");
      return Response.json(granted);
    }
    if(url.href===second)return Response.json({}, {status:429});
    return mode==="initial"?Response.json({value:[timed]}):Response.json({value:[],"@odata.nextLink":second});
  });
  const service=outlookCalendarService(client,vault,async()=>undefined,transport,()=>now,async()=>authResult);
  expect(await service.status()).toMatchObject({configured:true,connected:false,events:[]});
  expect(transport).not.toHaveBeenCalled();
  const first=await service.connect();
  expect(first).toMatchObject({connected:true,events:[{id:"timed"}],syncMode:"full"});
  const old=await readFile(outlookFile);
  expect(old.toString()).not.toContain("outlook-refresh");
  expect((await outlookCalendarService({...client,tenant:"organizations"},vault,async()=>undefined,transport).status()))
    .toMatchObject({connected:false,events:[],issue:"configuration-changed"});
  mode="error";
  await expect(service.sync()).rejects.toThrow("限流");
  expect(await service.status()).toEqual(first);
  expect(await readFile(outlookFile)).toEqual(old);
  expect(await service.disconnect()).toMatchObject({connected:false,events:[]});
  await expect(readFile(outlookFile)).rejects.toMatchObject({code:"ENOENT"});
  expect(await readFile(googleFile)).toEqual(googleBytes);
});
