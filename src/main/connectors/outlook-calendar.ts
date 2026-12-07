import type {GoogleCalendarEvent} from "../../shared/google-calendar-model";
import {calendarEventOf,GoogleCalendarService,GoogleCalendarVault,type ReadOnlyCalendarProvider} from "./google-calendar";
import {boundedGoogleJson,GoogleAuthorizationExpired,isOAuthToken,loopbackCalendarCode,
  type CalendarGrant,type DesktopAuthCode,type GoogleDesktopClient,type GoogleTransport} from "./google-calendar-oauth";

const msAuthority="https://login.microsoftonline.com";
const calendarScope="https://graph.microsoft.com/Calendars.ReadBasic",scope=calendarScope+" offline_access";
const graphOrigin="https://graph.microsoft.com",path="/v1.0/me/calendar/calendarView";
const day=86_400_000;
const asRecord=(val:unknown):Record<string,unknown>|null=>
  val&&typeof val==="object"&&!Array.isArray(val)?val as Record<string,unknown>:null;
const guid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export interface OutlookDesktopClient extends GoogleDesktopClient {tenant:string}
export function outlookDesktopClient(env:NodeJS.ProcessEnv):OutlookDesktopClient|null{
  const id=env.STUDY_ANCHOR_OUTLOOK_CLIENT_ID?.trim().toLowerCase();
  const tenant=env.STUDY_ANCHOR_OUTLOOK_TENANT?.trim().toLowerCase()||"common";
  if(!id||!guid.test(id)||(!guid.test(tenant)&&!["common","organizations","consumers"].includes(tenant)))return null;
  return {id,tenant};
}
function endpoint(tenant:string,operation:"authorize"|"token"){
  return msAuthority+"/"+tenant+"/oauth2/v2.0/"+operation;
}
export function outlookLoopbackCode(client:OutlookDesktopClient,open:(url:string)=>Promise<void>,signal:AbortSignal){
  return loopbackCalendarCode(client,open,signal,{label:"Outlook",endpoint:endpoint(client.tenant,"authorize"),
    redirectHost:"localhost",path:"/outlook/callback",params:{scope,response_mode:"query",prompt:"select_account"}});
}

export async function exchangeOutlookToken(client:OutlookDesktopClient,grant:CalendarGrant,
  signal:AbortSignal,transport:GoogleTransport,
){
  const fresh="code" in grant;
  const body=new URLSearchParams({client_id:client.id,scope,
    ...(fresh?{grant_type:"authorization_code",code:grant.code,code_verifier:grant.verifier,redirect_uri:grant.redirectUri}
      :{grant_type:"refresh_token",refresh_token:grant.refreshToken})});
  let response:Response;
  try{
    response=await transport(endpoint(client.tenant,"token"),{method:"POST",body,redirect:"error",
      headers:{Accept:"application/json","Content-Type":"application/x-www-form-urlencoded"},
      signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)])});
  }catch{throw new Error("无法连接 Microsoft 授权服务，请检查网络后重试。");}
  const data=asRecord(await boundedGoogleJson(response,32*1024));
  if(!response.ok){
    if(!fresh&&(data?.error==="invalid_grant"||data?.error==="interaction_required"))throw new GoogleAuthorizationExpired("Outlook");
    throw new Error("Microsoft 未接受 Outlook 日历授权，请检查配置或组织审批。");
  }
  const normalize=(s:string)=>s.toLowerCase().replace(/^https:\/\/graph\.microsoft\.com\//,"");
  const granted=typeof data?.scope==="string"?data.scope.trim().split(/\s+/).map(normalize):[];
  const required=normalize(calendarScope);
  const allowed=new Set([required,"offline_access","openid","profile","email"]);
  if(!data||!isOAuthToken(data.access_token)||typeof data.token_type!=="string"||
    data.token_type.toLowerCase()!=="bearer"||!granted.includes(required)||granted.some(s=>!allowed.has(s)))
    throw new Error("Microsoft 没有返回所需的 Outlook 日历只读权限。");
  const refreshToken=data.refresh_token??(!fresh?grant.refreshToken:null);
  if(!isOAuthToken(refreshToken))throw new Error("没有获得 Outlook 日历的持续只读授权。");
  return {accessToken:data.access_token,refreshToken};
}

function nextPage(value:unknown):URL{
  try{
    if(typeof value!=="string"||value.length>8192||/[\x00-\x20\x7f]/.test(value))
      throw Error();
    const url=new URL(value);
    if(url.origin!==graphOrigin||url.username||url.password||url.hash||
      (url.pathname!==path&&url.pathname!=="/v1.0/me/calendarView")||!url.search||
      ![...url.searchParams.keys()].some(k=>k.toLowerCase()==="$skiptoken"||k.toLowerCase()==="$skip"))
      throw Error();
    return url;
  }catch{throw new Error("Outlook 日历返回了不受信任的分页链接。");}
}

function utcValue(v:unknown):string|null{
  const q=asRecord(v),raw=q?.dateTime;
  if(typeof raw!=="string"||q?.timeZone!=="UTC"||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z?$/.test(raw))return null;
  return raw.endsWith("Z")?raw:raw+"Z";
}

const windowsZones:Readonly<Record<string,string>>=Object.freeze({
  "China Standard Time":"Asia/Shanghai","Taipei Standard Time":"Asia/Taipei","Tokyo Standard Time":"Asia/Tokyo",
  "Korea Standard Time":"Asia/Seoul","Singapore Standard Time":"Asia/Singapore","India Standard Time":"Asia/Kolkata",
  "GMT Standard Time":"Europe/London","W. Europe Standard Time":"Europe/Berlin","Romance Standard Time":"Europe/Paris",
  "Central Europe Standard Time":"Europe/Budapest","Pacific Standard Time":"America/Los_Angeles",
  "Mountain Standard Time":"America/Denver","US Mountain Standard Time":"America/Phoenix",
  "Central Standard Time":"America/Chicago","Eastern Standard Time":"America/New_York",
  "AUS Eastern Standard Time":"Australia/Sydney","New Zealand Standard Time":"Pacific/Auckland",
});

function outlookAllDay(value:string,zone:unknown):string|null{
  const utcMidnight=/T00:00:00(?:\.0+)?Z$/.test(value)?value.slice(0,10):null;
  if(typeof zone!=="string"||zone.length>128)return utcMidnight;
  try{
    const z=Object.hasOwn(windowsZones,zone)?windowsZones[zone]:zone;
    const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:z,year:"numeric",month:"2-digit",
      day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date(value)).map(p=>[p.type,p.value]));
    if(parts.hour==="00"&&parts.minute==="00"&&parts.second==="00")
      return [parts.year,parts.month,parts.day].join("-");
  }catch{/* never guess the date of a shifted midnight in an unknown zone */}
  // Graph can return a floating midnight directly in the requested UTC time zone.
  return utcMidnight;
}

export async function readOutlookCalendar(accessToken:string,now:Date,signal:AbortSignal,transport:GoogleTransport){
  if(!isOAuthToken(accessToken))throw new Error("无效的 Outlook 日历访问令牌。");
  let url=new URL(path,graphOrigin);
  url.search=new URLSearchParams({startDateTime:new Date(now.getTime()-30*day).toISOString(),
    endDateTime:new Date(now.getTime()+90*day).toISOString(),"$top":"250",
    "$select":"id,subject,start,end,isAllDay,isCancelled,originalStartTimeZone,originalEndTimeZone"}).toString();
  const seen=new Set<string>(),events=new Map<string,GoogleCalendarEvent>();
  for(let index=0;index<12;index++){
    signal.throwIfAborted();
    if(seen.has(url.href))throw new Error("Outlook 日历分页重复，未覆盖旧快照。");
    seen.add(url.href);
    let response:Response;
    try{
      response=await transport(url.href,{method:"GET",redirect:"error",headers:{Authorization:"Bearer "+accessToken,
        Accept:"application/json",Prefer:'outlook.timezone="UTC", IdType="ImmutableId"'},
        signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)])});
    }catch{throw new Error("无法读取 Outlook 日历，请检查网络后重试。");}
    if(!response.ok){
      await response.body?.cancel().catch(()=>undefined);
      if(response.status===401)throw new GoogleAuthorizationExpired("Outlook");
      if(response.status===403)throw new Error("Microsoft 拒绝读取 Outlook 日历，请核对权限或组织审批。");
      if(response.status===429)throw new Error("Outlook 日历受到限流，请稍后重试。");
      throw new Error("Outlook 日历暂不可用，未覆盖旧快照。");
    }
    const page=asRecord(await boundedGoogleJson(response,2*1024*1024));
    if(!Array.isArray(page?.value)||page.value.length>250)throw new Error("Outlook 日历返回了无效页面。");
    for(const raw of page.value){
      const item=asRecord(raw);
      if(item?.isCancelled===true)continue;
      const a=utcValue(item?.start),b=utcValue(item?.end);
      if(!a||!b||typeof item?.isAllDay!=="boolean")throw new Error("Outlook 日历返回了无效日程。");
      const event=item.isAllDay?calendarEventOf(item.id,item.subject,outlookAllDay(a,item.originalStartTimeZone),
        outlookAllDay(b,item.originalEndTimeZone??item.originalStartTimeZone),true):
        calendarEventOf(item.id,item.subject,a,b,false);
      if(!event)throw new Error("Outlook 日程时间或时区无法安全转换，未覆盖旧快照。");
      events.set(event.id,event);
      if(events.size>2500)throw new Error("Outlook 日历超过本次读取上限，未覆盖旧快照。");
    }
    const next=page["@odata.nextLink"];
    if(next===undefined)return {cursor:null,events:[...events.values()].sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id))};
    url=nextPage(next);
  }
  throw new Error("Outlook 日历超过本次读取上限，未覆盖旧快照。");
}

export function outlookCalendarService(client:OutlookDesktopClient|null,vault:GoogleCalendarVault,
  open:(url:string)=>Promise<void>,transport:GoogleTransport=fetch,now=()=>new Date(),
  authorize:(client:OutlookDesktopClient,open:(url:string)=>Promise<void>,signal:AbortSignal)=>Promise<DesktopAuthCode>=outlookLoopbackCode,
):GoogleCalendarService{
  const auth=()=>{if(!client)throw new Error("尚未配置 Outlook 桌面 OAuth 客户端。");return client;};
  const provider:ReadOnlyCalendarProvider={label:"Outlook",
    exchange:(_client,grant,signal,fetch)=>exchangeOutlookToken(auth(),grant,signal,fetch),
    readFull:readOutlookCalendar,supportsGoogleDelta:false};
  // The controller hashes this configuration ID with a private namespace
  // marker. The real application ID is passed only through the Outlook hooks.
  const context=client?{id:"outlook:"+client.tenant+":"+client.id}:null;
  return new GoogleCalendarService(context,vault,open,transport,
    (_client,browser,signal)=>authorize(auth(),browser,signal),now,provider);
}
