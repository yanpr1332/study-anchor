import { useEffect,useRef,useState,type FormEvent } from "react";
import type { SharedTask,SharedTaskReview,SharedTaskReviewAction,SharedTaskReviewEvent } from "../../shared/cloud-model";

const label={ready:"待提交成果",submitted:"待验收",returned:"已退回，可重新提交",approved:"验收通过"};
const actionLabel={submit:"提交成果",approve:"通过",return:"退回"};

interface Props {
  task:SharedTask;
  review:SharedTaskReview;
  self:string|null;
  reviewerName:string;
  disabled:boolean;
  onChanged:()=>Promise<void>;
}

export default function TeamTaskReview({task,review,self,reviewerName,disabled,onChanged}:Props){
  const [action,setAction]=useState<SharedTaskReviewAction|null>(null);
  const [note,setNote]=useState("");
  const [events,setEvents]=useState<SharedTaskReviewEvent[]|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [unknownAt,setUnknownAt]=useState<number|null>(null);
  const running=useRef(false);
  const alive=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const mayReview=self===review.reviewer_id&&review.state==="submitted";
  const sawCurrentSubmission=events?.[0]?.revision===review.revision&&events[0].action==="submit";
  const options:SharedTaskReviewAction[]=
    self!==null&&self===task.assigned_to&&self!==review.reviewer_id&&(review.state==="ready"||review.state==="returned")
      ?["submit"]: mayReview&&sawCurrentSubmission
        ?(task.assigned_to?["approve","return"]:["return"]):[];
  async function showHistory(older:boolean){
    if(disabled||running.current)return;
    running.current=true;setBusy(true);setMessage("");
    try{
      const before=older?events?.at(-1)?.revision:undefined;
      const result=await window.desktop.cloud.taskReview(task.workspace_id,task.id,{kind:"history",before});
      if(alive.current&&result.kind==="history")
        setEvents(previous=>older?[...(previous??[]),...result.events]:result.events);
    }catch{if(alive.current)setMessage("无法读取验收记录，请先核对网络和小组权限。");}
    finally{running.current=false;if(alive.current)setBusy(false);}
  }
  async function change(event:FormEvent){
    event.preventDefault();
    if(!action||!options.includes(action)||disabled||running.current||unknownAt===review.revision||!note.trim())return;
    running.current=true;setBusy(true);setMessage("");
    const revision=review.revision;
    try{
      await window.desktop.cloud.taskReview(task.workspace_id,task.id,{kind:"transition",action,revision,note});
      if(alive.current){setAction(null);setNote("");setEvents(null);setMessage("服务器已确认验收状态更新。");}
    }catch{
      if(alive.current){
        setUnknownAt(revision);setMessage("未确认操作结果。已尝试刷新，请核对状态后再提交。");
      }
    }
    // Refresh only; never resend an uncertain write.
    try{await onChanged();if(alive.current)setUnknownAt(null);}
    catch{if(alive.current)setMessage("暂未刷新，请使用「立即刷新小组」查验状态。");}
    finally{running.current=false;if(alive.current)setBusy(false);}
  }
  const locked=disabled||busy||unknownAt===review.revision;
  return <div className="team-review-controls">
    <p><strong>{label[review.state]}</strong><small>验收负责人：{reviewerName}</small></p>
    <div className="button-row">
      {options.map(option=><button key={option} type="button" className="small-button" disabled={locked}
        onClick={()=>{setAction(option);setNote("");}}>{actionLabel[option]}</button>)}
      {review.revision>0&&<button type="button" className="small-button" disabled={disabled||busy}
        onClick={()=>void showHistory(false)}>{mayReview&&!sawCurrentSubmission?"查看本次成果":"查看验收记录"}</button>}
    </div>
    {action&&options.includes(action)&&<form onSubmit={event=>void change(event)}>
      <label>{action==="submit"?"成果链接或说明":"验收意见"}<textarea value={note} required maxLength={1000}
        disabled={locked} onChange={event=>setNote(event.target.value)} /></label>
      <button type="submit" className="small-button" disabled={locked||!note.trim()}>确认{actionLabel[action]}</button>
      <button type="button" className="small-button" onClick={()=>{setAction(null);setNote("");}}>取消</button>
    </form>}
    {message&&<p role="status">{message}</p>}
    {events&&<div aria-label="验收记录">
      {events.length===0&&<p>没有可见的验收记录。</p>}
      {events.map(entry=><div key={entry.revision}>
        <small>第 {entry.revision} 步 · {actionLabel[entry.action]}</small>
        <p>{entry.note}</p>
      </div>)}
      {events.at(-1)&&events.at(-1)!.revision>1&&<button type="button" className="small-button"
        disabled={disabled||busy} onClick={()=>void showHistory(true)}>加载更早验收记录</button>}
    </div>}
  </div>;
}
