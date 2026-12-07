import {JACCOUNT_LESSONS_ENDPOINT,JACCOUNT_TIMETABLE_SCOPE,parseJAccountTerm,
  type JAccountClassSlot,type JAccountLesson,type JAccountTimetableSnapshot,type JAccountTimetableStatus}
  from "../../shared/jaccount-timetable";

const maxBytes=2*1024*1024,maxLessons=160,maxSlots=2400;
const shape="课表数据格式或范围与官方接口契约不符。";
const noGrant="尚未取得校方批准的本人课表只读授权。";
const revoked="课表读取已取消或授权已经变化。";
const suspect=/[\x00-\x1F\x7F<>\u202A-\u202E\u2066-\u2069]/u;

function record(input:unknown):Record<string,unknown>{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error(shape);
  return input as Record<string,unknown>;
}
function boundedInt(input:unknown,min:number,max:number):number{
  if(typeof input!=="number"||!Number.isSafeInteger(input)||input<min||input>max)throw Error(shape);
  return input;
}
function label(input:unknown,max:number):string{
  if(typeof input!=="string"||!input.trim()||input.length>max||suspect.test(input))throw Error(shape);
  return input.trim();
}
function absent(input:unknown):boolean{return input===undefined||input===null;}
function code(input:unknown):string{
  if(typeof input!=="string"||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(input))throw Error(shape);
  return input;
}

function classSlot(input:unknown):JAccountClassSlot{
  const row=record(input),schedule=record(row.schedule);
  if(schedule.kind!=="sjtu.schedule")throw Error(shape);
  // Official prose uses a string for period; the official example uses a number.
  const rawPeriod=typeof schedule.period==="string"&&/^(?:[0-9]|1[0-7])$/.test(schedule.period)?Number(schedule.period):schedule.period;
  const period=boundedInt(rawPeriod,0,17);
  const duration=absent(schedule.last)?null:boundedInt(schedule.last,1,18-period);
  let startAt:string|null=null,endAt:string|null=null;
  if(!absent(schedule.start)&&!absent(schedule.finish)){
    // Documented Unix seconds only; never reinterpret a millisecond value.
    const start=boundedInt(schedule.start,946684800,4102444799);
    const end=boundedInt(schedule.finish,946684800,4102444799);
    if(end<=start||end-start>86400)throw Error(shape);
    startAt=new Date(start*1000).toISOString();endAt=new Date(end*1000).toISOString();
  }else{
    // Incomplete published times are not enough to create an absolute event.
    if(!absent(schedule.start))boundedInt(schedule.start,946684800,4102444799);
    if(!absent(schedule.finish))boundedInt(schedule.finish,946684800,4102444799);
  }
  let room:string|null=null;
  if(!absent(row.classroom)){
    const r=record(row.classroom);
    if(r.kind!=="sjtu.room")throw Error(shape);
    if(r.name!==""&&!absent(r.name))room=label(r.name,160);
  }
  return {week:boundedInt(schedule.week,0,17)+1,weekday:boundedInt(schedule.day,0,6)+1,
    firstPeriod:period+1,periodCount:duration,room,startAt,endAt};
}

/** Projects only course and scheduling fields. Never forwards raw entities,
 * instructor profiles, campus IDs, links, response text or pagination. */
export function parseJAccountLessons(input:unknown,termInput:unknown=null):JAccountLesson[]{
  const term=parseJAccountTerm(termInput),data=record(input);
  if(data.errno!==0||!Array.isArray(data.entities)||data.entities.length>maxLessons)throw Error(shape);
  if(!absent(data.nextToken)&&data.nextToken!=="")throw Error("课表返回分页，本试点不接受不完整课表。");
  if(!absent(data.total)){
    const count=typeof data.total==="string"&&/^(?:0|[1-9][0-9]{0,3})$/.test(data.total)?Number(data.total):data.total;
    // The official example reports 0 even with one entity; only that documented
    // sentinel is accepted as an alternative to an exact complete total.
    if(count!==0&&count!==data.entities.length)throw Error(shape);
  }
  let count=0;
  const seen=new Set<string>();
  return data.entities.map(raw=>{
    const item=record(raw),course=record(item.course);
    if(item.kind!=="sjtu.lesson"||course.kind!=="sjtu.course")throw Error(shape);
    const lessonCode=code(item.code),courseCode=code(course.code);
    const declaredTerm=/^(20\d\d-20\d\d-[1-3])-/.exec(lessonCode)?.[1];
    if(seen.has(lessonCode)||(term&&declaredTerm&&term!==declaredTerm))throw Error(shape);
    seen.add(lessonCode);
    const classes=absent(item.classes)?[]:item.classes;
    if(!Array.isArray(classes)||(count+=classes.length)>maxSlots)throw Error(shape);
    const slots=classes.map(classSlot);
    if(new Set(slots.map(slot=>JSON.stringify(slot))).size!==slots.length)throw Error(shape);
    slots.sort((a,b)=>a.week-b.week||a.weekday-b.weekday||a.firstPeriod-b.firstPeriod);
    return {code:lessonCode,courseCode,title:label(course.name,180),slots};
  });
}

// Main-only dependency; no renderer-supplied token, access-token input UI,
// environment secret or guessed desktop OAuth flow is provided in this PR.
export interface ApprovedTimetableGrant {
  accessToken:string;
  scope:typeof JACCOUNT_TIMETABLE_SCOPE;
  expiresAt:number;
  /** The approved adapter owns this signal and aborts on account change/revocation. */
  active:AbortSignal;
}
export interface TimetableGrantAuthority {
  current():ApprovedTimetableGrant|null;
}
const unconfigured:TimetableGrantAuthority={current:()=>null};

async function readJson(response:Response):Promise<unknown>{
  const length=response.headers.get("content-length");
  if(!response.body||!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type")??"")||
    (length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>maxBytes))){
    await response.body?.cancel().catch(()=>{});
    throw Error(shape);
  }
  const reader=response.body.getReader(),parts:Uint8Array[]=[];
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>maxBytes)throw Error(shape);
      parts.push(value);
    }
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  }catch{
    await reader.cancel().catch(()=>{});
    throw Error(shape);
  }finally{reader.releaseLock();}
}

export class JAccountTimetable {
  private running:AbortController|null=null;
  constructor(private readonly authority:TimetableGrantAuthority=unconfigured,
    private readonly transport:typeof fetch=fetch,private readonly clock=()=>Date.now()){}
  private valid(grant:ApprovedTimetableGrant|null):grant is ApprovedTimetableGrant{
    return !!grant&&grant.scope===JACCOUNT_TIMETABLE_SCOPE&&Number.isSafeInteger(grant.expiresAt)&&
      grant.expiresAt>this.clock()&&grant.expiresAt<=8.64e15&&!grant.active.aborted&&
      typeof grant.accessToken==="string"&&grant.accessToken.length<=8192&&/^[A-Za-z0-9._~+/-]+=*$/.test(grant.accessToken);
  }
  status():JAccountTimetableStatus{
    const grant=this.authority.current();
    return this.valid(grant)?{kind:"authorized_read_only",expiresAt:new Date(grant.expiresAt).toISOString()}:
      {kind:"awaiting_school_authorization"};
  }
  cancel(){this.running?.abort();}
  async read(termInput:unknown,allow:(term:string|null)=>Promise<boolean>):Promise<JAccountTimetableSnapshot|null>{
    const requestedTerm=parseJAccountTerm(termInput),grant=this.authority.current();
    if(!this.valid(grant))throw Error(noGrant);
    if(this.running)throw Error("已有课表请求正在进行。");
    const controller=new AbortController();
    this.running=controller;
    const verify=()=>{
      if(controller.signal.aborted||this.authority.current()!==grant||!this.valid(grant))throw Error(revoked);
    };
    try{
      if(!await allow(requestedTerm))return null;
      verify();
      const url=JACCOUNT_LESSONS_ENDPOINT+(requestedTerm?`/${requestedTerm}`:"");
      let response:Response;
      try{
        response=await this.transport(url,{
          method:"GET",redirect:"error",cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",
          headers:{Accept:"application/json",Authorization:"Bearer "+grant.accessToken},
          signal:AbortSignal.any([controller.signal,grant.active,AbortSignal.timeout(12_000)]),
        });
      }catch{
        verify();
        throw Error("未能读取交大课表；没有读取、覆盖或写入其他资料。");
      }
      try{verify();}catch(e){await response.body?.cancel().catch(()=>{});throw e;}
      if(response.redirected||(response.url&&response.url!==url)||!response.ok){
        await response.body?.cancel().catch(()=>{});
        if(response.status===401||response.status===403)throw Error("校方未接受此课表授权；请核对批准范围。");
        if(response.status===429)throw Error("课表接口暂时限流；请稍后手动重试。");
        throw Error("交大课表读取失败，未向其他地址重试。");
      }
      let payload:unknown;
      try{payload=await readJson(response);}
      catch(e){verify();throw e;}
      verify();
      const lessons=parseJAccountLessons(payload,requestedTerm);
      return {source:"sjtu-jaccount",requestedTerm,readAt:new Date(this.clock()).toISOString(),lessons};
    }finally{if(this.running===controller)this.running=null;}
  }
}
