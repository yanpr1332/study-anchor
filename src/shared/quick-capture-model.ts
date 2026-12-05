import {parseCreateTask,type CreateTaskInput,type LocalTask} from "./local-model";
import {parseCreateFixedEvent,type CreateFixedEventInput,type FixedEvent} from "./fixed-calendar-model";
import type {KnowledgeDocument} from "./knowledge-model";

export type LocalNoteEdit={id:string;expectedRevision:number;title:string;text:string};

export type QuickCaptureKind="task"|"event"|"note";
export type QuickCaptureInput=
  | ({kind:"task"}&CreateTaskInput)
  | ({kind:"event"}&Omit<CreateFixedEventInput,"weeks"|"recurrence"|"details">)
  | {kind:"note";title:string;text:string};
export type QuickCaptureResult=
  | {kind:"task";item:LocalTask}
  | {kind:"event";item:FixedEvent}
  | {kind:"note";item:Pick<KnowledgeDocument,"id"|"title"|"revision">};

export const QUICK_NOTE_MAX_BODY=12000;
const NOTE_SOURCE=/^study-anchor-note:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function isOwnedNoteSource(value:unknown):boolean{
  return typeof value==="string"&&NOTE_SOURCE.test(value);
}
export function parseQuickCapture(input:unknown):QuickCaptureInput{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid quick capture");
  const {kind,...data}=input as Record<string,unknown>;
  if(kind==="task")return {kind,...parseCreateTask(data)};
  if(kind==="event"){
    if(Object.keys(data).sort().join(",")!=="day,durationMinutes,startMinute,title")
      throw Error("Invalid quick capture event fields");
    const {weeks:_weeks,recurrence:_recurrence,details:_details,...event}=parseCreateFixedEvent({...data,weeks:1});
    return {kind,...event};
  }
  if(kind!=="note"||Object.keys(data).sort().join(",")!=="text,title"||
    typeof data.title!=="string"||!data.title.trim()||data.title.length>120||
    /[\x00-\x1f\x7f]/u.test(data.title)||typeof data.text!=="string"||
    !data.text.trim()||data.text.length>QUICK_NOTE_MAX_BODY||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(data.text))
    throw Error("Invalid quick capture note fields");
  return {kind,title:data.title.trim(),text:data.text.trim()};
}
export function quickCaptureMinute(value:string):number{
  const m=/^([01]\d|2[0-3]):([0-5]\d)$/u.exec(value);
  if(!m)throw Error("请输入有效的本地开始时间。");
  return Number(m[1])*60+Number(m[2]);
}
