import {useEffect,useRef,useState,type FormEvent} from "react";
import type {SharedMember,SharedTaskComment,SharedTaskCommentCursor} from "../../shared/cloud-model";

type Props={workspaceId:string;taskId:string;taskTitle:string;userId:string;members:readonly SharedMember[]};
type Pending={id:string;body:string};

export default function TeamTaskComments({workspaceId,taskId,taskTitle,userId,members}:Props){
  const [open,setOpen]=useState(false);
  const [enabled,setEnabled]=useState(false);
  const [comments,setComments]=useState<SharedTaskComment[]>([]);
  const [next,setNext]=useState<SharedTaskCommentCursor|null>(null);
  const [draft,setDraft]=useState("");
  const [pending,setPending]=useState<Pending|null>(null);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const running=useRef(false),alive=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);

  function acknowledge(comment:SharedTaskComment){
    setPending(null);setDraft("");
    setMessage("服务器已确认评论发布。");
    setComments(rows=>[comment,...rows.filter(item=>item.id!==comment.id)]);
  }
  function unavailable(){
    setEnabled(false);setComments([]);setNext(null);
    setMessage("尚未启用任务评论，或当前无法访问。没有转发到群聊。");
  }
  async function load(before?:SharedTaskCommentCursor){
    if(running.current)return;
    running.current=true;setBusy(true);setMessage("");
    try{
      const result=await window.desktop.cloud.taskComments(workspaceId,taskId,{kind:"list",before});
      if(!alive.current)return;
      if(result.kind!=="list"){unavailable();return;}
      setEnabled(true);setNext(result.next);
      setComments(rows=>before?[...rows,...result.comments.filter(c=>!rows.some(old=>old.id===c.id))]:result.comments);
      const confirmed=pending&&result.comments.find(c=>c.id===pending.id&&c.author_id===userId&&c.body===pending.body);
      if(confirmed){setPending(null);setDraft("");setMessage("已在相同任务中查到这条评论。");}
    }catch{
      if(alive.current){
        setEnabled(false);setComments([]);setNext(null);
        setMessage("未能核对任务评论，已隐藏此前结果。");
      }
    }finally{running.current=false;if(alive.current)setBusy(false);}
  }
  async function post(event:FormEvent){
    event.preventDefault();
    if(running.current||!enabled||(!pending&&!draft.trim()))return;
    const request=pending??{id:crypto.randomUUID(),body:draft.trim()};
    setPending(request);running.current=true;setBusy(true);setMessage("");
    try{
      const result=await window.desktop.cloud.taskComments(workspaceId,taskId,{kind:"post",...request});
      if(!alive.current)return;
      if(result.kind==="posted")acknowledge(result.comment);
      else if(result.kind==="unavailable")unavailable();
      else setMessage("发布结果未确认。先刷新核对；如需重试，会使用同一条评论编号。");
    }catch{
      if(alive.current){
        setEnabled(false);setComments([]);setNext(null);
        setMessage("未能核对发布结果或权限。请先刷新，不能将此评论视为已发送。");
      }
    }finally{running.current=false;if(alive.current)setBusy(false);}
  }
  return <div className="team-task-comments">
    <button type="button" className="small-button" disabled={busy} aria-expanded={open}
      aria-label={(open?"收起任务评论：":"查看任务评论：")+taskTitle}
      onClick={()=>{if(open){setOpen(false);setComments([]);setNext(null);setEnabled(false);}else{setOpen(true);void load();}}}>
      {open?"收起评论":"任务评论"}
    </button>
    {open&&<div aria-label={"任务评论："+taskTitle}>
      <button type="button" className="text-button" disabled={busy} onClick={()=>void load()}>刷新评论</button>
      {message&&<p role="status">{message}</p>}
      {enabled&&<>
        {comments.length===0&&<p>暂无评论。</p>}
        {comments.map(item=><article key={item.id}>
          <small>{item.author_id===userId?"我":members.find(m=>m.workspace_id===workspaceId&&m.user_id===item.author_id)?.display_name??"小组成员"}
            {" · "}<time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("zh-CN")}</time></small>
          <p>{item.body}</p>
        </article>)}
        {next&&<button type="button" className="text-button" disabled={busy} onClick={()=>void load(next)}>加载更早评论</button>}
        <form onSubmit={event=>void post(event)}>
          <label>给这个任务留言<textarea rows={2} required maxLength={2000} value={draft}
            readOnly={busy||pending!==null} onChange={event=>setDraft(event.target.value)} /></label>
          <button type="submit" className="small-button" disabled={busy||(!pending&&!draft.trim())}>
            {busy?"正在处理…":pending?"重试同一条评论":"发布评论"}
          </button>
        </form>
      </>}
    </div>}
  </div>;
}
