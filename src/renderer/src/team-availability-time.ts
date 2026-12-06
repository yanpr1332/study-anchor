import {localDateKey} from "./calendar";
import {shiftCalendarDay} from "./calendar-agenda";

/** Interpret a typed wall time only when it maps to exactly one instant. */
export function sharedLocalInstant(day:string,time:string):string{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw Error("请填写有效日期和时间。");
  const wall=Date.parse(day+"T"+time+":00Z");
  if(!Number.isFinite(wall))throw Error("请填写有效日期和时间。");
  const offsets=new Set([-36,0,36].map(h=>new Date(wall+h*3600000).getTimezoneOffset()));
  const matches=[...offsets].map(m=>new Date(wall+m*60000)).filter(d=>
    localDateKey(d)===day&&String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")===time);
  if(matches.length!==1)throw Error("这个本地时间不存在或重复（时区切换），请选另一个时间。");
  return matches[0].toISOString();
}
export function sharedAvailabilityWindow(start:string,end:string){
  return {from:sharedLocalInstant(start,"00:00"),until:sharedLocalInstant(shiftCalendarDay(end,1),"00:00")};
}
