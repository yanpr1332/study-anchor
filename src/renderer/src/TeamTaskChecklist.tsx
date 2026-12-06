import {useEffect,useRef,useState,type FormEvent} from "react";
import type {SharedChecklistRequest,SharedChecklistResult,SharedTask} from "../../shared/cloud-model";

type Ready=Extract<SharedChecklistResult,{kind:"ready"}>;

export default function TeamTaskChecklist({task}:{task:SharedTask}){
  const [open,setOpen]=useState(false);
  const [state,setState]=useState<Ready|null>(null);
  const [draft,setDraft]=useState("");
  const [attempt,setAttempt]=useState<{id:string;title:string}|null>(null);
  const [removeId,setRemoveId]=useState<string|null>(null);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const running=useRef(false),alive=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const editable=state?.editable&&!task.completed&&task.review?.state!=="submitted"&&task.review?.state!=="approved";
  async function apply(request:SharedChecklistRequest){
    if(running.current)return;
    running.current=true;setBusy(true);setMessage("");
    try{
      const next=await window.desktop.cloud.taskChecklist(task.workspace_id,task.id,request);
      if(!alive.current)return;
      if(next.kind==="ready"){
        setState(next);
        if(request.kind==="add"||(attempt&&next.items.some(item=>item.id===attempt.id&&item.title===attempt.title))){
          setAttempt(null);setDraft("");
        }
        if(request.kind!=="list")setMessage("子任务已更新。");
        setRemoveId(null);
      }else{
        setState(null);
        setMessage(next.kind==="unavailable"?"该项目尚未启用共享子任务。":"未确认更新。请刷新核对后再操作。");
      }
    }catch{
      if(alive.current){setState(null);setMessage("无法核对共享子任务，已隐藏旧结果。");}
    }finally{running.current=false;if(alive.current)setBusy(false);}
  }
  function add(event:FormEvent){
    event.preventDefault();
    if(!editable||!draft.trim()||running.current)return;
    const operation=attempt??{id:crypto.randomUUID(),title:draft.trim()};
    setAttempt(operation);void apply({kind:"add",...operation});
  }
  return <div className="team-task-checklist">
    <button type="button" className="small-button" aria-expanded={open} disabled={busy}
      aria-label={(open?"收起子任务：":"查看子任务：")+task.title}
      onClick={()=>{if(open){setOpen(false);setState(null);setRemoveId(null);}else{setOpen(true);void apply({kind:"list"});}}}>
      {open?"收起子任务":"子任务"}</button>
    {open&&<div aria-label={"共享子任务："+task.title}>
      <button type="button" className="text-button" disabled={busy} onClick={()=>void apply({kind:"list"})}>刷新子任务</button>
      {message&&<p role="status">{message}</p>}
      {state&&<>
        <p>子任务完成 {state.items.filter(item=>item.done).length} / {state.items.length}，不会自动完成或验收主任务。</p>
        <div>{state.items.map(item=><div key={item.id} className="team-subtask-row">
          <label><input type="checkbox" checked={item.done} disabled={busy||!editable}
            onChange={event=>void apply({kind:"set",id:item.id,revision:item.revision,done:event.target.checked})}/>
            {" "+item.title}</label>
          {editable&&(removeId===item.id?<>
            <button type="button" className="small-button" disabled={busy}
              onClick={()=>void apply({kind:"remove",id:item.id,revision:item.revision})}>确认移除</button>
            <button type="button" className="text-button" onClick={()=>setRemoveId(null)}>取消</button>
          </>:<button type="button" className="text-button" disabled={busy}
            aria-label={"移除子任务："+item.title} onClick={()=>setRemoveId(item.id)}>移除</button>)}
        </div>)}</div>
        {editable&&state.items.length<30&&<form onSubmit={add}>
          <label>新增子任务<input required maxLength={120} value={draft} readOnly={busy||attempt!==null}
            onChange={event=>setDraft(event.target.value)}/></label>
          <button type="submit" className="small-button" disabled={busy||!draft.trim()}>{attempt?"重试同一项":"添加子任务"}</button>
        </form>}
        {editable&&state.items.length>=30&&<small>已达到 30 项上限。</small>}
        {!editable&&<small>仅所有者、创建人或执行者可修改；待验收或已完成时只读。</small>}
      </>}
    </div>}
  </div>;
}
