import {TASK_STATUS_LABELS,isActiveTask,taskStatus} from "../../shared/local-model";
import {useEffect,useRef,useState} from "react";
import type {FocusSession,LocalTask} from "../../shared/local-model";
import type {GlobalSearchHit} from "../../shared/global-search-model";
import {focusSearchTarget} from "./GlobalSearch";
import type {CalendarDisplayEvent} from "../../shared/canvas-calendar-model";
import {minuteString,type CommittedBlockEditInput,type PlanBlock} from "../../shared/planning-model";
import {calendarMoveIssue,makeCalendarMove,requestCalendarMove,type CalendarMoveDraft} from "./calendar-move";
import {formatCanvasDeadline,formatDueDate} from "./calendar";
import {buildCalendarAgenda,calendarWeekDays,type CalendarView} from "./calendar-agenda";

const weekday = ["日","一","二","三","四","五","六"];
function dayName(day:string):string {
  const [y,m,d]=day.split("-").map(Number);
  return "周"+weekday[new Date(y,m-1,d,12).getDay()];
}
function clock(start:number,duration:number):string{
  if(start===0&&duration===1440)return "全天";
  return minuteString(start)+"–"+minuteString(start+duration);
}

export default function CalendarAgenda({
  view,selectedDay,today,tasks,blocks,events,sessions,onSelectDate,onEditTask,onMoveBlock,onReloadBlocks,searchHit,
}:{
  view:Extract<CalendarView,"day"|"week">;
  selectedDay:string;
  today:string;
  tasks:readonly LocalTask[];
  blocks:readonly PlanBlock[];
  events:readonly CalendarDisplayEvent[];
  sessions:readonly FocusSession[];
  onSelectDate:(day:string)=>void;
  onEditTask:(task:LocalTask)=>void;
  onMoveBlock?:(input:CommittedBlockEditInput)=>Promise<PlanBlock>;
  onReloadBlocks?:()=>Promise<void>;
  searchHit?:Extract<GlobalSearchHit,{kind:"calendar"}>;
}){
  const dates=view==="day"?[selectedDay]:calendarWeekDays(selectedDay);
  const days=buildCalendarAgenda(dates,tasks,blocks,events,sessions);
  const [draft,setDraft]=useState<CalendarMoveDraft|null>(null);
  const [undo,setUndo]=useState<CalendarMoveDraft|null>(null);
  const [hover,setHover]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const saving=useRef(false);
  const dragging=useRef<PlanBlock|null>(null);
  const dateChoice=useRef<HTMLSelectElement>(null);
  const visibleDraft=view==="week"&&draft&&dates.includes(draft.from.day)&&dates.includes(draft.to.day)?draft:null;
  const draftId=visibleDraft?.blockId;
  useEffect(()=>{if(draftId)dateChoice.current?.focus();},[draftId]);
  const issue=visibleDraft?calendarMoveIssue(visibleDraft,blocks,events):null;
  const enabled=view==="week"&&!!onMoveBlock;
  const movableBlocks=new Map(enabled?blocks.filter(block=>block.state==="applied").map(block=>[block.id,block]):[]);
  function preview(block:PlanBlock,day:string):void{
    if(!enabled||saving.current)return;
    const next=makeCalendarMove(block,day,dates);
    if(next){setDraft(next);setError("");setNotice("");}
  }
  async function apply(move:CalendarMoveDraft,revert:boolean):Promise<void>{
    if(!onMoveBlock||saving.current)return;
    if(!revert&&calendarMoveIssue(move,blocks,events))return;
    saving.current=true;setBusy(true);setError("");setNotice("");
    try{
      await onMoveBlock(requestCalendarMove(move,revert));
      setDraft(null);setUndo(revert?null:move);
      setNotice(revert?"已撤销移动，学习时间已回到原日期。":"已移动学习时间。其他安排和任务截止日未改变。");
      try{await onReloadBlocks?.();}
      catch{setError("移动已保存，但日历刷新失败。请重新打开日历。");}
    }catch(reason){
      setError(reason instanceof Error?reason.message:"学习时间未修改，请刷新后重试。");
      // Refresh stale snapshots without hiding the original rejection.
      await onReloadBlocks?.().catch(()=>{});
    }finally{saving.current=false;setBusy(false);}
  }
  const conflictCount=days.reduce((sum,day)=>sum+
    day.timed.filter(e=>e.conflict).length,0);
  return <div className={view==="week"?"agenda-week":"agenda-day"} aria-label={view==="week"?"每周日程":"每日时间线"}>
    <div className="agenda-legend" aria-label="日程图例">
      <span><i className="agenda-key agenda-fixed"/>固定课程 / ICS</span>
      <span><i className="agenda-key agenda-canvas"/>Canvas 课程</span>
      <span><i className="agenda-key agenda-study"/>已确认学习时间</span>
      <span><i className="agenda-key agenda-focus"/>实际专注记录</span>
      <span><i className="agenda-key agenda-deadline"/>任务截止日（不占用时间）</span>
    </div>
    {enabled&&<p className="help-text">可把学习时间块拖到本周其他日期，或点「换一天」。
      开始时间和时长不变；须确认才保存。</p>}
    {error&&<p className="error-message" role="alert">{error}</p>}
    {notice&&<p className="success-text" role="status">{notice}</p>}
    {undo&&<button type="button" className="small-button" disabled={busy}
      onClick={()=>void apply(undo,true)}>撤销上次移动</button>}
    {visibleDraft&&<section className="agenda-move-preview" aria-label="预览移动学习时间">
      <h3>移动「{visibleDraft.title}」</h3>
      <p>原日期 {visibleDraft.from.day} · {clock(visibleDraft.from.startMinute,visibleDraft.from.durationMinutes)}。
        只改变日期，不改时刻、时长或截止日。</p>
      <label>移到日期
        <select ref={dateChoice} value={visibleDraft.to.day} disabled={busy}
          onChange={event=>{
            const day=event.target.value;
            if(dates.includes(day)&&day!==visibleDraft.from.day)
              setDraft({...visibleDraft,to:{...visibleDraft.to,day}});
          }}>
          {dates.filter(day=>day!==visibleDraft.from.day).map(day=>
            <option key={day} value={day}>{dayName(day)} · {day}</option>)}
        </select>
      </label>
      {issue&&<p className="retention-warning" role="status">{issue}</p>}
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy||!!issue}
          onClick={()=>void apply(visibleDraft,false)}>确认移动</button>
        <button type="button" className="small-button" disabled={busy} onClick={()=>setDraft(null)}>取消移动</button>
      </div>
    </section>}
    {conflictCount>0&&<p className="retention-warning" role="status">
      当前视图有 {conflictCount} 个日程条目涉及时间重叠。请核对固定课程和学习时间；
      本视图不会自动调整或删除已确认的计划。
    </p>}
    <div className={view==="week"?"agenda-week-grid":"agenda-day-grid"}>
      {days.map(day=>{
        const count=day.timed.length+day.deadlines.length;
        return <section key={day.day}
          className={"agenda-date"+(day.day===selectedDay?" agenda-selected":"")+
            (hover===day.day?" agenda-drop-target":"")}
          onDragOver={event=>{
            if(!enabled||busy||!dragging.current||dragging.current.day===day.day)return;
            event.preventDefault();event.dataTransfer.dropEffect="move";setHover(day.day);
          }}
          onDragLeave={event=>{
            if(event.relatedTarget instanceof Node&&event.currentTarget.contains(event.relatedTarget))return;
            setHover(current=>current===day.day?null:current);
          }}
          onDrop={event=>{
            const block=dragging.current;
            if(!enabled||!block)return;
            event.preventDefault();dragging.current=null;setHover(null);preview(block,day.day);
          }}>
          <button type="button" className="agenda-date-head"
            aria-current={day.day===today?"date":undefined}
            aria-pressed={day.day===selectedDay}
            onClick={()=>onSelectDate(day.day)}
            title={"选择 "+formatDueDate(day.day)}>
            <span>{dayName(day.day)} · {day.day.slice(5)}</span>
            <small>{count} 项 {day.day===today?"· 今天":""}</small>
          </button>
          {day.timed.length===0&&day.deadlines.length===0?
            <p className="agenda-empty">无日程</p>:
            <div className="agenda-date-body">
              {day.timed.length>0&&<ol className="agenda-events">
                {day.timed.map(entry=>{
                  const matched=searchHit?.day===day.day&&searchHit.id===entry.id&&searchHit.eventKind===entry.kind;
                  const movable=entry.kind==="study"?movableBlocks.get(entry.id):undefined;
                  return <li key={entry.kind+":"+entry.id} data-global-search-target={matched||undefined}
                  tabIndex={matched?-1:undefined} ref={matched?focusSearchTarget:undefined}
                  draggable={movable&&!busy?true:undefined}
                  onDragStart={movable?event=>{
                    if(busy){event.preventDefault();return;}
                    dragging.current=movable;
                    event.dataTransfer.effectAllowed="move";
                    // Electron needs a type for native dragging; never export private text or IDs.
                    event.dataTransfer.setData("text/plain","Study Anchor");
                  }:undefined}
                  onDragEnd={movable?()=>{dragging.current=null;setHover(null);}:undefined}
                  className={"agenda-entry agenda-"+entry.kind+(entry.conflict?" agenda-conflict":"")}>
                  <span className="agenda-clock">{clock(entry.startMinute,entry.durationMinutes)}</span>
                  <strong>{entry.title}</strong>
                  {entry.location&&<small>地点：{entry.location}</small>}
                  <small>{entry.kind==="focus"
                    ? `实际专注 · 整段有效 ${Math.floor((entry.effectiveFocusSeconds ?? 0)/60)} 分钟${entry.focusCompleted?" · 完成":" · 提前结束"}`
                    : entry.kind==="study"?"学习计划":entry.kind==="canvas"?"Canvas":"固定事项"}
                    {entry.conflict?" · 时间重叠":""}</small>
                  {movable&&<button type="button" className="small-button" disabled={busy}
                    aria-label={"为 "+entry.title+" 换一天"}
                    onClick={()=>preview(movable,dates.find(date=>date!==day.day)??day.day)}>换一天</button>}
                </li>;})}
              </ol>}
              {day.deadlines.length>0&&<div className="agenda-deadlines">
                <small>截止任务 · {day.deadlines.length}</small>
                <ul>{day.deadlines.map(task=><li key={task.id}>
                  <button className="agenda-task-link" onClick={()=>onEditTask(task)}
                    aria-label={"编辑截止任务 "+task.title}>
                    <span className={task.completed?"agenda-task-done":undefined}>{task.title}</span>
                    {task.dueMinute!==undefined&&<small>截止 {minuteString(task.dueMinute)}</small>}
                    {task.source?.officialDueAt&&<small>{formatCanvasDeadline(task.source.officialDueAt)}</small>}
                    {taskStatus(task)!=="todo"&&<small>{TASK_STATUS_LABELS[taskStatus(task)]}</small>}
                    {isActiveTask(task)&&task.priority==="high"&&<small>高优先级</small>}
                  </button>
                </li>)}</ul>
              </div>}
            </div>}
        </section>;
      })}
    </div>
    <p className="privacy-note">实际专注是设备记录的起止区间，可能包含暂停；有效专注分钟数另行统计，不与学习计划混为一谈。历史估算时间不显示为真实日历时段。任务截止日期不占用时间，隐藏的 Canvas 事项不会占用规划时间。</p>
  </div>;
}
