import {randomUUID} from "node:crypto";
import {mkdir,rename,rm,writeFile} from "node:fs/promises";
import {dirname} from "node:path";
import type {GoogleCalendarEvent,GoogleCalendarSnapshot} from "../../shared/google-calendar-model";
import {readBounded} from "../local-media-io";
import type {EncryptionProvider} from "./canvas-credentials";
import {boundedGoogleJson,exchangeGoogleToken,GoogleAuthorizationExpired,googleClientKey,
  googleLoopbackCode,isOAuthToken,type GoogleDesktopClient,type GoogleTransport,type CalendarGrant,type CalendarCredentials} from "./google-calendar-oauth";

const dayMs=86_400_000,maxEvents=2500,maxVaultBytes=4*1024*1024;
const eventEndpoint="https://www.googleapis.com/calendar/v3/calendars/primary/events";
const record=(value:unknown):Record<string,unknown>|null=>
  value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;

function dateOnly(s:unknown):s is string{
  if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
  const d=new Date(s+"T00:00:00.000Z");
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;
}
function normalizedTime(s:unknown):string|null{
  if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(s)||
    !dateOnly(s.slice(0,10)))return null;
  const d=new Date(s);
  return Number.isFinite(d.getTime())?d.toISOString():null;
}
function eventId(id:unknown):id is string{
  return typeof id==="string"&&id.length>=1&&id.length<=1024&&!/[\x00-\x1f\x7f]/.test(id);
}
export function calendarEventOf(id:unknown,title:unknown,start:unknown,end:unknown,allDay:boolean):GoogleCalendarEvent|null{
  if(!eventId(id))return null;
  const from=allDay?(dateOnly(start)?start:null):normalizedTime(start);
  const until=allDay?(dateOnly(end)?end:null):normalizedTime(end);
  if(!from||!until||from>=until)return null;
  const label=typeof title==="string"?title.replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,250):"";
  return {id,title:label||"（无标题）",start:from,end:until,allDay};
}

class GoogleCursorExpired extends Error {}
class GoogleFullRefreshRequired extends Error {}
type SyncCursor={token:string;anchor:string};
type CalendarRead={events:GoogleCalendarEvent[];cursor:SyncCursor|null};

async function readGooglePrimaryCalendar(accessToken:string,now:Date,signal:AbortSignal,transport:GoogleTransport,
  from?:{cursor:SyncCursor;events:GoogleCalendarEvent[]},
):Promise<CalendarRead>{
  if(!isOAuthToken(accessToken))throw new Error("无效的 Google 日历访问令牌。");
  const anchor=from?Date.parse(from.cursor.anchor):now.getTime();
  // Round out to whole seconds; Google ignores fractional seconds on these bounds.
  const base=Math.floor(anchor/1000)*1000;
  const min=new Date(base-30*dayMs).toISOString(),max=new Date(base+90*dayMs).toISOString();
  const query=new URLSearchParams({singleEvents:"true",showDeleted:"true",maxResults:"250",
    fields:"nextPageToken,nextSyncToken,items(id,summary,status,recurringEventId,recurrence,originalStartTime,start(date,dateTime),end(date,dateTime))",
    ...(from?{syncToken:from.cursor.token}:{timeMin:min,timeMax:max})});
  const tokens=new Set<string>(),events=new Map((from?.events??[]).map(e=>[e.id,e]));
  for(let page=0;page<12;page++){
    signal.throwIfAborted();
    const url=new URL(eventEndpoint);url.search=query.toString();
    let res:Response;
    try{
      res=await transport(url.href,{method:"GET",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)]),
        headers:{Authorization:"Bearer "+accessToken,Accept:"application/json"}});
    }catch{throw new Error("无法读取 Google 日历，请检查网络后手动重试。");}
    if(!res.ok){
      await res.body?.cancel().catch(()=>undefined);
      if(res.status===410&&from)throw new GoogleCursorExpired();
      if(res.status===401)throw new GoogleAuthorizationExpired();
      if(res.status===429)throw new Error("Google 日历请求受到限流，请稍后手动重试。");
      if(res.status===403)throw new Error("Google 未允许读取日历。请检查 Calendar API 和应用授权。");
      throw new Error("Google 日历暂不可用，请稍后重试。");
    }
    const raw=record(await boundedGoogleJson(res,2*1024*1024));
    if(!raw||(raw.items!==undefined&&!Array.isArray(raw.items))||(Array.isArray(raw.items)&&raw.items.length>250))
      throw new Error("Google 日历返回了无效页面，已保留旧快照。");
    for(const item of (raw.items as unknown[]|undefined)??[]){
      const e=record(item);
      if(e?.status==="cancelled"){
        if(!from)continue;
        // Only known single-event tombstones are safe to apply locally. An
        // unknown ID could identify a recurring series rather than an instance.
        if(!eventId(e.id)||!events.has(e.id)||e.recurringEventId!==undefined||e.originalStartTime!==undefined||
          e.recurrence!==undefined)throw new GoogleFullRefreshRequired();
        events.delete(e.id);
        continue;
      }
      const start=record(e?.start),end=record(e?.end);
      const allDay=start?.date!==undefined||end?.date!==undefined;
      if(from&&(allDay||e?.recurringEventId!==undefined||e?.originalStartTime!==undefined||e?.recurrence!==undefined)){
        // Let Google project recurrence exceptions and all-day boundaries
        // using the calendar's authoritative timezone and series rules.
        throw new GoogleFullRefreshRequired();
      }
      const event=allDay?calendarEventOf(e?.id,e?.summary,start?.date,end?.date,true):
        calendarEventOf(e?.id,e?.summary,start?.dateTime,end?.dateTime,false);
      if(!event)throw new Error("Google 返回了一条无法安全读取的日程，已保留旧快照。");
      // Delta requests cannot send time bounds. A moved event can disappear
      // from the cached interval without being deleted on Google.
      if(from&&(event.end<=min||event.start>=max)){events.delete(event.id);continue;}
      events.set(event.id,event);
      if(events.size>maxEvents){
        if(from)throw new GoogleFullRefreshRequired();
        throw new Error("Google 日历超过本机同步上限，已保留旧快照。");
      }
    }
    const next=raw.nextPageToken;
    if(next===undefined){
      if(from&&!isOAuthToken(raw.nextSyncToken))
        throw new Error("Google 日历未返回新的增量游标，已保留旧快照。");
      const cursor=isOAuthToken(raw.nextSyncToken)?{token:raw.nextSyncToken,anchor:new Date(base).toISOString()}:null;
      return {cursor,events:[...events.values()].sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id))};
    }
    if(!isOAuthToken(next)||tokens.has(next))throw new Error("Google 日历分页异常，已保留旧快照。");
    tokens.add(next);query.set("pageToken",next);
  }
  if(from)throw new GoogleFullRefreshRequired();
  throw new Error("Google 日历分页超过本机同步上限，已保留旧快照。");
}
export async function fetchGooglePrimaryCalendar(
  accessToken:string,now:Date,signal:AbortSignal,transport:GoogleTransport,
):Promise<GoogleCalendarEvent[]>{
  return (await readGooglePrimaryCalendar(accessToken,now,signal,transport)).events;
}

interface SavedGoogleCalendar {
  clientKey:string;
  refreshToken:string|null;
  syncedAt:string;
  events:GoogleCalendarEvent[];
  cursor?:SyncCursor|null;
  lastMode?:"incremental"|"full";
  requiresFullRefresh?:boolean;
}

export class GoogleCalendarVault {
  constructor(private readonly file:string,private readonly crypto:EncryptionProvider,
    private readonly trustedEncryption=()=>true,private readonly label:"Google"|"Outlook"="Google"){}
  async requireEncryption(){
    if(!this.trustedEncryption()||!await this.crypto.isAsyncEncryptionAvailable())
      throw new Error("本机系统加密不可用，不会保存 "+this.label+" 日历资料。");
  }
  async load():Promise<SavedGoogleCalendar|null>{
    let bytes:Buffer;
    try{bytes=await readBounded(this.file,maxVaultBytes);}
    catch(error){
      if((error as NodeJS.ErrnoException).code==="ENOENT")return null;
      throw new Error("无法读取加密的 "+this.label+" 日历快照。");
    }
    await this.requireEncryption();
    try{
      const data=record(JSON.parse((await this.crypto.decryptStringAsync(bytes)).result));
      const key=data?.clientKey,token=data?.refreshToken,sync=normalizedTime(data?.syncedAt);
      if(typeof key!=="string"||!/^[a-f0-9]{64}$/.test(key)||!(token===null||isOAuthToken(token))||
        !sync||!Array.isArray(data?.events)||data.events.length>maxEvents)throw new Error("invalid snapshot");
      const events:GoogleCalendarEvent[]=data.events.map(raw=>{
        const item=record(raw);
        const e=typeof item?.allDay==="boolean"?calendarEventOf(item.id,item.title,item.start,item.end,item.allDay):null;
        if(!e)throw new Error("invalid cached calendar event");
        return e;
      });
      const rawCursor=record(data.cursor),anchor=normalizedTime(rawCursor?.anchor);
      const cursor=anchor&&isOAuthToken(rawCursor?.token)?{token:rawCursor.token,anchor}:null;
      const lastMode=data.lastMode==="full"||data.lastMode==="incremental"?data.lastMode:undefined;
      const requiresFullRefresh=data.requiresFullRefresh===true;
      return {clientKey:key,refreshToken:token,syncedAt:sync,events:requiresFullRefresh?[]:events,
        cursor:requiresFullRefresh?null:cursor,lastMode,requiresFullRefresh};
    }catch{throw new Error("无法解密 "+this.label+" 日历快照，可以断开本机连接后重试。");}
  }
  async save(state:SavedGoogleCalendar){
    await this.requireEncryption();
    const clear=JSON.stringify(state);
    if(Buffer.byteLength(clear)>maxVaultBytes/2)throw new Error(this.label+" 日历快照过大，未覆盖旧快照。");
    const bytes=await this.crypto.encryptStringAsync(clear);
    if(bytes.length<1||bytes.length>maxVaultBytes)throw new Error("无法保存加密的 "+this.label+" 日历快照。");
    await mkdir(dirname(this.file),{recursive:true});
    const temp=this.file+"."+randomUUID()+".tmp";
    try{await writeFile(temp,bytes,{mode:0o600,flag:"wx"});await rename(temp,this.file);}
    finally{await rm(temp,{force:true});}
  }
  async clear(){await rm(this.file,{force:true});}
}

export interface ReadOnlyCalendarProvider {
  label:"Google"|"Outlook";
  exchange:(client:GoogleDesktopClient,grant:CalendarGrant,signal:AbortSignal,fetch:GoogleTransport)=>Promise<CalendarCredentials>;
  readFull:(token:string,now:Date,signal:AbortSignal,fetch:GoogleTransport)=>Promise<CalendarRead>;
  supportsGoogleDelta:boolean;
}
export interface ProjectCalendarBusySnapshot{
  provider:"Google"|"Outlook";
  events:Array<Pick<GoogleCalendarEvent,"start"|"end"|"allDay">>;
  isCurrent:()=>boolean;
}
const googleStorageProvider:ReadOnlyCalendarProvider={label:"Google",exchange:exchangeGoogleToken,
  readFull:readGooglePrimaryCalendar,supportsGoogleDelta:true};

export class GoogleCalendarService {
  private active:AbortController|null=null;
  private pending:Promise<GoogleCalendarSnapshot>|null=null;
  private disconnecting:Promise<GoogleCalendarSnapshot>|null=null;
  private expired=false;
  private projectScopeRevision=0;
  constructor(private readonly client:GoogleDesktopClient|null,private readonly vault:GoogleCalendarVault,
    private readonly openBrowser:(url:string)=>Promise<void>,private readonly transport:GoogleTransport=fetch,
    private readonly authorize=googleLoopbackCode,private readonly now=()=>new Date(),
    private readonly provider:ReadOnlyCalendarProvider=googleStorageProvider){}

  private snapshot(state:SavedGoogleCalendar|null):GoogleCalendarSnapshot{
    const configured=!!this.client;
    const valid=!!state&&!!this.client&&googleClientKey(this.client)===state.clientKey;
    const connected=valid&&!!state?.refreshToken&&!this.expired;
    const visible=connected&&!state?.requiresFullRefresh;
    return {configured,connected,
      issue:state&&!valid?"configuration-changed":(this.expired||valid&&!state.refreshToken)?"authorization-expired":
        connected&&state?.requiresFullRefresh?"snapshot-expired":null,
      syncedAt:visible?state?.syncedAt??null:null,
      events:visible?state?.events??[]:[],
      syncMode:visible?state?.lastMode??null:null};
  }
  async status():Promise<GoogleCalendarSnapshot>{
    if(this.disconnecting)return this.disconnecting;
    return this.snapshot(await this.vault.load());
  }
  /** Explicit caller only: read existing local encrypted cache without refreshing OAuth or delivering titles. */
  async projectBusySnapshot():Promise<ProjectCalendarBusySnapshot|null>{
    const revision=this.projectScopeRevision;
    const isCurrent=()=>revision===this.projectScopeRevision&&!this.pending&&!this.disconnecting&&!this.expired;
    if(!isCurrent()||!this.client)return null;
    const saved=await this.vault.load();
    if(!isCurrent()||!saved?.refreshToken||saved.requiresFullRefresh||saved.clientKey!==googleClientKey(this.client))return null;
    const now=this.now().getTime(),syncedAt=Date.parse(saved.syncedAt),age=now-syncedAt;
    if(!Number.isFinite(age)||age<0||age>=dayMs)return null;
    const scopeEnd=now+7*dayMs;
    const at=(value:string,allDay:boolean)=>Date.parse(allDay?value+"T00:00:00.000Z":value);
    return {provider:this.provider.label,isCurrent:()=>isCurrent()&&
      this.now().getTime()>=syncedAt&&this.now().getTime()-syncedAt<dayMs,
      events:saved.events.filter(item=>{
        // All-day entries are date ranges, not scheduled UTC appointments. Allow one
        // boundary day here so local civil dates near a timezone offset are not lost.
        const drift=item.allDay?dayMs:0;
        return at(item.end,item.allDay)>now-drift&&at(item.start,item.allDay)<scopeEnd+drift;
      }).slice(0,30).map(({start,end,allDay})=>({start,end,allDay}))};
  }
  private run(job:(client:GoogleDesktopClient,signal:AbortSignal)=>Promise<GoogleCalendarSnapshot>){
    if(this.pending||this.disconnecting)return Promise.reject(new Error("已有 "+this.provider.label+" 日历操作正在进行。"));
    if(!this.client)return Promise.reject(new Error("尚未配置 "+this.provider.label+" 桌面 OAuth 客户端。"));
    const controller=new AbortController();
    this.projectScopeRevision++;
    this.active=controller;
    const p=job(this.client,controller.signal).finally(()=>{this.active=null;this.pending=null;});
    this.pending=p;
    return p;
  }
  connect(){
    return this.run(async(client,signal)=>{
      await this.vault.requireEncryption();
      const code=await this.authorize(client,this.openBrowser,signal);
      signal.throwIfAborted();
      const credentials=await this.provider.exchange(client,code,signal,this.transport);
      return this.collect(client,credentials,signal);
    });
  }
  sync(){
    return this.run(async(client,signal)=>{
      const stored=await this.vault.load();
      if(!stored||!stored.refreshToken||this.expired||stored.clientKey!==googleClientKey(client))
        throw new Error("请先连接 "+this.provider.label+" 日历。");
      try{
        const credentials=await this.provider.exchange(client,{refreshToken:stored.refreshToken},signal,this.transport);
        return await this.collect(client,credentials,signal,stored);
      }catch(error){
        if(error instanceof GoogleAuthorizationExpired&&!signal.aborted){
          this.expired=true;
          await this.vault.clear();
        }
        throw error;
      }
    });
  }
  private async collect(client:GoogleDesktopClient,credentials:{accessToken:string;refreshToken:string},signal:AbortSignal,
    previous?:SavedGoogleCalendar){
    signal.throwIfAborted();
    const now=this.now(),clientKey=googleClientKey(client);
    const syncSignal=AbortSignal.any([signal,AbortSignal.timeout(90_000)]);
    const base=previous?.cursor;
    const age=base?now.getTime()-Date.parse(base.anchor):Infinity;
    let read:CalendarRead|undefined,lastMode:"incremental"|"full"="full";
    if(this.provider.supportsGoogleDelta&&previous&&base&&!previous.requiresFullRefresh&&age>=0&&age<dayMs){
      try{
        read=await readGooglePrimaryCalendar(credentials.accessToken,now,syncSignal,this.transport,{cursor:base,events:previous.events});
        lastMode="incremental";
      }catch(error){
        if(error instanceof GoogleCursorExpired){
          // A 410 can indicate changed access. Do not show an old snapshot
          // if rebuilding fails. Retain the encrypted connection for retry.
          await this.vault.save({clientKey,refreshToken:credentials.refreshToken,syncedAt:previous.syncedAt,
            events:[],cursor:null,requiresFullRefresh:true});
        }else if(!(error instanceof GoogleFullRefreshRequired))throw error;
      }
    }
    read??=await this.provider.readFull(credentials.accessToken,now,syncSignal,this.transport);
    signal.throwIfAborted();
    const saved={clientKey,refreshToken:credentials.refreshToken,syncedAt:now.toISOString(),...read,lastMode};
    await this.vault.save(saved);
    signal.throwIfAborted();
    this.expired=false;
    return this.snapshot(saved);
  }
  disconnect(){
    if(this.disconnecting)return this.disconnecting;
    this.projectScopeRevision++;
    this.active?.abort();
    const running=this.pending;
    this.disconnecting=(async()=>{
      await running?.catch(()=>undefined);
      await this.vault.clear();
      this.expired=false;
      return this.snapshot(null);
    })().finally(()=>{this.disconnecting=null;});
    return this.disconnecting;
  }
  cancel(){if(this.active)this.projectScopeRevision++;this.active?.abort();}
  async cancelAndRead(){
    this.cancel();
    await this.pending?.catch(()=>undefined);
    return this.status();
  }
}
