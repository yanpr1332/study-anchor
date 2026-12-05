import {useEffect,useState} from "react";
import {MAX_TASK_REMINDERS,TASK_REMINDER_MINUTES,personalDeadlineInstant} from "../../shared/task-reminder-model";
import {reminderLabel} from "../../shared/fixed-reminder-model";

export default function TaskDeadlineReminders({day,minute,minutes,busy,onChange}:{
  day:string;minute:number|undefined;minutes:number[];busy:boolean;onChange:(minutes:number[])=>void;
}){
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),15_000);
    return ()=>window.clearInterval(timer);
  },[]);
  const instant=personalDeadlineInstant(day,minute);
  return <fieldset className="task-deadline-reminders" disabled={busy||instant===null}>
    <legend>个人截止提前提醒（仅本机）</legend>
    <p className="privacy-note">保存任务后生效，最多 {MAX_TASK_REMINDERS} 项。在通知中心显示。系统弹窗需在通知中心为本次运行单独开启。</p>
    {instant===null&&<p role="status">{!day||minute===undefined
      ?"请先选择具体截止日期和时刻。":"当前时区没有这个时刻，无法安排提醒。"}</p>}
    {TASK_REMINDER_MINUTES.map(offset=>{
      const checked=minutes.includes(offset);
      const status=instant===null?"":now>=instant?" · 已过截止":now>=instant-offset*60_000?" · 已到提醒时间":" · 未到提醒时间";
      return <label className="course-switch" key={offset}>
        <input type="checkbox" checked={checked} disabled={!checked&&minutes.length>=MAX_TASK_REMINDERS}
          onChange={event=>onChange(event.target.checked?[...minutes,offset]:minutes.filter(value=>value!==offset))}/>
        {reminderLabel(offset)}{checked?status:""}
      </label>;
    })}
  </fieldset>;
}
