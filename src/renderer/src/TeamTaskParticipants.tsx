import {useEffect,useRef,useState,type FormEvent} from "react";
import type {SharedMember,SharedTask} from "../../shared/cloud-model";

export default function TeamTaskParticipants({task,members,busy,editable,onChanged}:{
  task:SharedTask;members:readonly SharedMember[];busy:boolean;editable:boolean;onChanged:()=>Promise<void>;
}){
  const [draft,setDraft]=useState<{base:string[];selected:string[]}|null>(null);
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState("");
  const running=useRef(false),alive=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const roster=task.participantIds??[];
  const options=members.filter(member=>member.workspace_id===task.workspace_id&&
    member.user_id!==task.assigned_to&&member.user_id!==task.review?.reviewer_id);
  const stale=draft&&draft.base.join(",")!==roster.join(",");
  const blocked=busy||saving||!editable||Boolean(stale);
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!draft||blocked||running.current)return;
    running.current=true;setSaving(true);setMessage("");
    try{
      const result=await window.desktop.cloud.taskParticipants(task.workspace_id,task.id,draft.base,draft.selected);
      if(alive.current){
        setDraft(null);
        setMessage(result.kind==="ready"?"共同执行者已保存。":
          result.kind==="unavailable"?"此项目尚未启用多人分工。":"未确认更改，请以刷新后的名单为准。");
      }
      await onChanged();
    }catch{
      if(alive.current){setDraft(null);setMessage("未能核对名单或权限，请刷新小组后再操作。");}
    }finally{running.current=false;if(alive.current)setSaving(false);}
  }
  return <div className="team-task-checklist">
    <small>共同执行者：{roster.length?roster.map(id=>options.find(member=>member.user_id===id)?.display_name??"小组成员").join("、"):"无"}</small>
    {editable&&!draft&&<button type="button" className="small-button" disabled={busy||saving}
      onClick={()=>{setDraft({base:[...roster],selected:[...roster]});setMessage("");}}>编辑共同执行者</button>}
    {editable&&draft&&<form onSubmit={submit}>
      <fieldset disabled={blocked}><legend>共同执行者（不改变主负责人或验收人）</legend>
        {options.map(member=><label key={member.user_id}><input type="checkbox"
          checked={draft.selected.includes(member.user_id)}
          disabled={!draft.selected.includes(member.user_id)&&draft.selected.length>=4}
          onChange={event=>setDraft({base:draft.base,selected:event.target.checked
            ?[...draft.selected,member.user_id]:draft.selected.filter(id=>id!==member.user_id)})}/>
          {" "+member.display_name}</label>)}
      </fieldset>
      {stale&&<p role="status">名单已变化，请取消并重新打开。</p>}
      <button type="submit" className="small-button" disabled={blocked}>保存名单</button>
      <button type="button" className="text-button" disabled={saving} onClick={()=>setDraft(null)}>取消</button>
    </form>}
    {message&&<p role="status">{message}</p>}
  </div>;
}
