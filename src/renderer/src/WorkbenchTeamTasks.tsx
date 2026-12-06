import { useEffect,useState } from "react";
import type { MySharedTaskPreview,MySharedTaskReference,SharedTaskReviewState } from "../../shared/cloud-model";
import { formatDueDate } from "./calendar";

const reviewLabel:Record<SharedTaskReviewState,string>={
  ready:"待提交成果",submitted:"待验收",returned:"已退回",approved:"验收通过",
};
type View={state:"loading"|"unavailable"}|{state:"ready";data:MySharedTaskPreview};

export function MySharedTaskRows({preview,open}:{
  preview:MySharedTaskPreview;open:(task:MySharedTaskReference)=>void;
}){
  if(!preview.items.length)return <p className="wb-empty">暂无你负责或参与的共享任务。</p>;
  return <>
    <ul className="wb-entries">{preview.items.map(task=><li key={task.workspaceId+":"+task.id} className="wb-task-row">
      <div className="wb-entry-body">
        <strong>{task.title}</strong>
        <small>{task.workspaceName} · {formatDueDate(task.dueDate)} ·
          {task.role==="participant"?" 共同参与 ·":""}
          {" "+(task.reviewState?reviewLabel[task.reviewState]:task.completed?"已完成":"未完成")}</small>
      </div>
      <button type="button" className="text-button" aria-label={"在小组中打开："+task.title}
        onClick={()=>open(task)}>打开小组</button>
    </li>)}</ul>
    {preview.hasMore&&<p className="wb-intro">仅预览前 20 项，其余请在对应小组查看。</p>}
  </>;
}

export default function WorkbenchTeamTasks({accountId,open}:{accountId:string;open:(task:MySharedTaskReference)=>void}){
  const [view,setView]=useState<View>({state:"loading"});
  const [retry,setRetry]=useState(0);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true,inFlight=false;
    setView({state:"loading"});
    async function refresh(){
      if(!active||inFlight)return;
      inFlight=true;setBusy(true);
      try{
        const data=await window.desktop.cloud.mySharedTasks();
        if(active)setView(data.accountId===accountId?{state:"ready",data}:{state:"unavailable"});
      }catch{
        // Do not show a stale task list after a failed authorization/network check.
        if(active)setView({state:"unavailable"});
      }finally{
        inFlight=false;if(active)setBusy(false);
      }
    }
    void refresh();
    const timer=window.setInterval(()=>{if(!document.hidden)void refresh();},30_000);
    const focus=()=>void refresh();
    window.addEventListener("focus",focus);
    return()=>{active=false;window.clearInterval(timer);window.removeEventListener("focus",focus);};
  },[accountId,retry]);
  return <div className="wb-team-tasks">
    <div className="wb-card-header">
      <strong>我负责或参与的共享任务</strong>
      <button type="button" className="text-button" disabled={busy} onClick={()=>setRetry(n=>n+1)}>刷新任务</button>
    </div>
    {view.state==="ready"?<MySharedTaskRows preview={view.data} open={open}/>:
      <p role="status" className="wb-empty">{view.state==="loading"?"正在核对我的共享任务…":"未能核对共享任务，已隐藏此前结果。"}</p>}
    <small>只显示当前账号负责或参与的共享任务，不会复制到个人待办或日历。</small>
  </div>;
}
