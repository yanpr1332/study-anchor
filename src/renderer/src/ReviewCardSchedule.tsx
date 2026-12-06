import {useState} from "react";
import {type KnowledgeReviewCard,type ReviewScheduleInput} from "../../shared/knowledge-model";

export default function ReviewCardSchedule({card,today,busy,onChange}:{
  card:Pick<KnowledgeReviewCard,"id"|"updatedAt"|"nextDue">;today:string;busy:boolean;
  onChange:(input:ReviewScheduleInput)=>Promise<void>;
}){
  const [date,setDate]=useState<string|null>(null);
  const request={id:card.id,expectedUpdatedAt:card.updatedAt};

  return <div className="kb-review-schedule">
    <small>下次复习：<time dateTime={card.nextDue}>{card.nextDue}</time>（UTC）</small>
    {date===null?<div className="button-row">
      <button type="button" className="secondary-button" disabled={busy}
        onClick={()=>setDate(card.nextDue<today?today:card.nextDue)}>调整日期</button>
      {card.nextDue<=today&&<button type="button" className="secondary-button" disabled={busy}
        onClick={()=>void onChange({...request,action:"tomorrow"})}>跳过今天，明天复习</button>}
    </div>:<form className="task-time-form" onSubmit={event=>{
      event.preventDefault();
      if(!busy&&date&&date>=today&&date!==card.nextDue)void onChange({...request,action:"set",date});
    }}>
      <label>下次复习日期（UTC）<input type="date" min={today} value={date} required disabled={busy}
        onChange={event=>setDate(event.target.value)}/></label>
      <p>只改这张卡的复习日期，不评分，也不会修改已加入的待办或日历。</p>
      <div className="button-row">
        <button type="submit" className="primary-button"
          disabled={busy||!date||date<today||date===card.nextDue}>保存复习日期</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={()=>setDate(null)}>取消</button>
      </div>
    </form>}
  </div>;
}
