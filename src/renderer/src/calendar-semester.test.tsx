import {describe,expect,it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import type {FocusSession,LocalTask} from "../../shared/local-model";
import type {PlanBlock} from "../../shared/planning-model";
import type {CalendarDisplayEvent} from "../../shared/canvas-calendar-model";
import CalendarSemester from "./CalendarSemester";
import {adjacentSemester,buildSemesterWeeks,customSemester,inSemester,semesterEnd,suggestedSemester} from "./calendar-semester";

const day="2026-12-30";
const term=customSemester(day,2)!;
const task=(id:string,dueDate:string,visible=true):LocalTask=>({
  id,title:id,description:"",visible,completed:false,priority:"normal",dueDate,source:null,hiddenAt:null,
  retentionExpiresAt:null,createdAt:"2026-12-29T00:00:00Z",updatedAt:"2026-12-29T00:00:00Z",
});
const block={id:"study",taskTitle:"Individual study",day,startMinute:600,durationMinutes:80} as PlanBlock;
const fixed={id:"fixed",title:"Fixed lesson",day,startMinute:610,durationMinutes:45,source:"manual",
  sourceUid:null,seriesId:null,createdAt:"2026-12-29T00:00:00Z"} as const;
const canvas=(id:string,visible:boolean,missing:boolean):CalendarDisplayEvent=>({
  ...fixed,id,startMinute:820,source:"canvas",visible,missing,courseId:1,accountId:2,
  instanceOrigin:"https://lms.invalid",remoteId:3,lastSyncedAt:fixed.createdAt,retentionExpiresAt:null,
});
const focus:FocusSession={
  id:"focus",title:"Study",plannedMinutes:25,elapsedSeconds:1500,completed:true,points:0,
  startedAt:new Date(2027,0,3,23,45).toISOString(),endedAt:new Date(2027,0,4,0,10).toISOString(),timeSource:"recorded",
};
describe("CAL-01 semester window",()=>{
  it("aligns a custom date to Monday and advances by contiguous weeks across New Year",()=>{
    expect(term).toEqual({start:"2026-12-28",weeks:2,custom:true});
    expect(semesterEnd(term)).toBe("2027-01-10");
    expect(adjacentSemester(term,1)).toEqual({...term,start:"2027-01-11"});
    expect(adjacentSemester(term,-1)).toEqual({...term,start:"2026-12-14"});
    expect(inSemester(term,"2027-01-10")).toBe(true);
    expect(inSemester(term,"2027-01-11")).toBe(false);
  });
  it("suggests consecutive default date ranges with no overlap or missing civil days",()=>{
    for(const day of ["2026-01-01","2026-07-31","2026-08-01","2026-08-04","2028-02-29"]){
      const selected=suggestedSemester(day);
      const next=adjacentSemester(selected,1);
      expect(inSemester(selected,day)).toBe(true);
      expect(inSemester(selected,next.start)).toBe(false);
      expect(adjacentSemester(next,-1)).toEqual(selected);
      expect(selected.weeks).toBeGreaterThanOrEqual(25);
      expect(selected.weeks).toBeLessThanOrEqual(27);
    }
  });
  it("rejects malformed, unsupported and out-of-range inputs",()=>{
    for(const invalid of ["2027-02-29","","2027-1-1","1899-12-31","2200-01-01",null])
      expect(customSemester(invalid,16)).toBeNull();
    for(const invalid of [null,0,2.5,28,"12",Infinity])
      expect(customSemester(day,invalid)).toBeNull();
    expect(customSemester("2028-02-29",27)?.start).toBe("2028-02-28");
  });
  it("groups real date-specific instances, visibility, conflicts and cross-midnight focus by week",()=>{
    const weeks=buildSemesterWeeks(term,[task("due",day),task("hidden",day,false),
      task("next","2027-01-11")],[block],[fixed,canvas("on",true,false),canvas("hidden",false,false),canvas("missing",true,true)],[focus]);
    expect(weeks.map(w=>[w.number,w.start,w.end])).toEqual([[1,"2026-12-28","2027-01-03"],[2,"2027-01-04","2027-01-10"]]);
    expect(weeks[0].totals).toEqual({fixed:1,canvas:1,study:1,focus:1,deadlines:1,conflicts:2});
    expect(weeks[1].totals).toEqual({fixed:0,canvas:0,study:0,focus:1,deadlines:0,conflicts:0});
    expect(weeks[0].days[6].timed.map(item=>item.durationMinutes)).toEqual([15]);
    expect(weeks[1].days[0].timed.map(item=>item.durationMinutes)).toEqual([10]);
  });
  it("renders parity, today, useful totals and accessible week/day controls",()=>{
    const html=renderToStaticMarkup(<CalendarSemester range={term} today={day} selectedDay={day}
      tasks={[task("due",day)]} blocks={[block]} events={[fixed]} sessions={[]}
      onChangeRange={()=>{}} onReset={()=>{}} onOpenWeek={()=>{}} onOpenDay={()=>{}}/>);
    for(const text of ["第 1 周 · 单周","第 2 周 · 双周","查看第 1 周日程","截止任务 1",
      "自定义学期范围","恢复默认范围",'aria-current="date"'])expect(html).toContain(text);
    expect(html).not.toContain("Individual study");
  });
});
