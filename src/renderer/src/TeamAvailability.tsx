import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import type {SharedMember,TeamAvailabilityRequest,TeamAvailabilitySlot} from "../../shared/cloud-model";
import {sharedAvailabilityWindow,sharedLocalInstant} from "./team-availability-time";

type Draft=Extract<TeamAvailabilityRequest,{kind:"share"}>;
export default function TeamAvailability({workspaceId,userId,members,weekStart,weekEnd}:{
  workspaceId:string;userId:string;members:readonly SharedMember[];weekStart:string;weekEnd:string;
}){
  const [slots,setSlots]=useState<TeamAvailabilitySlot[]|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [day,setDay]=useState(weekStart);
  const [start,setStart]=useState("");
  const [end,setEnd]=useState("");
  const [pending,setPending]=useState<Draft|null>(null);
  const pendingRef=useRef<Draft|null>(null);
  const scope=useRef<symbol|null>(null),running=useRef(false);
  const load=useCallback(async(request:TeamAvailabilityRequest,token=scope.current)=>{
    if(!token||scope.current!==token||running.current)return;
    running.current=true;setBusy(true);setMessage("");
    try{
      const {from,until}=sharedAvailabilityWindow(weekStart,weekEnd);
      const result=await window.desktop.cloud.teamAvailability(workspaceId,from,until,request);
      if(scope.current!==token)return;
      if(result.kind==="ready"&&result.accountId===userId){
        setSlots(result.items);
        const attempt=pendingRef.current;
        if(attempt&&result.items.some(item=>item.id===attempt.id&&item.userId===userId&&
          item.startsAt===attempt.startsAt&&item.endsAt===attempt.endsAt)){
          pendingRef.current=null;setPending(null);setStart("");setEnd("");
        }
        if(request.kind==="share")setMessage("已共享给当前小组。");
        if(request.kind==="withdraw")setMessage("已撤回该时段。");
      }else{
        setSlots(null);setMessage(result.kind==="unavailable"?"此项目尚未启用空闲时段共享。":"未确认状态，请刷新核对。");
      }
    }catch{
      if(scope.current===token){setSlots(null);setMessage("无法核对共享时段，已隐藏旧结果。");}
    }finally{
      if(scope.current===token){running.current=false;setBusy(false);}
    }
  },[weekStart,weekEnd,workspaceId,userId]);
  useEffect(()=>{
    const token=Symbol();
    scope.current=token;running.current=false;setSlots(null);
    void load({kind:"list"},token);
    const timer=window.setInterval(()=>{if(!document.hidden)void load({kind:"list"},token);},30_000);
    return()=>{scope.current=null;window.clearInterval(timer);};
  },[load]);
  function share(event:FormEvent){
    event.preventDefault();
    if(running.current||!slots)return;
    try{
      const request=pending??{kind:"share",id:crypto.randomUUID(),
        startsAt:sharedLocalInstant(day,start),endsAt:sharedLocalInstant(day,end)};
      if(!pending&&(Date.parse(request.startsAt)<=Date.now()||request.endsAt<=request.startsAt||
        Date.parse(request.endsAt)-Date.parse(request.startsAt)>8*3600000)){
        setMessage("请选未来的时段，结束要晚于开始，最长 8 小时。");return;
      }
      pendingRef.current=request;setPending(request);void load(request);
    }catch(e){setMessage(e instanceof Error?e.message:"请核对共享时段。");}
  }
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clock=new Intl.DateTimeFormat("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
  const names=new Map(members.filter(member=>member.workspace_id===workspaceId)
    .map(member=>[member.user_id,member.display_name]));
  return <section className="team-milestones" aria-label="主动共享的空闲时间">
    <div className="panel-heading"><h3>主动共享的空闲时间</h3>
      <button type="button" className="text-button" disabled={busy} onClick={()=>void load({kind:"list"})}>刷新时段</button>
    </div>
    <p className="privacy-note">仅小组成员可见你明确共享的开始和结束时刻。不会读取个人日历；没共享不代表没空。按本机时区 {zone} 显示。</p>
    {message&&<p role="status">{message}</p>}
    {slots&&<>
      {slots.length===0&&<p className="empty-state">这周暂无主动共享的时段。</p>}
      <ul className="team-milestone-items">{slots.map(slot=><li key={slot.id}>
        <strong>{slot.userId===userId?"我":names.get(slot.userId)??"小组成员"}</strong>{" · "}
        <time dateTime={slot.startsAt}>{clock.format(new Date(slot.startsAt))}</time>{" 至 "}
        <time dateTime={slot.endsAt}>{clock.format(new Date(slot.endsAt))}</time>
        {slot.userId===userId&&<button type="button" className="small-button" disabled={busy}
          onClick={()=>void load({kind:"withdraw",id:slot.id})}>撤回共享</button>}
      </li>)}</ul>
      <form className="cloud-form" onSubmit={share}>
        <label>日期<input type="date" min={weekStart} max={weekEnd} value={day} required
          readOnly={busy||Boolean(pending)} onChange={event=>setDay(event.target.value)}/></label>
        <label>开始<input type="time" value={start} required
          readOnly={busy||Boolean(pending)} onChange={event=>setStart(event.target.value)}/></label>
        <label>结束<input type="time" value={end} required
          readOnly={busy||Boolean(pending)} onChange={event=>setEnd(event.target.value)}/></label>
        <button type="submit" className="secondary-button" disabled={busy||!start||!end}>
          {pending?"重试共享同一时段":"共享给当前小组"}</button>
      </form>
    </>}
  </section>;
}
