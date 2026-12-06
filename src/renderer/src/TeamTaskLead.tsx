import {useRef,useState} from "react";
import type {SharedMember,SharedTask,SharedTaskLeadRequest,SharedTaskLeadResult} from "../../shared/cloud-model";

export default function TeamTaskLead({task,members,disabled,onResult}:{
  task:SharedTask;members:SharedMember[];disabled:boolean;
  onResult:(status:SharedTaskLeadResult["status"])=>Promise<void>;
}){
  const [edit,setEdit]=useState<SharedTaskLeadRequest|null>(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const sending=useRef(false);
  const membersForLead=members.filter(m=>m.user_id!==task.review?.reviewer_id);
  const stale=edit&&(edit.expectedAssignee!==task.assigned_to||edit.expectedUpdated!==task.updated_at||
    edit.expectedRevision!==(task.review?.revision??null));
  if(!edit)return <button className="small-button" type="button" disabled={disabled||saving}
    aria-label={"重新指派主负责人："+task.title} onClick={()=>{
      setError("");
      setEdit({taskId:task.id,expectedAssignee:task.assigned_to,expectedUpdated:task.updated_at,
        expectedRevision:task.review?.revision??null,assignee:task.assigned_to});
    }}>重新指派</button>;

  async function save(){
    if(!edit||stale||disabled||sending.current||edit.assignee===edit.expectedAssignee||
      edit.assignee!==null&&!membersForLead.some(member=>member.user_id===edit.assignee))return;
    sending.current=true;setSaving(true);setError("");
    try{
      const result=await window.desktop.cloud.reassignTaskLead(task.workspace_id,edit);
      setEdit(null);
      await onResult(result.status);
    }catch{setError("无法重新指派，请核对成员资格和云端连接。");}
    finally{sending.current=false;setSaving(false);}
  }

  return <div className="cloud-form">
    <label>新主负责人<select value={edit.assignee??""} disabled={!!stale||disabled||saving}
      onChange={event=>{const assignee=event.target.value||null;setEdit(previous=>previous?{...previous,assignee}:null);}}>
      <option value="">暂不分配（允许认领）</option>
      {membersForLead.map(member=><option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}
    </select></label>
    {stale&&<p role="status">任务已变化，请取消后重新打开。</p>}
    {error&&<p role="alert">{error}</p>}
    <div className="button-row">
      <button className="small-button" type="button" disabled={!!stale||disabled||saving||edit.assignee===edit.expectedAssignee}
        onClick={()=>void save()}>确认重新指派</button>
      <button className="text-button" type="button" disabled={saving} onClick={()=>setEdit(null)}>取消</button>
    </div>
  </div>;
}
