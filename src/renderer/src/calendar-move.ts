import {timesOverlap} from "../../shared/fixed-calendar-model";
import type {CalendarDisplayEvent} from "../../shared/canvas-calendar-model";
import type {CommittedBlockEditInput,PlanBlock,ScheduleSlot} from "../../shared/planning-model";

export interface CalendarMoveDraft {
  blockId:string;
  title:string;
  from:ScheduleSlot;
  to:ScheduleSlot;
}
export const scheduleSlot=({day,startMinute,durationMinutes}:ScheduleSlot):ScheduleSlot=>
  ({day,startMinute,durationMinutes});
export function makeCalendarMove(block:PlanBlock,day:string,dates:readonly string[]):CalendarMoveDraft|null{
  if(block.state!=="applied"||!dates.includes(day)||day===block.day)return null;
  const from=scheduleSlot(block);
  return {blockId:block.id,title:block.taskTitle,from,to:{...from,day}};
}
export function requestCalendarMove(move:CalendarMoveDraft,undo=false):CommittedBlockEditInput{
  return {blockId:move.blockId,...(undo?move.from:move.to),expected:undo?move.to:move.from};
}
/** Renderer preview only. Main rechecks current data before every write. */
export function calendarMoveIssue(move:CalendarMoveDraft,blocks:readonly PlanBlock[],
  events:readonly CalendarDisplayEvent[]):string|null{
  const current=blocks.find(block=>block.id===move.blockId&&block.state==="applied");
  if(!current||current.day!==move.from.day||current.startMinute!==move.from.startMinute||
    current.durationMinutes!==move.from.durationMinutes)
    return "这段学习时间已更改或删除。请取消后重新选择。";
  if(blocks.some(block=>block.state==="applied"&&block.id!==move.blockId&&timesOverlap(block,move.to))||
    events.some(event=>(event.source!=="canvas"||(event.visible&&!event.missing))&&timesOverlap(event,move.to)))
    return "目标时间与固定事项或已确认的学习时间重叠。请选择其他日期。";
  return null;
}
