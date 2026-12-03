import {useMemo,useState,type FormEvent} from "react";
import type {FocusSession,LocalTask} from "../../shared/local-model";
import type {CalendarDisplayEvent} from "../../shared/canvas-calendar-model";
import type {PlanBlock} from "../../shared/planning-model";
import {formatDueDate} from "./calendar";
import {buildSemesterWeeks,customSemester,MAX_SEMESTER_WEEKS,type SemesterRange} from "./calendar-semester";
import "./calendar-semester.css";

export default function CalendarSemester({
  range,selectedDay,today,tasks,blocks,events,sessions,onChangeRange,onReset,onOpenWeek,onOpenDay,
}:{
  range:SemesterRange;selectedDay:string;today:string;
  tasks:readonly LocalTask[];blocks:readonly PlanBlock[];events:readonly CalendarDisplayEvent[];sessions:readonly FocusSession[];
  onChangeRange:(range:SemesterRange)=>void;onReset:()=>void;
  onOpenWeek:(day:string)=>void;onOpenDay:(day:string)=>void;
}){
  const weeks=useMemo(()=>buildSemesterWeeks(range,tasks,blocks,events,sessions),[range,tasks,blocks,events,sessions]);
  const [error,setError]=useState("");
  function apply(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const next=customSemester(form.get("start"),Number(form.get("weeks")));
    if(!next){setError("请输入 1900–2199 年间的有效日期，以及 1–27 之间的整数周数。");return;}
    setError("");onChangeRange(next);
  }
  return <section className="semester-view" aria-label="学期日历">
    <p>{range.custom?"自定义学期范围":"默认浏览范围，不是学校官方校历"}。以起始周的周一为第 1 周；可按学校校历调整日期和周数。</p>
    <form className="semester-range" key={range.start+"/"+range.weeks+"/"+range.custom} onSubmit={apply}
      aria-label="设置学期范围" onChange={()=>setError("")}>
      <label>学期起始日期<input type="date" name="start" defaultValue={range.start}
        min="1900-01-01" max="2199-12-31" required/></label>
      <label>周数<input type="number" name="weeks" defaultValue={range.weeks}
        min={1} max={MAX_SEMESTER_WEEKS} step={1} required/></label>
      <button type="submit" className="secondary-button">应用范围</button>
      {range.custom&&<button type="button" className="text-button" onClick={()=>{setError("");onReset();}}>恢复默认范围</button>}
    </form>
    {error&&<p role="alert">{error}</p>}
    <div className="semester-weeks">
      {weeks.map(week=>{
        const {fixed,canvas,study,focus,deadlines,conflicts}=week.totals;
        return <article key={week.start} className="semester-week"
          data-current-week={today>=week.start&&today<=week.end?true:undefined}>
          <header>
            <div><h3>第 {week.number} 周 · {week.number%2?"单周":"双周"}</h3>
              <p>{week.start} 至 {week.end}{today>=week.start&&today<=week.end?" · 本周":""}</p></div>
            <button type="button" className="small-button"
              aria-label={`查看第 ${week.number} 周日程`}
              onClick={()=>onOpenWeek(selectedDay>=week.start&&selectedDay<=week.end?selectedDay:week.start)}>查看周日程</button>
          </header>
          <p>固定事项 {fixed} · Canvas {canvas} · 学习计划 {study} · 专注 {focus} · 截止任务 {deadlines}
            {conflicts>0&&<strong> · 重叠条目 {conflicts}</strong>}</p>
          <div className="semester-days" role="group" aria-label={`第 ${week.number} 周的日期`}>
            {week.days.map((day,i)=>{
              const count=day.timed.length+day.deadlines.length;
              return <button type="button" className="chip" key={day.day} aria-current={day.day===today?"date":undefined}
                aria-label={`查看 ${formatDueDate(day.day)} 日程，${count} 项`}
                onClick={()=>onOpenDay(day.day)}><span>{["一","二","三","四","五","六","日"][i]}</span><small>{count}</small></button>;
            })}
          </div>
        </article>;
      })}
    </div>
  </section>;
}
