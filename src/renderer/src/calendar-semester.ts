import type {LocalTask,FocusSession} from "../../shared/local-model";
import type {CalendarDisplayEvent} from "../../shared/canvas-calendar-model";
import {validCivilDay,type PlanBlock} from "../../shared/planning-model";
import {buildCalendarAgenda,shiftCalendarDay,startOfCalendarWeek} from "./calendar-agenda";

export const MAX_SEMESTER_WEEKS=27;
export type SemesterRange={start:string;weeks:number;custom:boolean};

function weekNumberBetween(from:string,to:string):number{
  const stamp=(day:string)=>{
    const [year,month,date]=day.split("-").map(Number);
    return Date.UTC(year,month-1,date);
  };
  return (stamp(to)-stamp(from))/(7*86_400_000);
}
function seasonalStart(year:number,month:"02"|"08"):string{
  return startOfCalendarWeek(`${year}-${month}-01`);
}
/** Suggested browsing window, not a claim about school-specific dates. */
export function suggestedSemester(day:string):SemesterRange{
  const year=Number(day.slice(0,4));
  const feb=seasonalStart(year,"02"),aug=seasonalStart(year,"08");
  const [start,next]=day<feb?[seasonalStart(year-1,"08"),feb]:
    day<aug?[feb,aug]:[aug,seasonalStart(year+1,"02")];
  return {start,weeks:weekNumberBetween(start,next),custom:false};
}
export function customSemester(start:unknown,weeks:unknown):SemesterRange|null{
  if(!validCivilDay(start)||Number(start.slice(0,4))<1900||Number(start.slice(0,4))>2199||
      typeof weeks!=="number"||!Number.isInteger(weeks)||weeks<1||weeks>MAX_SEMESTER_WEEKS)return null;
  return {start:startOfCalendarWeek(start),weeks,custom:true};
}
export function semesterEnd(range:SemesterRange):string{
  return shiftCalendarDay(range.start,range.weeks*7-1);
}
export function adjacentSemester(range:SemesterRange,direction:-1|1):SemesterRange{
  if(range.custom)return {...range,start:shiftCalendarDay(range.start,direction*range.weeks*7)};
  const day=direction===1?shiftCalendarDay(semesterEnd(range),1):shiftCalendarDay(range.start,-1);
  return suggestedSemester(day);
}
export function inSemester(range:SemesterRange,day:string):boolean{
  return day>=range.start&&day<=semesterEnd(range);
}
export function buildSemesterWeeks(range:SemesterRange,tasks:readonly LocalTask[],
  blocks:readonly PlanBlock[],events:readonly CalendarDisplayEvent[],sessions:readonly FocusSession[]){
  const days=Array.from({length:range.weeks*7},(_,i)=>shiftCalendarDay(range.start,i));
  const agenda=buildCalendarAgenda(days,tasks,blocks,events,sessions);
  return Array.from({length:range.weeks},(_,i)=>{
    const days=agenda.slice(i*7,(i+1)*7);
    const totals={fixed:0,canvas:0,study:0,focus:0,deadlines:0,conflicts:0};
    for(const day of days){
      totals.deadlines+=day.deadlines.length;
      for(const record of day.timed){
        totals[record.kind]++;
        if(record.conflict)totals.conflicts++;
      }
    }
    return {number:i+1,days,totals,start:days[0].day,end:days[6].day};
  });
}
