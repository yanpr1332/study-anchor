import {useEffect,useRef,useState,type FormEvent} from "react";
import type {LocalTask} from "../../shared/local-model";
import {MAX_TASK_DEPENDENCIES,type TaskDependency,type TaskDependencyMutation} from "../../shared/task-dependency-model";

const stateNames:Record<TaskDependency["state"],string>={
  ready:"已完成",unfinished:"尚未完成",hidden:"已隐藏",missing:"已删除",
};

export default function TaskDependencies({taskId,tasks,disabled,onChanged}:{
  taskId:string;tasks:readonly LocalTask[];disabled:boolean;onChanged:()=>Promise<void>;
}){
  const [rows,setRows]=useState<TaskDependency[]|null>(null);
  const [choice,setChoice]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [retry,setRetry]=useState(0);
  const inFlight=useRef(false);
  const generation=useRef(0);
  const fail=(reason:unknown)=>setError(reason instanceof Error?reason.message:"前置任务操作未完成，请重试。");

  useEffect(()=>{
    let active=true;
    const marker=++generation.current;
    void window.desktop.tasks.dependencies(taskId).then(result=>{
      if(active&&generation.current===marker)setRows(result);
    }).catch(reason=>{if(active&&generation.current===marker)fail(reason);});
    return()=>{active=false;};
  },[taskId,tasks,retry]);

  async function mutate(input:TaskDependencyMutation):Promise<void>{
    if(disabled||inFlight.current)return;
    inFlight.current=true;++generation.current;setBusy(true);setError("");setNotice("");
    try{
      setRows(await window.desktop.tasks.mutateDependency(input));
      if(input.action==="add")setChoice("");
      setNotice(input.action==="add"?"已添加前置任务。":"已移除依赖。");
      try{await onChanged();}
      catch{setError("依赖已保存，但任务列表未能刷新。可重新载入。");}
    }catch(reason){fail(reason);}
    finally{inFlight.current=false;setBusy(false);}
  }

  const locked=disabled||busy;
  const candidates=tasks.filter(task=>task.id!==taskId&&task.visible&&!rows?.some(d=>d.prerequisiteId===task.id));
  function add(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(candidates.some(task=>task.id===choice))void mutate({action:"add",taskId,prerequisiteId:choice});
  }

  return <section className="task-subtasks" aria-label="本机前置任务">
    <h3>本机前置任务</h3>
    <p className="privacy-note">所选前置任务全部完成后，才能为当前任务新增学习时间。已确认的时间不动，依赖不上传或同步。</p>
    {notice&&<p role="status" className="success-text">{notice}</p>}
    {error&&<div role="alert" className="error-message">{error}{" "}
      <button type="button" className="small-button" disabled={locked} onClick={()=>{
        setError("");setNotice("");setRetry(n=>n+1);
        void onChanged().catch(fail);
      }}>重新载入</button>
    </div>}
    {rows===null&&!error&&<p role="status">正在加载前置任务…</p>}
    {rows&&<>
      {!rows.length&&<p className="empty-state">尚无前置任务。</p>}
      {!!rows.length&&<ul>{rows.map(row=><li key={row.id}>
        <span>{row.title??"不可用的前置任务"}</span>{" "}<small>{stateNames[row.state]}</small>
        <div className="button-row"><button type="button" className="small-button" disabled={locked}
          aria-label={"移除依赖 "+(row.title??stateNames[row.state])}
          onClick={()=>void mutate({action:"remove",taskId,id:row.id})}>移除依赖</button></div>
      </li>)}</ul>}
      {rows.length>=MAX_TASK_DEPENDENCIES?<p>每个任务最多添加 {MAX_TASK_DEPENDENCIES} 个前置任务。</p>:
        candidates.length===0?<p>没有其他可添加的任务。</p>:
        <form onSubmit={add}>
          <label>选择前置任务
            <select value={choice} disabled={locked} onChange={event=>setChoice(event.target.value)}>
              <option value="">请选择</option>
              {candidates.map(task=><option key={task.id} value={task.id}>
                {task.title}{task.dueDate?" · "+task.dueDate:""}{task.completed?" · 已完成":""}
              </option>)}
            </select>
          </label>
          <button type="submit" disabled={locked||!candidates.some(t=>t.id===choice)} className="small-button">添加依赖</button>
        </form>}
    </>}
  </section>;
}
