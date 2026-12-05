/** Personal reminders stay on this device and require a precise local deadline. */
export const TASK_REMINDER_MINUTES=[15,30,60,1440] as const;
export const MAX_TASK_REMINDERS=3;

export function parseTaskReminderMinutes(raw:unknown):number[]{
  if(!Array.isArray(raw)||raw.length>MAX_TASK_REMINDERS||
    !Array.from(raw).every(value=>TASK_REMINDER_MINUTES.some(allowed=>allowed===value))||
    new Set(raw).size!==raw.length)throw Error("个人截止提醒时间无效，最多可选 3 项。");
  return [...raw].sort((a,b)=>a-b);
}

/** Reject a nonexistent DST minute instead of silently changing the hour.
 * Repeated times use the earlier occurrence, per JS local date construction. */
export function personalDeadlineInstant(day:string|null,minute:number|undefined):number|null{
  if(!day||!/^\d{4}-\d{2}-\d{2}$/u.test(day)||minute===undefined||
    !Number.isInteger(minute)||minute<0||minute>=1440)return null;
  const [y,m,d]=day.split("-").map(Number),h=Math.floor(minute/60),n=minute%60;
  const dt=new Date(day+"T"+String(h).padStart(2,"0")+":"+String(n).padStart(2,"0")+":00");
  return dt.getFullYear()===y&&dt.getMonth()===m-1&&dt.getDate()===d&&
    dt.getHours()===h&&dt.getMinutes()===n?dt.getTime():null;
}
