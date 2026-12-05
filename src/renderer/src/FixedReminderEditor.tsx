import {useEffect,useState} from "react";
import type {FixedEvent} from "../../shared/fixed-calendar-model";
import {FIXED_REMINDER_MINUTES,MAX_FIXED_REMINDERS,fixedReminderStart,fixedReminderState,reminderLabel,
  type FixedReminderState} from "../../shared/fixed-reminder-model";

const stateLabel:Record<FixedReminderState,string>={
  upcoming:"等待提醒",due:"已到提醒时间",expired:"已过期（事项已开始）",
  unavailable:"本地时间不存在，未安排提醒",
};

export default function FixedReminderEditor({item,busy,onSave}:{
  item:FixedEvent;busy:boolean;onSave:(minutes:number[])=>Promise<void>;
}){
  const saved=item.reminderMinutes??[];
  const [draft,setDraft]=useState<number[]>(()=>saved);
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),30_000);
    return ()=>window.clearInterval(timer);
  },[]);
  const start=fixedReminderStart(item.day,item.startMinute);
  const dirty=draft.length!==saved.length||draft.some(value=>!saved.includes(value));
  return <div className="fixed-reminder-editor">
    <p className="privacy-note">仅这一次事项，最多 {MAX_FIXED_REMINDERS} 个提前提醒。
      应用运行时在通知中心显示，不依赖系统权限。可在通知中心为本次运行另开系统提醒；退出后不会提醒。
      免打扰会隐藏角标，但仍可在通知中心查看。</p>
    {saved.length?<ul aria-label="已保存的提醒状态">{saved.map(minutes=><li key={minutes}>
      {reminderLabel(minutes)} · {stateLabel[fixedReminderState(start,minutes,now)]}
    </li>)}</ul>:<p>本次提醒未启用。</p>}
    <fieldset disabled={busy}>
      <legend>提前多久提醒</legend>
      {FIXED_REMINDER_MINUTES.map(minutes=>{
        const checked=draft.includes(minutes);
        return <label key={minutes} className="course-switch">
          <input type="checkbox" checked={checked} disabled={!checked&&draft.length>=MAX_FIXED_REMINDERS}
            onChange={event=>setDraft(event.target.checked
              ?[...draft,minutes]:draft.filter(value=>value!==minutes))}/>
          {reminderLabel(minutes)}
        </label>;
      })}
    </fieldset>
    <button className="small-button" type="button" disabled={busy||!dirty}
      onClick={()=>void onSave(draft)}>{draft.length?"保存本次提醒":"关闭本次提醒"}</button>
  </div>;
}
