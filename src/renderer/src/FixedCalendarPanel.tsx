import {useCallback,useEffect,useState,type FormEvent} from "react";
import {
  FIXED_LOCATION_LIMIT,FIXED_NOTES_LIMIT,FIXED_RECURRENCE_PATTERNS,MAX_FIXED_TERM_WEEKS,MAX_FIXED_DELETE_BATCHES,
  fixedRecurrenceDates,timesOverlap,type BusySlot,type DeletedFixedEventBatch,type FixedEvent,
  type FixedRecurrencePattern,type ICSPreview,
} from "../../shared/fixed-calendar-model";
import type {CalendarDisplayEvent,CanvasCalendarFixedEvent} from "../../shared/canvas-calendar-model";
import {dayOffset,minuteString,parseMinute} from "../../shared/planning-model";
import FixedReminderEditor from "./FixedReminderEditor";
import "./fixed-calendar-recurrence.css";

function errorText(e:unknown):string{return e instanceof Error?e.message:"日历操作失败";}

/** Fixed events remain independent of tasks and are never uploaded automatically. */
export default function FixedCalendarPanel({day,events,studyBlocks,onChanged}:{
  day:string;events:CalendarDisplayEvent[];studyBlocks:BusySlot[];onChanged:()=>Promise<void>;
}){
  const [title,setTitle]=useState("");
  const [location,setLocation]=useState("");
  const [notes,setNotes]=useState("");
  const [start,setStart]=useState("09:00");
  const [end,setEnd]=useState("10:00");
  const [weeks,setWeeks]=useState(1);
  const [firstWeek,setFirstWeek]=useState(1);
  const [pattern,setPattern]=useState<FixedRecurrencePattern>("weekly");
  const [skipDates,setSkipDates]=useState<string[]>([]);
  const candidateDates=(()=>{
    try{return fixedRecurrenceDates(day,weeks,firstWeek,pattern);}
    catch{return [];}
  })();
  const includedDates=candidateDates.filter(slot=>!skipDates.includes(slot.day));
  const resetRecurrence=useCallback(()=>{
    setWeeks(1);setFirstWeek(1);setPattern("weekly");setSkipDates([]);
  },[]);
  const [editing,setEditing]=useState<string|null>(null);
  const [editScope,setEditScope]=useState<"single"|"future"|"all"|"range">("single");
  const [rangeStartId,setRangeStartId]=useState("");
  const [rangeEndId,setRangeEndId]=useState("");
  const [showHiddenCanvas,setShowHiddenCanvas]=useState(false);
  const [editDay,setEditDay]=useState(day);
  const [exportDetails,setExportDetails]=useState(false);
  const [preview,setPreview]=useState<ICSPreview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [deleted,setDeleted]=useState<DeletedFixedEventBatch[]|null>(null);
  const [reminding,setReminding]=useState<string|null>(null);
  useEffect(()=>{setPreview(null);setEditing(null);setReminding(null);setEditDay(day);setLocation("");setNotes("");resetRecurrence();},[day,resetRecurrence]);
  async function run(callback:()=>Promise<void>):Promise<void>{
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try{await callback();}catch(e){setError(errorText(e));}
    finally{setBusy(false);}
  }
  function cancelEdit():void{
    setEditing(null);setEditScope("single");setRangeStartId("");setRangeEndId("");
    setTitle("");setLocation("");setNotes("");
    setEditDay(day);setStart("09:00");setEnd("10:00");resetRecurrence();
  }
  function beginEdit(item:FixedEvent):void{
    setEditing(item.id);setEditScope("single");
    setRangeStartId(item.id);setRangeEndId(item.id);
    setEditDay(item.day);setTitle(item.title);
    setLocation(item.details?.location??"");setNotes(item.details?.notes??"");
    setStart(minuteString(item.startMinute));
    setEnd(minuteString(item.startMinute+item.durationMinutes));
    resetRecurrence();
  }
  async function create(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    await run(async()=>{
      const from=parseMinute(start),to=parseMinute(end);
      if(to-from<15)throw Error("课程结束时间必须晚于开始时间，且至少 15 分钟");
      if(editing){
        if(editScope==="single"){
          await window.desktop.calendar.edit({id:editing,title,day:editDay,
            startMinute:from,durationMinutes:to-from,
            ...(editingEvent?.source==="manual"?{details:{location,notes}}:{})});
          await onChanged();cancelEdit();
          setNotice("已保存本次课程修改，其余课程未改变。");
        }else{
          if(!manualSeries||!editingEvent)
            throw Error("只有本机手动创建的重复课程可以批量修改");
          const count=affectedSeriesEvents.length;
          if(!count||!dateAnchorEvent)throw Error("请先选择有效的重复课程修改区间");
          const scopeText=editScope==="future"?"从本次起":
            editScope==="range"
              ?"第 "+(rangeStartIndex+1)+" 次到第 "+(rangeEndIndex+1)+" 次（含）"
              :"整个系列";
          if(!window.confirm("确认批量修改「"+editingEvent.title+"」的 "+count+
            " 次课程？范围："+scopeText+
            "。范围外的课程完全不变；与已确认学习计划冲突则整组拒绝修改。"))return;
          const input=editScope==="range"?
            {id:editing,title,day:editDay,startMinute:from,durationMinutes:to-from,
              scope:"range" as const,rangeStartId,rangeEndId}:
            {id:editing,title,day:editDay,startMinute:from,durationMinutes:to-from,
              scope:editScope};
          const updated=await window.desktop.calendar.editSeries(input);
          await onChanged();cancelEdit();
          setNotice("已完整修改 "+updated.length+" 次课程，未调整其他课程或学习计划。");
        }
      }else{
        if(includedDates.length===0)throw Error("当前范围没有要保存的日期");
        const result=await window.desktop.calendar.create({
          title,day,startMinute:from,durationMinutes:to-from,weeks,
          recurrence:{firstWeek,pattern,skipDates},details:{location,notes},
        });
        await onChanged();setTitle("");setLocation("");setNotes("");resetRecurrence();
        setNotice("已保存 "+result.length+" 个本机固定事件，学习规划将自动避开这些时间。");
      }
    });
  }
  async function remove(item:FixedEvent):Promise<void>{
    const recovery=item.source==="manual"?"可在本机「最近删除」恢复。":"ICS 事项不进入最近删除，需从原文件重新导入。";
    if(!window.confirm("删除「"+item.title+"」这一次事件？不会删除任务或修改其他周课程。"+recovery))return;
    await run(async()=>{
      if(!await window.desktop.calendar.remove(item.id))throw Error("这条事项已不存在，请刷新日历");
      if(editing===item.id)cancelEdit();
      if(item.source==="manual")setDeleted(await window.desktop.calendar.listDeleted());
      await onChanged();
      setNotice("已删除这一条固定事件。"+recovery);
    });
  }
  async function removeSeries(item:FixedEvent):Promise<void>{
    if(!item.seriesId)return;
    const count=events.filter(e=>e.seriesId===item.seriesId).length;
    const recovery=item.source==="manual"?"可在本机「最近删除」整组恢复。":"ICS 事项不进入最近删除，需从原文件重新导入。";
    if(!window.confirm("确认删除同一系列的 "+count+" 个固定事件？这不会删除任务或学习计划。"+recovery))return;
    await run(async()=>{
      const removed=await window.desktop.calendar.removeSeries(item.id);
      cancelEdit();
      if(item.source==="manual")setDeleted(await window.desktop.calendar.listDeleted());
      await onChanged();
      setNotice("已删除系列中的 "+removed+" 个事件。"+recovery);
    });
  }
  async function restoreDeleted(batch:DeletedFixedEventBatch):Promise<void>{
    await run(async()=>{
      const restored=await window.desktop.calendar.restoreDeleted(batch.id);
      setDeleted(await window.desktop.calendar.listDeleted());
      await onChanged();
      setNotice("已恢复 "+restored+" 条本机事项。未重新开启同步或旧提醒。");
    });
  }
  async function discardDeleted(batch:DeletedFixedEventBatch):Promise<void>{
    if(!window.confirm("从最近删除中永久移除「"+batch.title+"」的 "+batch.count+" 条记录？此后不能从这里恢复。"))return;
    await run(async()=>{
      if(!await window.desktop.calendar.discardDeleted(batch.id))throw Error("该记录已不在最近删除中");
      setDeleted(await window.desktop.calendar.listDeleted());
      setNotice("已从最近删除中移除。");
    });
  }
  async function setCanvasVisible(item:CanvasCalendarFixedEvent):Promise<void>{
    await run(async()=>{
      await window.desktop.calendar.setCanvasVisibility({id:item.visibilityId??item.id,visible:!item.visible});
      await onChanged();
      setNotice(item.visible
        ? "该 Canvas 日历事项已隐藏，保留六个月；同步不会重新显示它。"
        : "已重新显示该 Canvas 日历事项。");
    });
  }
  async function pickICS():Promise<void>{
    await run(async()=>{
      setPreview(null);
      const chosen=await window.desktop.calendar.previewICS();
      setPreview(chosen);
      setNotice(chosen?"已读取本地文件并解析预览。尚未写入日历。":"没有导入任何日程。");
    });
  }
  async function importICS():Promise<void>{
    if(!preview)return;
    const accepted=preview;
    if(!window.confirm("确认导入预览中的 "+accepted.events.length+" 个事件？会占用学习规划时间。"))return;
    await run(async()=>{
      try{
        const result=await window.desktop.calendar.confirmICS(accepted.approvalId);
        await onChanged();
        setNotice("已导入 "+result.added+" 项；按 UID 跳过已存在的 "+result.alreadyPresent+" 项。");
      }finally{setPreview(null);}
    });
  }
  async function cancelImport():Promise<void>{
    if(!preview)return;
    const accepted=preview;
    await run(async()=>{
      const result=await window.desktop.calendar.cancelICS(accepted.approvalId);
      setPreview(null);
      setNotice(result.canceled?"已取消 ICS 导入授权，未写入日历。":"预览已失效，未写入日历。");
    });
  }
  async function exportLocal():Promise<void>{
    const fields=exportDetails?"活动标题、时间、地点和备注":"活动标题和时间";
    if(!window.confirm("导出本机固定课程与已导入事件到 .ics？文件包含"+fields+"，可能涉及个人课表。不会上传到网络或包含私人任务／邮件。"))return;
    await run(async()=>{
      const result=await window.desktop.calendar.exportICS(exportDetails);
      setNotice(result.saved?"已导出 "+result.eventCount+" 个固定事件。文件保存在你选择的本地位置。":"已取消导出。");
    });
  }
  const editingEvent=events.find(item=>item.id===editing);
  const manualSeries=!!editingEvent&&editingEvent.source==="manual"&&
    !!editingEvent.seriesId?.startsWith("manual:");
  const group=manualSeries?events.filter(item=>item.source==="manual"&&
    item.seriesId===editingEvent?.seriesId).sort((a,b)=>
    a.day.localeCompare(b.day)||a.startMinute-b.startMinute||a.id.localeCompare(b.id)):[];
  const groupIndex=group.findIndex(item=>item.id===editing);
  const rangeStartIndex=group.findIndex(item=>item.id===rangeStartId);
  const rangeEndIndex=group.findIndex(item=>item.id===rangeEndId);
  const validRange=rangeStartIndex>=0&&rangeEndIndex>=rangeStartIndex;
  const affectedSeriesEvents=editScope==="range"
    ? validRange?group.slice(rangeStartIndex,rangeEndIndex+1):[]
    : editScope==="future"?group.slice(groupIndex>=0?groupIndex:group.length):group;
  const dateAnchorEvent=editScope==="range"?group[rangeStartIndex]:editingEvent;
  const current=events.filter(e=>e.day===day &&
    (e.source!=="canvas"||e.visible||showHiddenCanvas));
  const activeEvents=events.filter(e=>e.source!=="canvas"||(e.visible&&!e.missing));
  const manualConflicts=(()=>{
    if(!title.trim()||!start||!end)return [] as string[];
    let from:number,to:number;
    try{from=parseMinute(start);to=parseMinute(end);}catch{return [];}
    if(to-from<15)return [];
    const batch=editing&&editScope!=="single"&&manualSeries&&dateAnchorEvent
      ? affectedSeriesEvents.map(item=>({
          day:dayOffset(item.day,Math.round((Date.parse(editDay+"T00:00:00Z")-
            Date.parse(dateAnchorEvent.day+"T00:00:00Z"))/86400000)),
          startMinute:from,durationMinutes:to-from,
        }))
      : editing?[{day:editDay,startMinute:from,durationMinutes:to-from}]
      : includedDates.map(slot=>({day:slot.day,startMinute:from,durationMinutes:to-from}));
    const editedIds=new Set(editing&&editScope!=="single"&&manualSeries
      ? affectedSeriesEvents.map(item=>item.id):[editing]);
    return batch.flatMap(slot=>[
      ...activeEvents.filter(e=>!editedIds.has(e.id)&&timesOverlap(e,slot))
        .map(e=>slot.day+" · 与固定事项「"+e.title+"」重叠"),
      ...studyBlocks.filter(b=>timesOverlap(b,slot)).map(()=>slot.day+" · 与已确认学习时间重叠，保存将被拒绝"),
    ]).slice(0,12);
  })();
  const previewConflicts=preview?.events.flatMap(slot=>[
    ...activeEvents.filter(e=>timesOverlap(e,slot)).map(e=>slot.day+" · "+slot.title+" / "+e.title),
    ...studyBlocks.filter(b=>timesOverlap(b,slot)).map(()=>slot.day+" · 与已确认学习时间冲突（无法导入）"),
  ]).slice(0,12)??[];
  return <section className="panel fixed-calendar-panel">
    <div className="eyebrow">LOCAL FIXED EVENTS</div>
    <h2>固定课程与 ICS 日历</h2>
    <p className="help-text">手动重复课程可选择「仅本次 / 从本次起 / 整个系列」，修改日期、名称和时间。批量修改仅适用于本机手动创建的系列，不更改 Canvas 或 ICS 来源。</p>
    <p className="privacy-note">课程、ICS 和 Canvas 日历事件缓存在本机，与任务截止日期分离。Canvas 自动同步仅更新所选账号和课程的有效日程，不替你修改已确认的学习计划。学习规划、AI 候选及最终应用均避开这些时间。可按每周、单周或双周添加本机课程；日历数据不自动同步至 Canvas 或其他服务。</p>
    {error&&<div className="error-banner" role="alert">{error}
      <button onClick={()=>setError("")}>关闭</button></div>}
    {notice&&<div className="connector-notice" role="status">{notice}</div>}
    <section aria-label="最近删除">
      <button type="button" className="text-button" disabled={busy} aria-expanded={deleted!==null}
        aria-controls="fixed-calendar-recently-deleted"
        onClick={()=>{if(deleted!==null)setDeleted(null);
          else void run(async()=>setDeleted(await window.desktop.calendar.listDeleted()));}}>
        {deleted===null?"查看最近删除":"收起最近删除"}
      </button>
      <div id="fixed-calendar-recently-deleted" hidden={deleted===null}>
        <p className="privacy-note">本机保留最近 {MAX_FIXED_DELETE_BATCHES} 次手动事项删除操作。恢复为本机事项，
          不重新开启个人同步；若与已确认学习时间冲突，整批不会恢复。此处不包含 ICS 或 Canvas 事项。</p>
        {deleted?.length?<ul className="planned-day-list">{deleted.map(batch=><li key={batch.id}>
          <strong>{batch.title}</strong>
          <small>{batch.firstDay}{batch.lastDay!==batch.firstDay?" 至 "+batch.lastDay:""} · {batch.count} 条
            · 删除于 {new Date(batch.deletedAt).toLocaleDateString()}</small>
          <button type="button" className="text-button" disabled={busy} onClick={()=>void restoreDeleted(batch)}>
            {batch.count===1?"恢复本机事项":"整组恢复到本机"}</button>
          <button type="button" className="text-button" disabled={busy} onClick={()=>void discardDeleted(batch)}>永久移除记录</button>
        </li>)}</ul>:<p className="empty-state">没有可恢复的手动事项。</p>}
      </div>
    </section>
    <h3>{day} · 固定事项 ({current.length})</h3>
    <label className="course-switch"><input type="checkbox" checked={showHiddenCanvas}
      onChange={e=>setShowHiddenCanvas(e.target.checked)}/>显示隐藏的 Canvas 日历事项</label>
    {current.length?<ul className="planned-day-list">{current.map(item=><li key={item.id}>
      <span>{minuteString(item.startMinute)}–{minuteString(item.startMinute+item.durationMinutes)}</span>
      <strong>{item.title}</strong>
      {item.source==="canvas"?<>
        <small>Canvas 课程 #{item.courseId}
          {item.visibilityId?" · 从前一天延续":""}
          {item.missing?" · 来源已缺失（不占用规划时间）":""}
          {!item.visible?" · 已隐藏（保留至 "+item.retentionExpiresAt?.slice(0,10)+"）":""}
        </small>
        {item.visible&&!item.missing&&studyBlocks.some(b=>timesOverlap(item,b))&&
          <small className="retention-warning">与已确认学习时间冲突，请人工调整学习计划</small>}
        <button className="text-button" disabled={busy}
          onClick={()=>void setCanvasVisible(item)}>{item.visible?"隐藏此项":"重新显示"}</button>
      </>:<>
        {item.details?.location&&<small>地点：{item.details.location}</small>}
        {item.details?.notes&&<details className="fixed-event-notes">
          <summary>查看本机备注</summary><p>{item.details.notes}</p>
        </details>}
        {item.source==="manual"&&<>
          <button className="text-button" disabled={busy} type="button" aria-expanded={reminding===item.id}
            onClick={()=>setReminding(reminding===item.id?null:item.id)}>
            {reminding===item.id?"收起提醒":item.reminderMinutes?.length
              ?"提醒（"+item.reminderMinutes.length+"）":"设置本次提醒"}
          </button>
          {reminding===item.id&&<FixedReminderEditor key={item.id} item={item} busy={busy}
            onSave={minutes=>run(async()=>{
              await window.desktop.calendar.setReminders({id:item.id,minutes});
              await onChanged();
              setNotice(minutes.length?"已保存本次事项的提醒。":"本次事项的提醒已关闭。");
            })}/>}
        </>}
        {item.startMinute+item.durationMinutes<1440&&<button className="text-button" disabled={busy}
          onClick={()=>beginEdit(item)}>编辑本次事项</button>}
        {item.seriesId&&<button className="text-button" disabled={busy}
          onClick={()=>void removeSeries(item)}>删除整组</button>}
        <button className="text-button" disabled={busy} onClick={()=>void remove(item)}>删除单次</button>
      </>}
    </li>)}</ul>:<p className="empty-state">当天无固定事项。</p>}
    <form className="fixed-calendar-form" onSubmit={event=>void create(event)}>
      <h3>{editing?"编辑单次事件":"创建固定课程"}</h3>
      {editing&&<label>修改后的日期<input type="date" required value={editDay}
        disabled={busy} onChange={e=>setEditDay(e.target.value)}/></label>}
      {editing&&manualSeries&&group.length>1&&<label>修改范围
        <select value={editScope} disabled={busy}
          onChange={e=>{
            const next=e.target.value as "single"|"future"|"all"|"range";
            setEditScope(next);
            if(editingEvent){
              setEditDay(editingEvent.day);
              if(next==="range"){
                setRangeStartId(editingEvent.id);
                setRangeEndId(editingEvent.id);
              }
            }
          }}>
          <option value="single">仅修改本次</option>
          <option value="future">从本次起（含本次）</option>
          <option value="all">整个系列（包括之前）</option>
          <option value="range">指定区间（从第 N 次到第 M 次）</option>
        </select>
      </label>}
      {editing&&manualSeries&&editScope==="range"&&<div className="fixed-clock-row">
        <label>从第几次
          <select value={rangeStartId} disabled={busy} onChange={e=>{
            const id=e.target.value;
            const startIndex=group.findIndex(item=>item.id===id);
            const selected=group[startIndex];
            if(!selected)return;
            setRangeStartId(id);
            setEditDay(selected.day);
            if(rangeEndIndex<startIndex)setRangeEndId(id);
          }}>
            {group.map((item,i)=><option key={item.id} value={item.id}>
              第 {i+1} 次 · {item.day} {minuteString(item.startMinute)}
            </option>)}
          </select>
        </label>
        <label>到第几次（含）
          <select value={rangeEndId} disabled={busy} onChange={e=>setRangeEndId(e.target.value)}>
            {group.slice(Math.max(0,rangeStartIndex)).map((item,i)=><option key={item.id} value={item.id}>
              第 {Math.max(0,rangeStartIndex)+i+1} 次 · {item.day} {minuteString(item.startMinute)}
            </option>)}
          </select>
        </label>
      </div>}
      {editing&&manualSeries&&editScope!=="single"&&<p className="privacy-note">
        本次仅修改 {affectedSeriesEvents.length} 条本机课程{editScope==="range"?
          "（第 "+(rangeStartIndex+1)+" 次至第 "+(rangeEndIndex+1)+" 次，含两端）":""}。
        新日期相对{editScope==="range"?"所选区间第一条":"当前选中课程"}的日期差会应用到全部选定课程；
        范围外的课程保持原样。地点和备注仅可逐次编辑；Canvas、ICS、已确认学习时间块也不变。
      </p>}
      <label>课程或事项名称<input required maxLength={120} value={title}
        disabled={busy} onChange={e=>setTitle(e.target.value)} placeholder="例如：微积分课"/></label>
      {(!editing||(editingEvent?.source==="manual"&&editScope==="single"))&&<>
        <label>地点（可选）<input value={location} maxLength={FIXED_LOCATION_LIMIT} disabled={busy}
          onChange={e=>setLocation(e.target.value)} placeholder="例如：教学楼 203"/></label>
        <label>备注（可选）<textarea className="fixed-event-notes-input"
          value={notes} rows={3} maxLength={FIXED_NOTES_LIMIT} disabled={busy}
          onChange={e=>setNotes(e.target.value)}/></label>
        <p className="privacy-note">地点和备注仅留在本机，不进入同步或 ICS 导出。</p>
      </>}
      <div className="fixed-clock-row">
        <label>开始<input type="time" step={900} required value={start} disabled={busy}
          onChange={e=>setStart(e.target.value)}/></label>
        <label>结束<input type="time" step={900} required value={end} disabled={busy}
          onChange={e=>setEnd(e.target.value)}/></label>
      </div>
      {!editing&&<fieldset className="fixed-recurrence" disabled={busy}>
        <legend>重复与停课日期</legend>
        <p className="privacy-note">从选中日期 {day} 所在周开始，同一星期几。请按你的校历填写学期周次；单双周不按自然年计算。</p>
        <div className="fixed-recurrence-fields">
          <label>选中日期是第几周<select value={firstWeek} onChange={e=>{
            const first=Number(e.target.value);
            setFirstWeek(first);setWeeks(current=>Math.min(current,MAX_FIXED_TERM_WEEKS-first+1));setSkipDates([]);
          }}>{Array.from({length:MAX_FIXED_TERM_WEEKS},(_,i)=><option key={i} value={i+1}>第 {i+1} 周</option>)}</select></label>
          <label>覆盖周数<select value={weeks} onChange={e=>{setWeeks(Number(e.target.value));setSkipDates([]);}}>
            {Array.from({length:MAX_FIXED_TERM_WEEKS-firstWeek+1},(_,i)=><option key={i} value={i+1}>{i+1} 周</option>)}
          </select></label>
          <label>上课周<select value={pattern} onChange={e=>{
            const next=FIXED_RECURRENCE_PATTERNS.find(value=>value===e.target.value);
            if(next){setPattern(next);setSkipDates([]);}
          }}><option value="weekly">每周</option><option value="odd">仅单周</option><option value="even">仅双周</option></select></label>
        </div>
        <p role="status">将创建 {includedDates.length} 次；已跳过 {skipDates.length} 次。</p>
        {candidateDates.length>0&&<details>
          <summary>核对日期 / 勾选停课日期</summary>
          <ul>{candidateDates.map(slot=><li key={slot.day}>
            <label><input type="checkbox" checked={skipDates.includes(slot.day)} onChange={e=>{
              const checked=e.target.checked;
              setSkipDates(previous=>checked?[...previous,slot.day]:previous.filter(day=>day!==slot.day));
            }}/>跳过 {slot.day}（第 {slot.week} 周）</label>
          </li>)}</ul>
        </details>}
        {includedDates.length===0&&<p className="retention-warning">没有要保存的日期，请调整上课周或取消部分跳过选项。</p>}
      </fieldset>}
      {manualConflicts.length>0&&<div className="retention-warning" role="status">
        <strong>时间冲突提示（显示前 12 条）</strong><ul>{manualConflicts.map((msg,i)=><li key={i}>{msg}</li>)}</ul>
      </div>}
      <button className="primary-button" disabled={busy||(!editing&&includedDates.length===0)} type="submit">{editing?(editScope==="single"?"保存本次修改":"批量修改 "+affectedSeriesEvents.length+" 次课程"):"创建固定事件"}</button>
      {editing&&<button className="secondary-button" type="button" disabled={busy} onClick={cancelEdit}>取消编辑</button>}
    </form>
    <div className="button-row">
      <button className="secondary-button" disabled={busy||!!preview} onClick={()=>void pickICS()}>选择 ICS 文件并预览</button>
      <button className="secondary-button" disabled={busy} onClick={()=>void exportLocal()}>导出固定日历为 ICS</button>
    </div>
    <label className="course-switch"><input type="checkbox" checked={exportDetails} disabled={busy}
      onChange={event=>setExportDetails(event.target.checked)}/>ICS 导出包含地点和备注（默认不包含）</label>
    {preview&&<div className="ai-preview" role="region" aria-label="ICS 导入确认">
      <h3>导入前核对：{preview.filename}</h3>
      <p>共 {preview.events.length} 个待导入事件（重复日程按次列出，已取消的场次不列入）。确认在 {new Date(preview.expiresAt).toLocaleString("zh-CN")} 前有效。</p>
      {previewConflicts.length>0&&<div className="retention-warning" role="alert">
        <strong>检测到日程重叠（前 12 条）</strong>
        <ul>{previewConflicts.map((msg,i)=><li key={i}>{msg}</li>)}</ul>
        <p>与现有固定事项重叠时可以并存；与已确认学习时间冲突时导入会被拒绝，请先调整时间。</p>
      </div>}
      <ul className="fixed-import-events">{preview.events.map((item,i)=><li key={i}>
        <strong>{item.title}</strong> · {item.day} {minuteString(item.startMinute)}–{minuteString(item.startMinute+item.durationMinutes)}
        {item.icsReplacementOf&&<small> · 单次调整</small>}
        {item.details?.location&&<p>地点：{item.details.location}</p>}
        {item.details?.notes&&<details className="fixed-event-notes"><summary>查看待导入备注</summary><p>{item.details.notes}</p></details>}
      </li>)}</ul>
      <div className="button-row">
        <button className="primary-button" disabled={busy} onClick={()=>void importICS()}>确认导入以上全部事件</button>
        <button className="secondary-button" disabled={busy} onClick={()=>void cancelImport()}>取消预览</button>
      </div>
    </div>}
    <p className="privacy-note">ICS 导出仅包含人工/ICS 固定事项，不包含 Canvas 或任务。ICS 支持单日和跨午夜计时事项（不超过 24 小时，拆分后每天至少 15 分钟）、最多 14 天的全天事项、UTC/本地浮动时间、IANA TZID 时区以及有限每日或每周重复（COUNT 或 UNTIL，支持 BYDAY、INTERVAL 1–8，最多 250 次且不超过两年），可用 EXDATE 跳过指定场次，或用 RDATE 加入同一钟点的补课日期；必须与 DTSTART 使用相同时间格式。支持文件内的单次改期或取消；重新导入不会修改或删除已有事项。夏令时跳时或歧义时刻、超出时长限制及其他不支持的复杂规则会整文件拒绝，避免错误安排。手动重复课程可按范围批量修改或整组删除，ICS 仍可编辑单次或删除原有系列；旧版本独立课程仍需单条操作。导出使用设备本地浮动时间；同一次未拆散的跨日事项作为一条导出，不覆盖已有文件。</p>
  </section>;
}
