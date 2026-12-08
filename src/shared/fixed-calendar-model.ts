import { dayOffset,validCivilDay } from "./planning-model";

export const CALENDAR_DB_SCHEMA_VERSION=9;
export const MAX_FIXED_DELETE_BATCHES=20;
export interface DeletedFixedEventBatch {
  id:string;title:string;deletedAt:string;count:number;firstDay:string;lastDay:string;
}
export const FIXED_LOCATION_LIMIT=160;
export const FIXED_NOTES_LIMIT=2000;
export interface FixedEventDetails {location:string;notes:string}
export interface FixedEvent {
  id:string;
  sourceUid:string|null;
  seriesId:string|null;
  title:string;
  day:string;
  startMinute:number;
  durationMinutes:number;
  source:"manual"|"ics";
  createdAt:string;
  details?:FixedEventDetails;
  /** Only on local display copies; never included in personal sync or ICS. */
  reminderMinutes?:number[];
}
export type FixedEventDraft=Pick<FixedEvent,"title"|"day"|"startMinute"|"durationMinutes"> & {
  sourceUid:string|null;
  seriesKey?:string|null;
  details?:FixedEventDetails;
  /** Main-owned ICS preview marker; never stored on the event. */
  icsReplacementOf?:string;
};
export const MAX_FIXED_TERM_WEEKS=27;
export const FIXED_RECURRENCE_PATTERNS=["weekly","odd","even"] as const;
export type FixedRecurrencePattern=(typeof FIXED_RECURRENCE_PATTERNS)[number];
export interface FixedRecurrence {
  firstWeek:number;
  pattern:FixedRecurrencePattern;
  skipDates:string[];
}
export interface CreateFixedEventInput {
  title:string;
  day:string;
  startMinute:number;
  durationMinutes:number;
  weeks:number;
  recurrence?:FixedRecurrence;
  details?:FixedEventDetails;
}
export interface EditFixedEventInput {id:string;title:string;day:string;startMinute:number;durationMinutes:number;details?:FixedEventDetails;}
/** Series updates operate only on manually created recurring courses. */
export type EditFixedSeriesInput =
  | (Omit<EditFixedEventInput,"details"> & {scope:"future"|"all"})
  | (Omit<EditFixedEventInput,"details"> & {scope:"range";rangeStartId:string;rangeEndId:string});
export interface BusySlot {day:string;startMinute:number;durationMinutes:number}
export interface ICSPreview {
  approvalId:string;
  expiresAt:string;
  filename:string;
  events:FixedEventDraft[];
}
export interface ICSImportResult {added:number;alreadyPresent:number}
export interface ICSExportResult {saved:boolean;eventCount:number}

export function validateFixedTitle(title:unknown):string{
  if(typeof title!=="string"||!title.trim()||title.length>120||
     /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(title))
    throw Error("Calendar title must contain 1–120 safe characters");
  return title.trim();
}
export function validateFixedSlot(day:unknown,startMinute:unknown,durationMinutes:unknown):BusySlot{
  if(!validCivilDay(day)||!Number.isSafeInteger(startMinute)||!Number.isSafeInteger(durationMinutes)||
     (startMinute as number)<0||(startMinute as number)>=1440||
     (durationMinutes as number)<15||(durationMinutes as number)>1440||
     (startMinute as number)+(durationMinutes as number)>1440)
    throw Error("Calendar event must fit inside one valid local day");
  return {day,startMinute:startMinute as number,durationMinutes:durationMinutes as number};
}
/** Expand calendar weeks, not occurrence count; parity is relative to the
 * explicitly supplied academic week. Use civil-date math across DST and years. */
export function fixedRecurrenceDates(day:string,weeks:number,firstWeek=1,
  pattern:FixedRecurrencePattern="weekly"):{day:string;week:number}[]{
  if(!validCivilDay(day)||!Number.isSafeInteger(weeks)||!Number.isSafeInteger(firstWeek)||
    weeks<1||firstWeek<1||firstWeek+weeks-1>MAX_FIXED_TERM_WEEKS||
    !FIXED_RECURRENCE_PATTERNS.some(value=>value===pattern))
    throw Error("Invalid fixed event week range or pattern");
  const slots=Array.from({length:weeks},(_,index)=>({day:dayOffset(day,index*7),week:firstWeek+index}));
  if(slots.some(slot=>!validCivilDay(slot.day)))throw Error("Invalid fixed event date range");
  return slots.filter(slot=>pattern==="weekly"||slot.week%2===(pattern==="odd"?1:0));
}
export function parseFixedDetails(raw:unknown):FixedEventDetails{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid calendar details");
  const input=raw as Record<string,unknown>;
  if(Object.keys(input).sort().join(",")!=="location,notes"||
    typeof input.location!=="string"||typeof input.notes!=="string"||
    input.location.length>FIXED_LOCATION_LIMIT||input.notes.length>FIXED_NOTES_LIMIT||
    /[\x00-\x1f\x7f]/u.test(input.location)||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(input.notes))
    throw Error("Invalid calendar location or notes");
  return {location:input.location.trim(),notes:input.notes.replace(/\r\n?/g,"\n").trim()};
}

export function parseCreateFixedEvent(input:unknown):CreateFixedEventInput{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid fixed event");
  const x=input as Record<string,unknown>;
  const fields=Object.keys(x).filter(key=>key!=="details").sort().join(",");
  const legacy=fields==="day,durationMinutes,startMinute,title,weeks";
  const rules=fields==="day,durationMinutes,recurrence,startMinute,title,weeks";
  if((!legacy&&!rules)||typeof x.weeks!=="number"||!Number.isSafeInteger(x.weeks)||
    x.weeks<1||x.weeks>(legacy?16:MAX_FIXED_TERM_WEEKS))throw Error("Invalid fixed event repetition");
  const slot=validateFixedSlot(x.day,x.startMinute,x.durationMinutes);
  const parsed={title:validateFixedTitle(x.title),...slot,weeks:x.weeks,
    ...(Object.hasOwn(x,"details")?{details:parseFixedDetails(x.details)}:{})};
  if(legacy)return parsed;
  if(!x.recurrence||typeof x.recurrence!=="object"||Array.isArray(x.recurrence))
    throw Error("Invalid fixed event recurrence");
  const r=x.recurrence as Record<string,unknown>;
  if(Object.keys(r).sort().join(",")!=="firstWeek,pattern,skipDates"||
    typeof r.firstWeek!=="number"||typeof r.pattern!=="string"||
    !FIXED_RECURRENCE_PATTERNS.some(pattern=>pattern===r.pattern)||
    !Array.isArray(r.skipDates)||r.skipDates.length>MAX_FIXED_TERM_WEEKS)
    throw Error("Invalid fixed event recurrence fields");
  const pattern=r.pattern as FixedRecurrencePattern;
  const candidates=fixedRecurrenceDates(slot.day,x.weeks,r.firstWeek,pattern);
  const skipDates=new Set<unknown>(r.skipDates);
  if(skipDates.size!==r.skipDates.length||
    [...skipDates].some(day=>!candidates.some(candidate=>candidate.day===day)))
    throw Error("Invalid fixed event exception dates");
  if(candidates.length===skipDates.size)throw Error("Fixed event recurrence has no occurrences");
  return {...parsed,recurrence:{firstWeek:r.firstWeek,pattern,
    skipDates:candidates.filter(candidate=>skipDates.has(candidate.day)).map(candidate=>candidate.day)}};
}
export function weeklyOccurrences(input:CreateFixedEventInput):FixedEventDraft[]{
  const recurrence=input.recurrence;
  const skips=new Set(recurrence?.skipDates??[]);
  return fixedRecurrenceDates(input.day,input.weeks,recurrence?.firstWeek,recurrence?.pattern)
    .filter(slot=>!skips.has(slot.day)).map(slot=>({
      title:input.title,day:slot.day,startMinute:input.startMinute,
      durationMinutes:input.durationMinutes,sourceUid:null,
    }));
}
export function parseEditFixedEvent(value:unknown):EditFixedEventInput{
  if(!value||typeof value!=="object"||Array.isArray(value))
    throw Error("Invalid calendar event edit");
  const x=value as Record<string,unknown>;
  if(Object.keys(x).filter(key=>key!=="details").sort().join(",")!=="day,durationMinutes,id,startMinute,title"||
    typeof x.id!=="string"||!/^[a-f0-9]{8}-[a-f0-9-]{27,}$/i.test(x.id))
    throw Error("Invalid calendar event edit");
  return {id:x.id,title:validateFixedTitle(x.title),
    ...validateFixedSlot(x.day,x.startMinute,x.durationMinutes),
    ...(Object.hasOwn(x,"details")?{details:parseFixedDetails(x.details)}:{})};
}
export function parseEditFixedSeries(value:unknown):EditFixedSeriesInput {
  if(!value||typeof value!=="object"||Array.isArray(value))
    throw Error("Invalid series edit");
  const x=value as Record<string,unknown>;
  const keys=Object.keys(x).sort().join(",");
  const baseKeys="day,durationMinutes,id,scope,startMinute,title";
  const rangeKeys="day,durationMinutes,id,rangeEndId,rangeStartId,scope,startMinute,title";
  if(x.scope!=="future"&&x.scope!=="all"&&x.scope!=="range")
    throw Error("Invalid series edit scope");
  if(keys!==(x.scope==="range"?rangeKeys:baseKeys))
    throw Error("Invalid series edit scope fields");
  const base=parseEditFixedEvent({
    id:x.id,title:x.title,day:x.day,startMinute:x.startMinute,
    durationMinutes:x.durationMinutes,
  });
  if(x.scope==="range") {
    const isId=(v:unknown)=>typeof v==="string" &&
      /^[a-f0-9]{8}-[a-f0-9-]{27,}$/i.test(v);
    if(!isId(x.rangeStartId)||!isId(x.rangeEndId))
      throw Error("Invalid recurring course range identifiers");
    return {...base,scope:"range",rangeStartId:x.rangeStartId as string,
      rangeEndId:x.rangeEndId as string};
  }
  return {...base,scope:x.scope};
}
export function timesOverlap(a:BusySlot,b:BusySlot):boolean {
  return a.day===b.day&&a.startMinute<b.startMinute+b.durationMinutes&&
    b.startMinute<a.startMinute+a.durationMinutes;
}
