import {dayOffset,validCivilDay} from "./planning-model";
import {resolveIanaTime} from "./ics-timezone";
import {parseFixedDetails,validateFixedTitle,validateFixedSlot,type FixedEvent,type FixedEventDraft} from "./fixed-calendar-model";

const MAX_ICS_BYTES=512*1024;
const MAX_ICS_EVENTS=250;
const MAX_ICS_ALL_DAY_DAYS=14;

function decodeText(value:string):string{
  return value.replace(/\\([nN,;\\])/g,(_,x:string)=>x==="n"||x==="N"?"\n":x);
}
function encodeText(value:string):string{
  return value.replace(/\\/g,"\\\\").replace(/\n/g,"\\n").replace(/,/g,"\\,").replace(/;/g,"\\;");
}
function propertySeparator(line:string):number{
  let quoted=false;
  for(let i=0;i<line.length;i++){
    if(line[i]==='"')quoted=!quoted;
    if(line[i]===":"&&!quoted)return i;
  }
  return -1;
}
function localStamp(date:Date):{day:string;minute:number}{
  // Civil-day-only storage cannot distinguish the two occurrences of a fall-back clock hour.
  const deviceZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const resolved=resolveIanaTime(date.getFullYear(),date.getMonth()+1,date.getDate(),
    date.getHours(),date.getMinutes(),date.getSeconds(),deviceZone);
  if(resolved.getTime()!==date.getTime())throw Error("Ambiguous device-local ICS time");
  const day=[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),
    String(date.getDate()).padStart(2,"0")].join("-");
  return {day,minute:date.getHours()*60+date.getMinutes()};
}
function parseStamp(raw:string,property:string):{day:string;minute:number;allDay:boolean;instant:number|null}{
  const key=property.toUpperCase();
  const zone=/;TZID=([^;]+)$/i.exec(property)?.[1];
  const dateOnly=key==="DTSTART;VALUE=DATE"||key==="DTEND;VALUE=DATE";
  if(dateOnly){
    if(!/^\d{8}$/.test(raw))throw Error("Invalid all-day ICS date");
    const day=raw.slice(0,4)+"-"+raw.slice(4,6)+"-"+raw.slice(6,8);
    if(!validCivilDay(day))throw Error("Invalid all-day ICS date");
    return {day,minute:0,allDay:true,instant:null};
  }
  if(!/^(?:DTSTART|DTEND)(?:;TZID=[A-Za-z0-9_+./-]+)?$/i.test(property))
    throw Error("Unsupported ICS date parameters");
  const match=/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/.exec(raw);
  if(!match)throw Error("Unsupported ICS datetime format");
  const [,yyyy,mm,dd,hh,mi,ss,z]=match;
  const day=yyyy+"-"+mm+"-"+dd;
  if(!validCivilDay(day)||Number(hh)>23||Number(mi)>59||Number(ss)!==0)
    throw Error("Invalid ICS date/time");
  if(zone){
    if(z)throw Error("ICS TZID must not include a UTC suffix");
    const date=resolveIanaTime(Number(yyyy),Number(mm),Number(dd),Number(hh),Number(mi),0,zone);
    return {...localStamp(date),allDay:false,instant:date.getTime()};
  }
  if(z){
    const date=new Date(Date.UTC(Number(yyyy),Number(mm)-1,Number(dd),
      Number(hh),Number(mi),Number(ss)));
    const value=localStamp(date);
    return {...value,allDay:false,instant:date.getTime()};
  }
  const date=resolveIanaTime(Number(yyyy),Number(mm),Number(dd),Number(hh),
    Number(mi),0,Intl.DateTimeFormat().resolvedOptions().timeZone);
  return {day,minute:Number(hh)*60+Number(mi),allDay:false,instant:date.getTime()};
}
function getField(fields:Map<string,string>,base:string):[string,string]{
  const matches=[...fields].filter(([k])=>k===base||k.startsWith(base+";"));
  if(matches.length!==1)throw Error("ICS event needs exactly one "+base);
  return matches[0];
}
function optionalText(fields:Map<string,string>,base:string):string{
  const matches=[...fields].filter(([key])=>key===base||key.startsWith(base+";"));
  if(matches.length>1)throw Error("Duplicate ICS property "+base);
  // Never resolve ALTREP or vendor HTML; preserve only literal TEXT.
  return matches.length?decodeText(matches[0][1]):"";
}
function makeSlots(uid:string,title:string,sk:string,sv:string,ek:string,ev:string):FixedEventDraft[]{
  const a=parseStamp(sv,sk),b=parseStamp(ev,ek);
  if(a.allDay!==b.allDay)throw Error("ICS event must use matching DATE/DATE-TIME types");
  const startKind=a.allDay?"date":/;TZID=/i.test(sk)?"zone:"+sk.split("=").at(-1):
    sv.endsWith("Z")?"utc":"floating";
  const endKind=b.allDay?"date":/;TZID=/i.test(ek)?"zone:"+ek.split("=").at(-1):
    ev.endsWith("Z")?"utc":"floating";
  if(startKind!==endKind)throw Error("ICS DTSTART and DTEND must use the same time basis");
  const daySpan=Math.round((Date.parse(b.day+"T00:00:00Z")-
    Date.parse(a.day+"T00:00:00Z"))/86400000);
  const duration=daySpan*1440+b.minute-a.minute;
  if(a.allDay){
    if(daySpan<1||daySpan>MAX_ICS_ALL_DAY_DAYS)
      throw Error("All-day ICS events must span 1–14 days (exclusive DTEND)");
  }else if(daySpan<0||daySpan>1||duration<15||duration>1440){
    throw Error("Timed ICS events must be 15 minutes to 24 hours and span at most one midnight");
  }
  if(a.instant!==null&&b.instant!==null){
    const elapsed=b.instant-a.instant;
    // A source TZID clock can spring forward even when the target machine is UTC.
    const sourceWallMinutes=Math.round((Date.parse(rawDay(ev)+"T00:00:00Z")-
      Date.parse(rawDay(sv)+"T00:00:00Z"))/60_000)+
      (Number(ev.slice(9,11))*60+Number(ev.slice(11,13)))-
      (Number(sv.slice(9,11))*60+Number(sv.slice(11,13)));
    if(elapsed!==duration*60_000 ||
       (/;TZID=/i.test(sk)&&elapsed!==sourceWallMinutes*60_000))
      throw Error("ICS event crosses a daylight saving transition and cannot fit a civil time slot");
  }
  const rows:FixedEventDraft[]=[];
  let day=a.day,minute=a.minute,remaining=duration;
  while(remaining>0){
    const length=Math.min(remaining,1440-minute);
    if(length<15)throw Error("Each day of a cross-midnight ICS event must occupy at least 15 minutes");
    // Reserve a leading space for internal continuation IDs. Valid external
    // UIDs cannot contain a space, so they cannot shadow a continuation.
    const sourceUid=rows.length===0?uid:" "+rows.length.toString(16)+uid;
    if(sourceUid.length>180)throw Error("Cross-day ICS UID is too long");
    rows.push({...validateFixedSlot(day,minute,length),title,sourceUid});
    remaining-=length;
    if(remaining>0){day=dayOffset(day,1);minute=0;}
  }
  return rows.length>1?rows.map(row=>({...row,seriesKey:uid})):rows;
}
const weekdays:Record<string,number>={SU:0,MO:1,TU:2,WE:3,TH:4,FR:5,SA:6};
function shiftRawDate(raw:string,day:string):string{
  if(/^\d{8}$/.test(raw))return day.replace(/-/g,"");
  return day.replace(/-/g,"")+raw.slice(8);
}
function rawDay(raw:string):string{
  const day=raw.slice(0,4)+"-"+raw.slice(4,6)+"-"+raw.slice(6,8);
  if(!validCivilDay(day))throw Error("Invalid ICS recurrence start day");
  return day;
}
function recurrenceDates(property:"EXDATE"|"RDATE",lines:ReadonlyArray<[string,string]>,
  startKey:string,start:string):Set<string>{
  const dates=new Set<string>();
  const basis=startKey.slice("DTSTART".length).replace(/^;TZID=/i,";TZID=");
  for(const [key,value] of lines){
    const parameters=key.slice(property.length).replace(/^;TZID=/i,";TZID=");
    // Keep the rule in the DTSTART clock, before converting to the device clock.
    if(parameters!==basis)throw Error("ICS "+property+" must use the same time basis as DTSTART");
    for(const stamp of value.split(",")){
      const day=rawDay(stamp);
      if(stamp!==shiftRawDate(start,day))
        throw Error("ICS "+property+" must match the DTSTART clock time");
      dates.add(day);
      if(dates.size>MAX_ICS_EVENTS)throw Error("Too many ICS "+property+" dates");
    }
  }
  return dates;
}
/** RFC 5545: an inclusive UNTIL uses the DTSTART value type; TZID needs UTC. */
function recurrenceCutoff(until:string,startKey:string,start:string):{day:string;includes:(stamp:string)=>boolean}{
  const zone=/;TZID=([^;]+)$/i.exec(startKey)?.[1];
  const allDay=startKey.toUpperCase()==="DTSTART;VALUE=DATE";
  if(allDay){
    if(!/^\d{8}$/.test(until))throw Error("ICS UNTIL must use DATE for an all-day recurrence");
    return {day:rawDay(until),includes:stamp=>stamp<=until};
  }
  const stamp=/^(\d{8})T([01]\d|2[0-3])([0-5]\d)([0-5]\d)(Z?)$/.exec(until);
  if(!stamp||Boolean(stamp[5])!==Boolean(zone||start.endsWith("Z")))
    throw Error("ICS UNTIL must use UTC for a zoned recurrence or match a floating DTSTART");
  const day=rawDay(until);
  if(!zone)return {day,includes:stamp=>stamp<=until};
  const [,,hour,minute,second]=stamp;
  const utc=new Date(day+"T"+hour+":"+minute+":"+second+"Z");
  // Bound by the source calendar's date, then compare exact instants on
  // that date so an offset change cannot move the inclusive boundary.
  const format=new Intl.DateTimeFormat("en-US",{timeZone:zone,calendar:"iso8601",
    numberingSystem:"latn",year:"numeric",month:"2-digit",day:"2-digit"});
  const fields=Object.fromEntries(format.formatToParts(utc).map(part=>[part.type,part.value]));
  const sourceDay=[fields.year.padStart(4,"0"),fields.month,fields.day].join("-");
  if(!validCivilDay(sourceDay))throw Error("Invalid source date for ICS UNTIL");
  return {day:sourceDay,includes:next=>{
    const date=rawDay(next);
    if(date!==sourceDay)return date<sourceDay;
    const local=resolveIanaTime(Number(next.slice(0,4)),Number(next.slice(4,6)),Number(next.slice(6,8)),
      Number(next.slice(9,11)),Number(next.slice(11,13)),0,zone);
    return local.getTime()<=utc.getTime();
  }};
}
type ICSEventComponent={
  fields:Map<string,string>;
  exclusions:ReadonlyArray<[string,string]>;
  additions:ReadonlyArray<[string,string]>;
};
function hasField(fields:Map<string,string>,base:string):boolean{
  return [...fields.keys()].some(key=>key===base||key.startsWith(base+";"));
}
function calendarBasis(key:string,value:string):string{
  const semicolon=key.indexOf(";");
  const raw=semicolon<0?"":key.slice(semicolon);
  const parameters=/^;VALUE=DATE$/i.test(raw)?";VALUE=DATE":raw.replace(/^;TZID=/i,";TZID=");
  return JSON.stringify([parameters,value.endsWith("Z")]);
}
function addEventMetadata(rows:FixedEventDraft[],fields:Map<string,string>,fallback?:Map<string,string>){
  const from=(name:string)=>fallback&&!hasField(fields,name)?fallback:fields;
  const title=validateFixedTitle(decodeText(getField(from("SUMMARY"),"SUMMARY")[1]));
  const details=parseFixedDetails({
    location:optionalText(from("LOCATION"),"LOCATION"),notes:optionalText(from("DESCRIPTION"),"DESCRIPTION"),
  });
  return rows.map(row=>details.location||details.notes?{...row,title,details}:{...row,title});
}
function exceptionStatus(fields:Map<string,string>):string|undefined{
  if(!hasField(fields,"STATUS"))return undefined;
  const [key,value]=getField(fields,"STATUS"),status=value.toUpperCase();
  if(key!=="STATUS"||!["TENTATIVE","CONFIRMED","CANCELLED"].includes(status))
    throw Error("Unsupported ICS exception STATUS");
  return status;
}
function parseEvent(component:ICSEventComponent,exceptions:ReadonlyArray<ICSEventComponent>):FixedEventDraft[]{
  const {fields,exclusions,additions}=component;
  for(const key of fields.keys()){
    const name=key.split(";")[0];
    if(name==="DURATION")throw Error("Unsupported ICS recurrence exception or duration");
    if(name==="RRULE"&&key!=="RRULE")throw Error("Unsupported ICS RRULE parameters");
  }
  const uid=getField(fields,"UID")[1];
  const title=validateFixedTitle(decodeText(getField(fields,"SUMMARY")[1]));
  // Validate master metadata even when every occurrence is cancelled or excluded.
  const addDetails=(rows:FixedEventDraft[])=>addEventMetadata(rows,fields);
  addDetails([]);
  const [sk,sv]=getField(fields,"DTSTART"),[ek,ev]=getField(fields,"DTEND");
  const recurrence=fields.get("RRULE");
  if(!recurrence){
    if(exceptions.length)throw Error("ICS RECURRENCE-ID requires a finite daily or weekly master");
    if(exclusions.length||additions.length)throw Error("ICS EXDATE/RDATE requires a finite daily or weekly RRULE");
    return addDetails(makeSlots(uid,title,sk,sv,ek,ev));
  }
  if(exceptions.length&&exceptionStatus(fields)==="CANCELLED")
    throw Error("ICS recurrence exception cannot belong to a cancelled master");
  const excluded=recurrenceDates("EXDATE",exclusions,sk,sv);
  const dates=recurrenceDates("RDATE",additions,sk,sv);
  makeSlots(uid,title,sk,sv,ek,ev); // Validate the template even when DTSTART is excluded.
  // Explicit finite daily or weekly recurrence. Unknown rules fail the whole import.
  if(uid.length>168)throw Error("Recurring ICS UID is too long");
  const fieldsRule=recurrence.toUpperCase().split(";");
  const rule=new Map<string,string>();
  for(const part of fieldsRule){
    const kv=/^([A-Z]+)=([A-Z0-9,]+)$/.exec(part);
    if(!kv||rule.has(kv[1]))throw Error("Unsupported ICS recurrence rule");
    rule.set(kv[1],kv[2]);
  }
  const frequency=rule.get("FREQ");
  if([...rule.keys()].some(key=>!["FREQ","COUNT","UNTIL","INTERVAL","BYDAY"].includes(key))||
    (frequency!=="DAILY"&&frequency!=="WEEKLY"))throw Error("Unsupported ICS recurrence rule");
  const countRaw=rule.get("COUNT"),until=rule.get("UNTIL");
  if((countRaw===undefined)===(until===undefined))
    throw Error("ICS recurrence requires exactly one COUNT or UNTIL");
  const intervalRaw=rule.get("INTERVAL")??"1";
  const integer=/^\d+$/;
  if((countRaw!==undefined&&!integer.test(countRaw))||!integer.test(intervalRaw))
    throw Error("ICS COUNT and INTERVAL must be positive integers");
  const count=countRaw===undefined?null:Number(countRaw);
  const interval=Number(intervalRaw);
  if((count!==null&&(!Number.isSafeInteger(count)||count<1||count>MAX_ICS_EVENTS))||
    !Number.isSafeInteger(interval)||interval<1||interval>8)
    throw Error("ICS recurrence requires COUNT (1–250) or UNTIL, interval 1–8");
  const initial=rawDay(sv),endOrigin=rawDay(ev);
  const horizon=dayOffset(initial,730);
  if([...dates].some(date=>date<initial||date>horizon))
    throw Error("ICS RDATE must be within the two-year import window from DTSTART");
  const cutoff=until===undefined?null:recurrenceCutoff(until,sk,sv);
  if(cutoff!==null&&!cutoff.includes(sv))throw Error("ICS UNTIL is earlier than DTSTART");
  if(cutoff!==null&&cutoff.day>horizon)
    throw Error("ICS recurring series exceeds a two-year import window");
  const originalWeekday=new Date(initial+"T00:00:00Z").getUTCDay();
  const rawByDay=rule.get("BYDAY");
  const days=rawByDay!==undefined?rawByDay.split(","):
    frequency==="DAILY"?Object.keys(weekdays):Object.keys(weekdays).filter(x=>weekdays[x]===originalWeekday);
  if(new Set(days).size!==days.length||days.some(d=>!(d in weekdays))||
    !days.some(d=>weekdays[d]===originalWeekday))throw Error("Invalid ICS BYDAY for DTSTART");
  const eventDays=new Set(days.map(d=>weekdays[d]));
  const startWeekOffset=(originalWeekday+6)%7; // ISO Monday week anchor.
  const rawEndOffset=Math.round((Date.parse(endOrigin+"T00:00:00Z")-
    Date.parse(initial+"T00:00:00Z"))/86400000);
  let occurrences=0;
  for(let delta=0;delta<=730&&(count===null||occurrences<count);delta++){
    const date=dayOffset(initial,delta),weekday=new Date(date+"T00:00:00Z").getUTCDay();
    const period=frequency==="DAILY"?delta:Math.floor((delta+startWeekOffset)/7);
    if(period%interval!==0||!eventDays.has(weekday))continue;
    const futureStart=shiftRawDate(sv,date);
    if(cutoff!==null&&!cutoff.includes(futureStart))break;
    occurrences++; // COUNT limits RRULE only. RDATE can extend its set.
    dates.add(date);
    if(dates.size>MAX_ICS_EVENTS)throw Error("Too many ICS events (maximum 250 per series before exclusions)");
  }
  if(count!==null&&occurrences!==count)throw Error("ICS recurring series exceeds a two-year import window");
  // RFC 5545 recurrence set: the union is deduplicated, then EXDATE wins.
  for(const date of excluded){
    if(!dates.delete(date))throw Error("ICS EXDATE does not match an occurrence in the finite daily or weekly series");
  }
  const byOriginalDate=new Map<string,Map<string,string>>();
  for(const {fields:override,exclusions:omit,additions:include} of exceptions){
    if(omit.length||include.length||hasField(override,"RRULE")||hasField(override,"DURATION"))
      throw Error("Unsupported ICS recurrence exception: nested recurrence or duration");
    const [key,stamp]=getField(override,"RECURRENCE-ID");
    const date=rawDay(stamp);
    // Match the original start in the source clock (not the moved date or device date).
    // This also rejects RANGE, arbitrary parameters and mixed value types / clock bases.
    if(calendarBasis(key,stamp)!==calendarBasis(sk,sv)||stamp!==shiftRawDate(sv,date))
      throw Error("Unsupported ICS recurrence exception: RECURRENCE-ID must match the original DTSTART clock; RANGE is not supported");
    if(!dates.has(date)||byOriginalDate.has(date))
      throw Error("ICS RECURRENCE-ID is duplicate or does not match an existing occurrence");
    byOriginalDate.set(date,override);
  }
  const slots:FixedEventDraft[]=[];
  for(const date of [...dates].sort()){
    const sourceUid=uid+"#"+date.replace(/-/g,"");
    const override=byOriginalDate.get(date);
    if(override&&exceptionStatus(override)==="CANCELLED")continue;
    let rows:FixedEventDraft[];
    if(override){
      const [newStart,start]=getField(override,"DTSTART"),[newEnd,end]=getField(override,"DTEND");
      if(calendarBasis(newStart,start)!==calendarBasis(sk,sv))
        throw Error("ICS rescheduled DTSTART must use the original time basis");
      const moved=rawDay(start);
      if(moved<dayOffset(initial,-730)||moved>horizon)
        throw Error("ICS rescheduled DTSTART is outside the two-year import window");
      rows=addEventMetadata(makeSlots(sourceUid,title,newStart,start,newEnd,end),override,fields);
    }else{
      const futureEnd=dayOffset(date,rawEndOffset);
      rows=addDetails(makeSlots(sourceUid,title,sk,shiftRawDate(sv,date),ek,shiftRawDate(ev,futureEnd)));
    }
    slots.push(...rows.map(row=>({...row,seriesKey:uid,...(override?{icsReplacementOf:sourceUid}:{})})));
    if(slots.length>MAX_ICS_EVENTS)throw Error("Too many ICS events (maximum 250 day slots)");
  }
  return slots;
}

/** All-or-nothing preview of bounded daily/weekly recurrences and their single-instance exceptions. */
export function parseICS(text:string):FixedEventDraft[]{
  if(typeof text!=="string"||new TextEncoder().encode(text).byteLength>MAX_ICS_BYTES||
     /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))
    throw Error("Invalid or oversized ICS file (512 KiB limit)");
  const normalized=text.replace(/\r\n/g,"\n").replace(/\r/g,"\n");
  const lines:string[]=[];
  for(const line of normalized.split("\n")){
    if(/^[ \t]/.test(line) && lines.length)lines[lines.length-1]+=line.slice(1);
    else lines.push(line);
  }
  if(lines.some(line=>line.length>4096))throw Error("ICS property exceeds safety limits");
  if(lines[0]?.trim()!=="BEGIN:VCALENDAR"||!lines.includes("END:VCALENDAR"))
    throw Error("Not a valid ICS VCALENDAR");
  const result:FixedEventDraft[]=[];
  let fields:Map<string,string>|null=null;
  const groups=new Map<string,{master?:ICSEventComponent;exceptions:ICSEventComponent[]}>();
  const masterOrder:string[]=[];
  let componentCount=0;
  let exclusions:Array<[string,string]>=[],additions:Array<[string,string]>=[];
  let inTimezone=false;
  let ended=false;
  for(let i=1;i<lines.length;i++){
    const line=lines[i];
    if(!line)continue;
    if(ended)throw Error("Unexpected ICS content after VCALENDAR");
    if(inTimezone){
      if(line==="END:VTIMEZONE")inTimezone=false;
      continue;
    }
    if(line==="BEGIN:VTIMEZONE"&&!fields){inTimezone=true;continue;}
    if(line==="BEGIN:VEVENT"){
      if(fields)throw Error("Nested ICS event");
      fields=new Map();exclusions=[];additions=[];continue;
    }
    if(line==="END:VEVENT"){
      if(!fields)throw Error("Unexpected ICS end event");
      const uid=getField(fields,"UID")[1];
      if(!uid||uid.length>180||/[^\x21-\x7e]/.test(uid))throw Error("Invalid ICS UID");
      if(++componentCount>2*MAX_ICS_EVENTS)throw Error("Too many ICS event components");
      const group=groups.get(uid)??{exceptions:[]};
      const component={fields,exclusions,additions};
      if(hasField(fields,"RECURRENCE-ID"))group.exceptions.push(component);
      else{
        if(group.master)throw Error("Duplicate ICS UID in import file");
        group.master=component;
        masterOrder.push(uid);
      }
      groups.set(uid,group);
      fields=null;continue;
    }
    if(line==="END:VCALENDAR"){
      if(fields||inTimezone)throw Error("Unclosed ICS component");
      ended=true;continue;
    }
    if(line.startsWith("BEGIN:")||line.startsWith("END:"))
      throw Error("ICS component is not supported (VEVENT only)");
    const sep=propertySeparator(line);
    if(sep<1)throw Error("Malformed ICS property");
    if(fields){
      const key=line.slice(0,sep).replace(/^[^;]+/,name=>name.toUpperCase()),value=line.slice(sep+1);
      const property=key.split(";",1)[0];
      if(property==="EXDATE"||property==="RDATE"){
        const list=property==="EXDATE"?exclusions:additions;
        list.push([key,value]);
        if(list.length>MAX_ICS_EVENTS)throw Error("Too many ICS "+property+" properties");
        continue;
      }
      if(fields.has(key))throw Error("Duplicate ICS property "+key);
      fields.set(key,value);
    }
  }
  if(!ended||fields||inTimezone)throw Error("No valid ICS events");
  if(masterOrder.length!==groups.size)throw Error("ICS RECURRENCE-ID is missing its same-UID master event");
  for(const uid of masterOrder){
    const {master,exceptions}=groups.get(uid)!;
    result.push(...parseEvent(master!,exceptions));
    if(result.length>MAX_ICS_EVENTS)throw Error("Too many ICS events (maximum 250)");
  }
  if(!result.length)throw Error("No valid ICS events");
  if(new Set(result.map(x=>x.sourceUid)).size!==result.length)
    throw Error("Duplicate ICS UID in import file");
  return result;
}
function formatDate(day:string):string{return day.replace(/-/g,"");}
function formatMinute(minute:number):string{
  return String(Math.floor(minute/60)).padStart(2,"0")+
    String(minute%60).padStart(2,"0")+"00";
}
const exportUid=(event:FixedEvent)=>event.id+"@ate.local";
const originKey=(seriesId:string,uid:string)=>JSON.stringify([seriesId,uid]);
function continuation(event:FixedEvent):{seriesId:string;uid:string;index:number}|null{
  if(event.source!=="ics"||!event.seriesId?.startsWith("ics:")||!event.sourceUid)return null;
  // makeSlots reserves a single hex index (at most 13 continuations).
  const m=/^ ([1-9a-d])([!-~]+)$/u.exec(event.sourceUid);
  if(!m)return null;
  return {seriesId:event.seriesId,uid:m[2],index:Number.parseInt(m[1],16)};
}
function originalStarts(events:ReadonlyArray<FixedEvent>):Map<string,FixedEvent>{
  const heads=new Map<string,FixedEvent>();
  for(const event of events)
    if(event.source==="ics"&&event.seriesId?.startsWith("ics:")&&event.sourceUid&&/^[!-~]+$/u.test(event.sourceUid))
      heads.set(originKey(event.seriesId,event.sourceUid),event);
  return heads;
}

/** Recognize re-imported self exports without exposing original external UIDs. */
export function localICSContinuationAliases(events:ReadonlyArray<FixedEvent>):string[]{
  const heads=originalStarts(events),aliases:string[]=[];
  for(const event of events){
    const part=continuation(event);
    const first=part?heads.get(originKey(part.seriesId,part.uid)):null;
    if(first&&part)aliases.push(" "+part.index.toString(16)+exportUid(first));
  }
  return aliases;
}

type ExportOccurrence={event:FixedEvent;ending:FixedEvent;allDay:boolean};
function exportOccurrences(events:ReadonlyArray<FixedEvent>):ExportOccurrence[]{
  const heads=originalStarts(events),parts=new Map<string,Array<{event:FixedEvent;index:number}>>();
  for(const event of events){
    validateFixedSlot(event.day,event.startMinute,event.durationMinutes);
    const part=continuation(event);
    if(!part)continue;
    const key=originKey(part.seriesId,part.uid);
    if(!heads.has(key))continue;
    const group=parts.get(key)??[];
    group.push({event,index:part.index});parts.set(key,group);
  }
  const grouped=new Map<string,ExportOccurrence>(),consumed=new Set<string>();
  for(const [key,group] of parts){
    const first=heads.get(key)!;
    group.sort((a,b)=>a.index-b.index);
    const slices=[first,...group.map(x=>x.event)],ending=slices.at(-1)!;
    const detailsKey=(x:FixedEvent)=>JSON.stringify([x.details?.location??"",x.details?.notes??""]);
    if(!group.every(({event,index},i)=>index===i+1&&event.day===dayOffset(first.day,index)&&
      event.startMinute===0&&event.title===first.title&&detailsKey(event)===detailsKey(first)))continue;
    const allDay=slices.every(x=>x.startMinute===0&&x.durationMinutes===1440);
    const timed=slices.length===2&&first.startMinute>0&&first.startMinute+first.durationMinutes===1440&&
      first.durationMinutes+ending.durationMinutes<=1440;
    if(!allDay&&!timed)continue;
    grouped.set(first.id,{event:first,ending,allDay});
    for(const slice of slices.slice(1))consumed.add(slice.id);
  }
  return events.flatMap(event=>consumed.has(event.id)?[]:[grouped.get(event.id)??{
    event,ending:event,allDay:event.startMinute===0&&event.durationMinutes===1440,
  }]);
}

/** Deterministic local floating-time ICS; no remote account data or HTML. */
export function exportICS(events:ReadonlyArray<FixedEvent>,includeDetails=false):string{
  if(events.length>5000)throw Error("Too many calendar events to export");
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Agent-to-Entrepreneurship//Local Calendar//EN","CALSCALE:GREGORIAN"];
  const stamp=new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
  for(const {event,ending,allDay} of exportOccurrences(events)){
    lines.push("BEGIN:VEVENT","UID:"+exportUid(event),"DTSTAMP:"+stamp,
      "SUMMARY:"+encodeText(validateFixedTitle(event.title)));
    if(includeDetails&&event.details){
      const details=parseFixedDetails(event.details);
      if(details.location)lines.push("LOCATION:"+encodeText(details.location));
      if(details.notes)lines.push("DESCRIPTION:"+encodeText(details.notes));
    }
    if(allDay){
      lines.push("DTSTART;VALUE=DATE:"+formatDate(event.day),
        "DTEND;VALUE=DATE:"+formatDate(dayOffset(ending.day,1)));
    }else{
      const end=ending.startMinute+ending.durationMinutes;
      lines.push("DTSTART:"+formatDate(event.day)+"T"+formatMinute(event.startMinute),
        "DTEND:"+formatDate(end===1440?dayOffset(ending.day,1):ending.day)+"T"+formatMinute(end===1440?0:end));
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  const folded:string[]=[];
  for(const line of lines){
    let current="";
    for(const char of line){
      const bytes=new TextEncoder().encode(char).byteLength;
      if(new TextEncoder().encode(current).byteLength+bytes>75){
        folded.push(current);current=" "+char;
      }else current+=char;
    }
    folded.push(current);
  }
  return folded.join("\r\n")+"\r\n";
}
