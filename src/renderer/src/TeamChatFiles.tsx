import {useEffect,useRef,useState} from "react";
import {CHAT_FILE_FALLBACK_TEXT,type ChatFileMessageDraft,type ChatFileReference} from "../../shared/team-chat-files";
import type {TeamFileItem} from "../../shared/team-files";

export function useChatFileRefs(workspace:string|null,userId:string|null,ids:string[],enabled:boolean){
  const messageIds=ids.join(",");
  const key=enabled&&workspace&&userId?workspace+"|"+userId+"|"+messageIds:"";
  const [loaded,setLoaded]=useState<{key:string;items:Map<string,ChatFileReference>}|null>(null);
  useEffect(()=>{
    if(!key||!workspace||!messageIds){setLoaded(null);return;}
    const ids=messageIds.split(",");
    let active=true,busy=false;
    async function load(){
      if(busy||!active||!workspace)return;
      busy=true;
      try{
        const refs=new Map<string,ChatFileReference>();
        for(let n=0;n<ids.length&&active;n+=100){
          const r=await window.desktop.cloud.chatFiles(workspace,ids.slice(n,n+100));
          if(!active)return;
          if(r.kind!=="ready"){setLoaded(null);return;}
          for(const x of r.items)refs.set(x.messageId,x);
        }
        if(active)setLoaded({key,items:refs});
      }catch{if(active)setLoaded(null);}
      finally{busy=false;}
    }
    void load();const timer=window.setInterval(()=>void load(),10000);
    return ()=>{active=false;window.clearInterval(timer);};
  },[key,messageIds,workspace]);
  return loaded?.key===key?loaded.items:null;
}

export function ChatFileSave({workspace,file}:{workspace:string;file:ChatFileReference}){
  const [busy,setBusy]=useState(false),[status,setStatus]=useState("");
  const locked=useRef(false);
  async function save(){
    if(locked.current)return;
    locked.current=true;setBusy(true);setStatus("");
    try{
      if(await window.desktop.cloud.chatFileSave(workspace,file.messageId,file.fileId,file.filename,file.sha256))
        setStatus("已保存副本。");
    }catch{setStatus("无法保存；附件可能已撤销，或目标位置已有同名文件。");}
    finally{locked.current=false;setBusy(false);}
  }
  return <div className="button-row">
    <button type="button" className="small-button" disabled={busy} onClick={()=>void save()}>
      保存附件：{file.filename}
    </button>
    {status&&<small role="status">{status}</small>}
  </div>;
}

export default function TeamChatFileComposer({workspace,disabled,onSent}:{
  workspace:string;disabled:boolean;onSent:()=>Promise<void>;
}){
  const [items,setItems]=useState<TeamFileItem[]|null>(null);
  const [fileId,setFileId]=useState(""),[body,setBody]=useState("");
  const [pending,setPending]=useState<ChatFileMessageDraft|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const active=useRef(true),locked=useRef(false);
  useEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  async function act(action:()=>Promise<void>){
    if(disabled||locked.current)return;
    locked.current=true;setBusy(true);setError("");setNotice("");
    try{await action();}
    catch{if(active.current)setError("未能确认云端结果。请先刷新聊天或在这里重试同一条消息。");}
    finally{locked.current=false;if(active.current)setBusy(false);}
  }
  async function send(){
    if(!fileId)return;
    await act(async()=>{
      const draft=pending??{id:crypto.randomUUID(),fileId,body:body.trim()||CHAT_FILE_FALLBACK_TEXT};
      setPending(draft);
      const result=await window.desktop.cloud.chatFileSend(workspace,draft);
      if(!active.current)return;
      if(result.kind==="unknown"){
        setError("尚未确认送达。重试会沿用同一个编号，不会重复发送同一条消息。");return;
      }
      if(result.kind==="unavailable"){
        setPending(null);setError("当前服务尚未安装聊天附件迁移，未改为发送纯文本。");return;
      }
      setPending(null);setNotice("云端已确认消息和附件。");setFileId("");setBody("");
      try{await onSent();}catch{
        if(active.current)setNotice("云端已确认，但列表刷新暂未完成。");
      }
    });
  }
  return <details aria-label="发送小组文件">
    <summary>在聊天中附上小组文件</summary>
    <p className="privacy-note">只引用本小组已经对所有成员开放的文件。不发送公开链接，不变更文件权限。</p>
    <button type="button" className="secondary-button" disabled={disabled||busy||!!pending} onClick={()=>void act(async()=>{
      const r=await window.desktop.cloud.teamFiles(workspace);
      if(!active.current)return;
      if(r.kind==="ready"){setItems(r.items.filter(x=>x.audience==="team"));setFileId("");}
      else setError("无法读取小组文件，请检查服务是否已更新。");
    })}>选择全组文件</button>
    {items&&<div className="cloud-form">
      <label>聊天附件 <select value={fileId} disabled={disabled||busy||!!pending} onChange={e=>setFileId(e.target.value)}>
        <option value="">请选择</option>{items.map(x=><option value={x.id} key={x.id}>
          {x.folder?x.folder+" / ":""}{x.filename}
        </option>)}
      </select></label>
      {!items.length&&<p>没有全组文件。可先在「小组文件」上传并选全组可见。</p>}
      <label>附言（可选） <textarea rows={2} maxLength={2000} value={body} disabled={disabled||busy||!!pending}
        onChange={e=>setBody(e.target.value)}/></label>
      <button type="button" className="primary-button" disabled={disabled||busy||!fileId}
        onClick={()=>void send()}>{pending?"重试同一条消息":"发送文件消息"}</button>
      {pending&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>{
        setPending(null);setFileId("");setBody("");setError("");setNotice("已清除此设备的待核对项，不会撤回可能已发出的消息。");
      }}>不再重试</button>}
    </div>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
  </details>;
}
