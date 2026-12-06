import {isSharedTaskForUser} from "../../shared/cloud-model";
import type { SharedTask } from "../../shared/cloud-model";
import { calendarWeekDays } from "./calendar-agenda";

export type TeamTaskCalendarScope = { kind:"team" } | { kind:"mine"; userId:string };

export function buildTeamTaskWeek(
  tasks: readonly SharedTask[], workspaceId:string, scope:TeamTaskCalendarScope, anchor:string,
) {
  const days=calendarWeekDays(anchor).map(day=>({day,tasks:[] as SharedTask[]}));
  const byDay=new Map(days.map(entry=>[entry.day,entry.tasks]));
  const seen=new Set<string>();
  let completed=0,total=0,undated=0;
  const dated:SharedTask[]=[];
  // This projection never consumes local calendar events or member availability.
  for(const task of tasks){
    if(task.workspace_id!==workspaceId||seen.has(task.id)||
      (scope.kind==="mine"&&!isSharedTaskForUser(task,scope.userId)))continue;
    seen.add(task.id);
    total++;
    if(task.completed)completed++;
    if(task.due_date===null)undated++;
    else if(byDay.has(task.due_date))dated.push(task);
  }
  // Same-day entries show unfinished first; ties stay deterministic across refresh.
  dated.sort((a,b)=>Number(a.completed)-Number(b.completed)||
    a.title.localeCompare(b.title,"zh-CN")||a.id.localeCompare(b.id));
  for(const task of dated)byDay.get(task.due_date!)?.push(task);
  return {days,total,completed,undated,weekTotal:dated.length};
}
