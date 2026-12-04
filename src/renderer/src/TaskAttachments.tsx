import {useEffect,useRef,useState} from "react";
import {MAX_TASK_ATTACHMENTS,type TaskAttachment} from "../../shared/task-attachment-model";

function sizeLabel(bytes:number):string{
  if(bytes<1024)return bytes+" B";
  if(bytes<1024**2)return (bytes/1024).toFixed(1)+" KiB";
  return (bytes/1024**2).toFixed(1)+" MiB";
}

export default function TaskAttachments({taskId,disabled}:{taskId:string;disabled:boolean}){
  const [rows,setRows]=useState<TaskAttachment[]|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [attempt,setAttempt]=useState(0);
  const inFlight=useRef(false);
  function fail(reason:unknown):void{
    setError(reason instanceof Error?reason.message:"附件操作未完成，请重试。");
  }

  useEffect(()=>{
    let active=true;
    void window.desktop.tasks.attachments(taskId).then(result=>{
      if(active)setRows(result);
    }).catch(reason=>{if(active)fail(reason);});
    return()=>{active=false;};
  },[taskId,attempt]);

  async function run(work:()=>Promise<void>):Promise<void>{
    if(disabled||inFlight.current)return;
    inFlight.current=true;setBusy(true);setError("");setNotice("");
    try{await work();}
    catch(reason){fail(reason);}
    finally{inFlight.current=false;setBusy(false);}
  }

  const locked=disabled||busy;
  return <section className="task-subtasks" aria-label="本机任务附件">
    <header><h3>本机任务附件</h3>{rows&&<small>{rows.length}/{MAX_TASK_ATTACHMENTS} 份</small>}</header>
    <p className="privacy-note">选择文件后保存一份本机副本，不修改原文件，不上传到 Canvas，也不参与同步。支持 PDF、常用图片、文本和 Office 文件，每份不超过 10 MiB。</p>
    {notice&&<p role="status" className="success-text">{notice}</p>}
    {error&&<div role="alert" className="error-message">{error}{" "}
      <button type="button" className="small-button" disabled={locked} onClick={()=>{
        setError("");setNotice("");setRows(null);setAttempt(n=>n+1);
      }}>重新载入附件</button>
    </div>}
    {rows===null&&!error&&<p role="status">正在加载附件…</p>}
    {rows&&<>
      {!rows.length&&<p className="empty-state">还没有附件。</p>}
      {!!rows.length&&<ul>{rows.map(row=><li key={row.id}>
        <bdi>{row.name}</bdi> <small>{sizeLabel(row.bytes)}</small>
        <div className="button-row">
          <button type="button" className="small-button" disabled={locked} aria-label={"另存副本 "+row.name}
            onClick={()=>void run(async()=>{
              if(await window.desktop.tasks.exportAttachment({taskId,id:row.id}))setNotice("已另存附件副本。");
            })}>另存副本</button>
          <button type="button" className="small-button" disabled={locked} aria-label={"移除附件 "+row.name}
            onClick={()=>{
              if(window.confirm("从任务中移除「"+row.name+"」？原文件和已另存的副本不会改变。"))
                void run(async()=>{
                  setRows(await window.desktop.tasks.removeAttachment({taskId,id:row.id}));
                  setNotice("已移除附件。");
                });
            }}>移除</button>
        </div>
      </li>)}</ul>}
      <button type="button" className="small-button" disabled={locked||rows.length>=MAX_TASK_ATTACHMENTS}
        onClick={()=>void run(async()=>{
          const result=await window.desktop.tasks.pickAttachment(taskId);
          if(result){setRows(result);setNotice("已添加本机附件。");}
        })}>选择文件并添加</button>
    </>}
  </section>;
}
