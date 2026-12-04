import {expect,it} from "vitest";
import type {PlanBlock} from "../../shared/planning-model";
import type {CanvasCalendarFixedEvent} from "../../shared/canvas-calendar-model";
import {calendarMoveIssue,makeCalendarMove,requestCalendarMove,scheduleSlot} from "./calendar-move";

const a:PlanBlock={id:"block",taskId:"task",taskTitle:"Math",taskUpdatedAt:"stamp",taskDueDate:"2026-12-08",
  day:"2026-12-01",startMinute:1080,durationMinutes:45,rationale:"Manual",state:"applied",batchId:null};
const dates=["2026-12-01","2026-12-02","2026-12-03"];
it("only previews a different displayed date for a confirmed block",()=>{
  for(const day of [dates[0],"2026-12-05","malformed"])expect(makeCalendarMove(a,day,dates)).toBeNull();
  expect(makeCalendarMove({...a,state:"proposed"},dates[1],dates)).toBeNull();
  const move=makeCalendarMove(a,dates[1],dates)!;
  expect(requestCalendarMove(move)).toEqual({blockId:a.id,...move.to,expected:scheduleSlot(a)});
  expect(requestCalendarMove(move,true)).toEqual({blockId:a.id,...move.from,expected:move.to});
  expect(move.to).toEqual({...scheduleSlot(a),day:dates[1]});
});
it("previews collisions without treating hidden or missing Canvas data as busy",()=>{
  const draft=makeCalendarMove(a,dates[1],dates)!;
  const canvas:CanvasCalendarFixedEvent={id:"canvas",title:"Campus item",day:dates[1],startMinute:1100,
    durationMinutes:25,source:"canvas",sourceUid:null,seriesId:null,createdAt:"stamp",visible:true,
    courseId:1,missing:false,accountId:1,instanceOrigin:"https://canvas.example.test",retentionExpiresAt:null,remoteId:2,lastSyncedAt:"stamp"};
  expect(calendarMoveIssue(draft,[a],[canvas])).toContain("重叠");
  expect(calendarMoveIssue(draft,[a],[{...canvas,visible:false}])).toBeNull();
  expect(calendarMoveIssue(draft,[a],[{...canvas,missing:true}])).toBeNull();
  expect(calendarMoveIssue(draft,[a,{...a,id:"other",day:dates[1]}],[])).toContain("重叠");
  expect(calendarMoveIssue(draft,[{...a,day:dates[2]}],[])).toContain("已更改");
  expect(calendarMoveIssue(draft,[],[])).toContain("已更改");
});
