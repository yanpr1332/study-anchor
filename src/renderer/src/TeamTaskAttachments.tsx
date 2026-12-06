import {useCallback,useEffect,useRef,useState} from "react";
import type {
  TeamTaskAttachmentResult,TeamTaskAttachmentRequest,TeamTaskAttachment,
} from "../../shared/team-task-attachments";

type Ready=Extract<TeamTaskAttachmentResult,{kind:"ready"}>;
type Attach=Extract<TeamTaskAttachmentRequest,{kind:"attach"}>;
export default function TeamTaskAttachments({workspace,taskId,title}:{
  workspace:string;taskId:string;title:string;
}){
  const [open,setOpen]=useState(false),[listing,setListing]=useState<Ready|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [choose,setChoose]=useState(false),[draft,setDraft]=useState<Attach|null>(null);
  const [remove,setRemove]=useState<TeamTaskAttachment|null>(null);
  const generation=useRef(0),locked=useRef(false);
  const api=window.desktop.cloud;
  const act=useCallback(async(op:(current:()=>boolean)=>Promise<void>,quiet=false)=>{
    if(locked.current)return;
    const turn=generation.current,current=()=>generation.current===turn;
    locked.current=true;
    if(!quiet){setBusy(true);setError("");setNotice("");}
    try{await op(current);}
    catch{
      if(current()){
        setListing(null);setError("操作未能核实。请刷新，并确认你仍有权限。");
      }
    }finally{locked.current=false;if(current())setBusy(false);}
  },[]);
  const load=useCallback((request:TeamTaskAttachmentRequest,quiet=false)=>act(async current=>{
    const result=await api.taskAttachments(workspace,taskId,request);
    if(!current())return;
    if(result.kind==="unavailable"){setListing(null);setError("小组服务尚未安装任务附件迁移。");return;}
    if(result.kind!=="ready"){
      setListing(null);setError("尚未确认变更。可重试同一操作，或先刷新核对。");return;
    }
    setListing(result);setError("");
    if(!result.editable||request.kind==="attach"||request.kind==="detach"){
      setChoose(false);setDraft(null);setRemove(null);
    }
    if(request.kind==="attach")setNotice("已关联到此任务。");
    if(request.kind==="detach")setNotice("已解除关联，原小组文件仍保留。");
  },quiet),[act,api,workspace,taskId]);
  useEffect(()=>{
    if(!open||choose)return;
    void load({kind:"list"},true);
    const timer=window.setInterval(()=>void load({kind:"list"},true),10000);
    return ()=>window.clearInterval(timer);
  },[open,choose,load]);
  useEffect(()=>()=>{generation.current++;},[]);
  return <details aria-label={"附件："+title} onToggle={e=>{
    const expanded=e.currentTarget.open;
    if(!expanded){generation.current++;setListing(null);setChoose(false);setDraft(null);setRemove(null);
      setError("");setNotice("");setBusy(false);}
    setOpen(expanded);
  }}>
    <summary>任务附件{listing?"（"+listing.items.length+"）":""}</summary>
    {open&&<>
      <p className="privacy-note">只引用同一小组已向全组共享的原文件，不改变访问范围。每个任务最多 10 个。</p>
      <div className="button-row">
        <button type="button" className="small-button" disabled={busy} onClick={()=>{
          setChoose(false);void load({kind:"list"});
        }}>刷新附件</button>
        {listing?.editable&&!choose&&<button type="button" className="small-button"
          disabled={busy||listing.items.length>=10} onClick={()=>{setChoose(true);void load({kind:"options"});}}>
          从小组文件选择</button>}
      </div>
      {listing&&!listing.editable&&<p className="privacy-note">当前只能查看。已提交验收或已完成的任务不能修改附件引用。</p>}
      {error&&<p role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      {choose&&<>
        <label>选定小组文件 <select disabled={busy} value={draft?.fileId??""} onChange={e=>{
          const fileId=e.target.value;
          setDraft(fileId?{kind:"attach",id:crypto.randomUUID(),fileId}:null);
        }}>
          <option value="">请选择</option>
          {listing?.options.map(x=><option key={x.fileId} value={x.fileId}>
            {x.folder?x.folder+" / ":""}{x.filename}
          </option>)}
        </select></label>
        {listing?.options.length===0&&<p>没有可关联的全组文件；可先在「小组文件」上传。</p>}
        <button type="button" className="small-button" disabled={busy||!draft}
          onClick={()=>{if(draft)void load(draft);}}>确认关联</button>
        <button type="button" className="small-button" disabled={busy}
          onClick={()=>{setChoose(false);setDraft(null);}}>取消选择</button>
      </>}
      {listing?.items.length===0&&<p>当前没有可用的任务附件。</p>}
      {listing&&<ul>{listing.items.map(x=><li key={x.id}>
        {x.filename} · {x.bytes<1024?x.bytes+" B":(x.bytes/1024).toFixed(1)+" KiB"}{" "}
        <button type="button" className="small-button" disabled={busy} onClick={()=>void act(async current=>{
          if(await api.taskAttachmentSave(workspace,taskId,x.id,x.fileId,x.filename,x.sha256)&&current())
            setNotice("已保存附件副本。");
        })}>保存副本</button>{" "}
        {listing.editable&&(remove?.id===x.id?<button type="button" className="small-button" disabled={busy}
          onClick={()=>void load({kind:"detach",id:x.id})}>确认解除关联</button>:
          <button type="button" className="small-button" disabled={busy} onClick={()=>setRemove(x)}>解除关联</button>)}
      </li>)}</ul>}
      {remove&&!listing&&<button type="button" className="small-button" disabled={busy}
        onClick={()=>void load({kind:"detach",id:remove.id})}>重试解除「{remove.filename}」</button>}
    </>}
  </details>;
}
