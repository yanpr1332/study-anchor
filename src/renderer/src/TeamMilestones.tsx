import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import type {SharedMilestoneRequest,SharedMilestoneResult} from "../../shared/cloud-model";

type Ready=Extract<SharedMilestoneResult,{kind:"ready"}>;
type Draft=Extract<SharedMilestoneRequest,{kind:"add"}>;

export default function TeamMilestones({workspaceId,weekStart,weekEnd}:{
  workspaceId:string;weekStart:string;weekEnd:string;
}){
  const [ready,setReady]=useState<Ready|null>(null);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [title,setTitle]=useState("");
  const [dueDate,setDueDate]=useState(weekStart);
  const [pending,setPending]=useState<Draft|null>(null);
  const pendingRef=useRef<Draft|null>(null);
  const session=useRef<symbol|null>(null),running=useRef(false);
  const refresh=useCallback(async(request:SharedMilestoneRequest,token=session.current)=>{
    if(!token||token!==session.current||running.current)return;
    running.current=true;setBusy(true);setMessage("");
    try{
      const result=await window.desktop.cloud.milestoneWeek(workspaceId,weekStart,request);
      if(session.current!==token)return;
      if(result.kind==="ready"){
        setReady(result);
        const queued=pendingRef.current;
        if(queued&&result.items.some(item=>item.id===queued.id&&item.title===queued.title&&item.dueDate===queued.dueDate)){
          pendingRef.current=null;setPending(null);setTitle("");
        }
        if(request.kind!=="list")setMessage("里程碑已更新。");
      }else{
        setReady(null);setMessage(result.kind==="unavailable"?"此项目尚未启用团队里程碑。":"未确认更新，请先刷新核对。");
      }
    }catch{
      if(session.current===token){setReady(null);setMessage("未能核对里程碑，已隐藏旧记录。");}
    }finally{
      if(session.current===token){running.current=false;setBusy(false);}
    }
  },[workspaceId,weekStart]);
  useEffect(()=>{
    const token=Symbol();
    session.current=token;running.current=false;setReady(null);
    void refresh({kind:"list"},token);
    return()=>{session.current=null;};
  },[refresh]);
  function create(event:FormEvent){
    event.preventDefault();
    if(!ready?.editable||!title.trim()||running.current)return;
    const request=pending??{kind:"add",id:crypto.randomUUID(),title:title.trim(),dueDate};
    pendingRef.current=request;setPending(request);void refresh(request);
  }
  return <section className="team-milestones" aria-label="团队里程碑">
    <div className="panel-heading"><h3>本周团队里程碑</h3>
      <button className="text-button" type="button" disabled={busy}
        onClick={()=>void refresh({kind:"list"})}>刷新里程碑</button></div>
    <small>小组共享的日期与状态，不会写入个人日历。</small>
    {message&&<p role="status">{message}</p>}
    {ready&&<>
      <p>本周已完成 {ready.items.filter(item=>item.completed).length} / {ready.items.length}</p>
      {ready.items.length===0&&<p className="empty-state">本周没有团队里程碑。</p>}
      <ul className="team-milestone-items">{ready.items.map(item=><li key={item.id}>
        <strong>{item.title}</strong>{" · "}<time dateTime={item.dueDate}>{item.dueDate}</time>
        {" · "}{item.completed?"已完成":"未完成"}
        {ready.editable&&<button type="button" className="small-button" disabled={busy}
          aria-label={(item.completed?"恢复里程碑：":"完成里程碑：")+item.title}
          onClick={()=>void refresh({kind:"set",id:item.id,revision:item.revision,completed:!item.completed})}>
          {item.completed?"恢复为未完成":"标记完成"}</button>}
      </li>)}</ul>
      {ready.editable&&ready.items.length<50&&<form className="cloud-form" onSubmit={create}>
        <label>里程碑名称<input required maxLength={120} value={title} readOnly={busy||Boolean(pending)}
          onChange={event=>setTitle(event.target.value)}/></label>
        <label>日期<input type="date" required min={weekStart} max={weekEnd} value={dueDate} readOnly={busy||Boolean(pending)}
          onChange={event=>setDueDate(event.target.value)}/></label>
        <button type="submit" className="secondary-button" disabled={busy||!title.trim()}>
          {pending?"重试同一里程碑":"添加里程碑"}</button>
      </form>}
      {ready.editable&&ready.items.length>=50&&<p>该周已达到 50 项上限。</p>}
    </>}
  </section>;
}
