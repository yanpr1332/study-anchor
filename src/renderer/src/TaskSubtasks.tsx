import {useEffect,useRef,useState,type FormEvent} from "react";
import {MAX_SUBTASK_TITLE,MAX_TASK_SUBTASKS,type LocalSubtask,type SubtaskMutation} from "../../shared/subtask-model";

function errorText(error:unknown):string{
  return error instanceof Error?error.message:"子任务操作未完成，请重试。";
}

export default function TaskSubtasks({taskId,disabled}:{
  taskId:string;disabled:boolean;
}){
  const [rows,setRows]=useState<LocalSubtask[]|null>(null);
  const [newTitle,setNewTitle]=useState("");
  const [editing,setEditing]=useState<{row:LocalSubtask;title:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const inFlight=useRef(false);

  useEffect(()=>{
    let active=true;
    void window.desktop.tasks.subtasks(taskId).then(value=>{
      if(active)setRows(value);
    }).catch(reason=>{if(active)setError(errorText(reason));});
    return()=>{active=false;};
  },[taskId]);

  async function run(work:()=>Promise<void>):Promise<void>{
    if(disabled||inFlight.current)return;
    inFlight.current=true;setBusy(true);setError("");setNotice("");
    try{await work();}
    catch(reason){setError(errorText(reason));}
    finally{inFlight.current=false;setBusy(false);}
  }
  function reload():void{
    void run(async()=>{setRows(await window.desktop.tasks.subtasks(taskId));setEditing(null);});
  }
  async function mutate(input:SubtaskMutation,message:string):Promise<void>{
    await run(async()=>{
      setRows(await window.desktop.tasks.mutateSubtask(input));
      if(input.action==="create")setNewTitle("");
      if(input.action==="rename"||input.action==="remove")setEditing(null);
      setNotice(message);
    });
  }
  function create(event:FormEvent<HTMLFormElement>):void{
    event.preventDefault();
    void mutate({action:"create",taskId,title:newTitle},"已添加子任务。");
  }
  const done=rows?.filter(row=>row.completed).length??0;
  const locked=disabled||busy;
  return <section aria-label="本机子任务" className="task-subtasks">
    <header><h3>本机子任务</h3>{rows&&<small aria-label={"已勾选 "+done+"，共 "+rows.length+" 项"}>
      {done}/{rows.length} 已勾选
    </small>}</header>
    <p className="privacy-note">子任务会单独保存，不提交给 Canvas，不参与同步，也不会自动完成原任务。</p>
    {error&&<div className="error-message" role="alert">{error}
      <button className="small-button" type="button" disabled={locked} onClick={reload}>重新载入</button>
    </div>}
    {notice&&<p className="success-text" role="status">{notice}</p>}
    {rows===null&&!error&&<p role="status">正在加载子任务…</p>}
    {rows&&<>
      {!rows.length&&<p className="empty-state">还没有子任务。</p>}
      {!!rows.length&&<ul>{rows.map(row=><li key={row.id}>
        <label className="course-switch">
          <input type="checkbox" checked={row.completed} disabled={locked||editing!==null}
            onChange={event=>void mutate({action:"complete",taskId,id:row.id,revision:row.revision,
              completed:event.target.checked},event.target.checked?"已勾选子任务。":"已取消勾选。")}/>
          <span>{row.title}</span>
        </label>
        {editing?.row.id===row.id?
          <form onSubmit={event=>{
            event.preventDefault();
            void mutate({action:"rename",taskId,id:row.id,revision:editing.row.revision,title:editing.title},"已重命名子任务。");
          }}>
            <label>新的子任务名称<input required maxLength={MAX_SUBTASK_TITLE} value={editing.title} disabled={locked}
              onChange={event=>setEditing({...editing,title:event.target.value})}/></label>
            <div className="button-row">
              <button className="small-button" type="submit" disabled={locked||!editing.title.trim()}>保存名称</button>
              <button className="small-button" type="button" disabled={locked} onClick={()=>setEditing(null)}>取消</button>
            </div>
          </form>:
          <div className="button-row">
            <button className="small-button" type="button" disabled={locked||editing!==null}
              aria-label={"重命名子任务 "+row.title} onClick={()=>setEditing({row,title:row.title})}>重命名</button>
            <button className="small-button" type="button" disabled={locked||editing!==null}
              aria-label={"删除子任务 "+row.title} onClick={()=>{
                if(window.confirm("删除子任务「"+row.title+"」？原任务和其他子任务不会改变。"))
                  void mutate({action:"remove",taskId,id:row.id,revision:row.revision},"已删除子任务。");
              }}>删除</button>
          </div>}
      </li>)}</ul>}
      {rows.length>=MAX_TASK_SUBTASKS?<p>已达到 {MAX_TASK_SUBTASKS} 个子任务的上限。</p>:
        <form onSubmit={create}>
          <label>新子任务<input required maxLength={MAX_SUBTASK_TITLE} value={newTitle}
            placeholder="例如：整理本周错题" disabled={locked||editing!==null}
            onChange={event=>setNewTitle(event.target.value)}/></label>
          <button className="small-button" type="submit" disabled={locked||editing!==null||!newTitle.trim()}>添加子任务</button>
        </form>}
    </>}
  </section>;
}
