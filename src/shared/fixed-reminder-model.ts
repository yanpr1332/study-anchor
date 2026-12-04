import {requireUuid} from "./cloud-model";
import {validateFixedSlot} from "./fixed-calendar-model";
import {minuteString} from "./planning-model";

export const FIXED_REMINDER_MINUTES=[5,10,15,30,60,120,1440] as const;
export const MAX_FIXED_REMINDERS=3;
export interface FixedReminderSettings {id:string;minutes:number[]}
export interface FixedReminderCandidate {id:string;title:string;day:string;startMinute:number;minutes:number}
export type FixedReminderState="upcoming"|"due"|"expired"|"unavailable";

export function parseFixedReminderSettings(input:unknown):FixedReminderSettings{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid reminder settings");
  const raw=input as Record<string,unknown>;
  if(Object.keys(raw).sort().join(",")!=="id,minutes"||!Array.isArray(raw.minutes)||
    raw.minutes.length>MAX_FIXED_REMINDERS||new Set(raw.minutes).size!==raw.minutes.length||
    !raw.minutes.every(value=>FIXED_REMINDER_MINUTES.some(allowed=>allowed===value)))
    throw Error("Invalid reminder minutes");
  return {id:requireUuid(raw.id),minutes:[...raw.minutes].sort((a,b)=>a-b)};
}
export function reminderLabel(minutes:number):string{
  return minutes===1440?"提前 24 小时":minutes>=60?"提前 "+(minutes/60)+" 小时":"提前 "+minutes+" 分钟";
}
/** A fixed event is a local civil date/time. In a DST gap, do not shift it to
 * another hour. For a repeated time, use the earlier instant (JS local-time rule). */
export function fixedReminderStart(day:string,startMinute:number):number|null{
  try{validateFixedSlot(day,startMinute,15);}
  catch{
    // An imported or edited value never crosses midnight; 15 minutes is the
    // shortest valid fixed occurrence.
    return null;
  }
  const date=new Date(day+"T"+minuteString(startMinute)+":00");
  const expected=day.split("-").map(Number);
  return Number.isFinite(date.getTime())&&date.getFullYear()===expected[0]&&
    date.getMonth()===expected[1]-1&&date.getDate()===expected[2]&&
    date.getHours()*60+date.getMinutes()===startMinute?date.getTime():null;
}
export function fixedReminderState(start:number|null,minutes:number,now:number):FixedReminderState{
  return start===null?"unavailable":now>=start?"expired":now>=start-minutes*60_000?"due":"upcoming";
}
