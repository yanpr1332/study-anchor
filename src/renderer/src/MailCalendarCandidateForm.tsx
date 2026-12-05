import {useState,type FormEvent} from "react";
import {suggestedTaskTitle,type MailCandidate} from "../../shared/mail-candidates";
import {parseMinute} from "../../shared/planning-model";
import type {MailCalendarRequest} from "../../shared/mail-calendar-candidate";

export default function MailCalendarCandidateForm({item,busy,onConfirm,onCancel}:{
  item:MailCandidate;busy:boolean;
  onConfirm:(input:MailCalendarRequest)=>void;
  onCancel:()=>void;
}){
  const [title,setTitle]=useState(suggestedTaskTitle(item.subject));
  const [day,setDay]=useState("");
  const [start,setStart]=useState("");
  const [duration,setDuration]=useState("60");
  const [error,setError]=useState("");
  function confirm(event:FormEvent<HTMLFormElement>):void{
    event.preventDefault();
    if(busy)return;
    try{
      const startMinute=parseMinute(start),durationMinutes=Number(duration);
      if(!title.trim()||!day||!Number.isInteger(durationMinutes)||durationMinutes<15||
        startMinute+durationMinutes>1440){
        setError("请填写名称和时间；单次日程至少 15 分钟，且不能跨天。");
        return;
      }
      setError("");
      onConfirm({uid:item.uid,uidValidity:item.uidValidity,account:item.account,
        receivedAt:item.receivedAt,draft:{title,day,startMinute,durationMinutes}});
    }catch{setError("请填写有效的开始时间。");}
  }
  return <form aria-label="审核邮件日程" onSubmit={confirm}>
    <p className="privacy-note">请按原邮件核对日期和时间。不会采用发件时间；确认时会检查固定日程和已确认的学习时间。</p>
    <label>日程名称<input required maxLength={120} value={title} disabled={busy} onChange={e=>setTitle(e.target.value)}/></label>
    <label>日期<input required type="date" value={day} disabled={busy} onChange={e=>setDay(e.target.value)}/></label>
    <label>开始时间<input required type="time" value={start} disabled={busy} onChange={e=>setStart(e.target.value)}/></label>
    <label>时长（分钟）<input required type="number" min={15} max={1440} step={1}
      value={duration} disabled={busy} onChange={e=>setDuration(e.target.value)}/></label>
    {error&&<p role="alert" className="error-message">{error}</p>}
    <div className="button-row">
      <button type="submit" className="primary-button" disabled={busy||!title.trim()||!day||!start}>确认加入本机日历</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>取消日程编辑</button>
    </div>
  </form>;
}
