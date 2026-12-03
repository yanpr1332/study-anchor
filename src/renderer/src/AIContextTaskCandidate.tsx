import {useState,type FormEvent} from "react";
import type {ContextTaskCandidate,ContextTaskCreateInput} from "../../shared/ai-project-context-model";
import type {LocalTask,TaskPriority} from "../../shared/local-model";

interface Props{
  candidate:ContextTaskCandidate;
  projectId:string;
  disabled:boolean;
  onCreate:(input:ContextTaskCreateInput)=>Promise<LocalTask|null>;
}

export default function AIContextTaskCandidate({candidate,projectId,disabled,onCreate}:Props){
  const [title,setTitle]=useState(candidate.title);
  const [dueDate,setDueDate]=useState("");
  const [priority,setPriority]=useState<TaskPriority>("normal");
  const [saved,setSaved]=useState<LocalTask|null>(null);
  const [dismissed,setDismissed]=useState(false);
  const [error,setError]=useState("");
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||saved||dismissed||!title.trim())return;
    setError("");
    try{
      setSaved(await onCreate({projectId,candidateId:candidate.candidateId,title,dueDate:dueDate||null,priority}));
    }catch(err){setError(err instanceof Error?err.message:"未能创建本机个人任务");}
  }
  if(dismissed)return null;
  if(saved)return <p role="status">已添加到本机个人任务：{saved.title}</p>;
  return <form className="ai-config-form" onSubmit={event=>void submit(event)}>
    <p>AI 建议 · 本轮依据：{candidate.citationIds.map(id=>"["+id+"]").join("、")}</p>
    <fieldset className="ai-context-task-fields" disabled={disabled}>
      <label>任务标题<input value={title} maxLength={120} required onChange={event=>setTitle(event.target.value)}/></label>
      <label>截止日期（可选）<input type="date" value={dueDate} onChange={event=>setDueDate(event.target.value)}/></label>
      <label>优先级<select value={priority} onChange={event=>setPriority(event.target.value as TaskPriority)}>
        <option value="low">低</option><option value="normal">普通</option><option value="high">高</option>
      </select></label>
      <div className="ai-context-task-actions">
        <button className="primary-button" type="submit" disabled={!title.trim()}>添加到个人任务…</button>
        <button type="button" onClick={()=>setDismissed(true)}>忽略此候选</button>
      </div>
    </fieldset>
    {error&&<p role="alert">{error}</p>}
  </form>;
}
