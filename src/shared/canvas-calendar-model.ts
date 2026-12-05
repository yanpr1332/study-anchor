import { dayOffset,validCivilDay } from "./planning-model";
import type { BusySlot,FixedEvent } from "./fixed-calendar-model";

/** Safe subset of Canvas calendar events. No HTML, location or token is stored. */
export interface CanvasCalendarEvent {
  id:number;
  courseId:number;
  title:string;
  startAt:string|null;
  endAt:string|null;
  allDayDate:string|null;
}
export interface CanvasCalendarSyncResult {
  created:number;
  changed:number;
  missing:number;
  skipped:number;
}
export interface CanvasCalendarFixedEvent extends Omit<FixedEvent,"source"|"details"> {
  source:"canvas";
  visible:boolean;
  missing:boolean;
  courseId:number;
  accountId:number;
  instanceOrigin:string;
  remoteId:number;
  lastSyncedAt:string;
  retentionExpiresAt:string|null;
  /** Only continuation segments need a separate persisted visibility identity. */
  visibilityId?:string;
}
function localDay(date:Date):string{
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),
    String(date.getDate()).padStart(2,"0")].join("-");
}
export function toLocalCanvasSlot(event:CanvasCalendarEvent):BusySlot|null{
  if(event.allDayDate){
    return validCivilDay(event.allDayDate)
      ? {day:event.allDayDate,startMinute:0,durationMinutes:1440}:null;
  }
  if(!event.startAt||!event.endAt)return null;
  const start=new Date(event.startAt),end=new Date(event.endAt);
  const realDuration=(end.getTime()-start.getTime())/60_000;
  if(!Number.isInteger(realDuration)||realDuration<15||realDuration>1440||
    start.getSeconds()!==0||end.getSeconds()!==0||
    start.getMilliseconds()!==0||end.getMilliseconds()!==0)return null;
  const day=localDay(start),endDay=localDay(end);
  if(!validCivilDay(day)||!validCivilDay(endDay))return null;
  const nextDay=endDay!==day;
  if(nextDay&&endDay!==dayOffset(day,1))return null;
  const startMinute=start.getHours()*60+start.getMinutes();
  const wallDuration=(nextDay?1440:0)+end.getHours()*60+end.getMinutes()-startMinute;
  // Retain one interval per remote ID; an exact civil-day projection cannot
  // represent an event whose elapsed minutes change with a DST clock jump.
  if(wallDuration!==realDuration)return null;
  return {day,startMinute,durationMinutes:wallDuration};
}

/** Project one cached interval into day-local display/planner slots. */
export function canvasCalendarSegments(event:CanvasCalendarFixedEvent):CanvasCalendarFixedEvent[]{
  const beforeMidnight=1440-event.startMinute;
  if(event.durationMinutes<=beforeMidnight)return [event];
  const nextDay=dayOffset(event.day,1);
  return [
    {...event,durationMinutes:beforeMidnight},
    {...event,day:nextDay,startMinute:0,durationMinutes:event.durationMinutes-beforeMidnight,
      id:event.id+":"+nextDay,visibilityId:event.id},
  ];
}

export type CalendarDisplayEvent=FixedEvent|CanvasCalendarFixedEvent;
