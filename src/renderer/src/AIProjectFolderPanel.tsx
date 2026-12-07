import AIProjectFolderQuestion from "./AIProjectFolderQuestion";
import {useEffect,useRef,useState} from "react";
import type {AIProjectFolderExcerpt,AIProjectFolderView} from "../../shared/ai-project-folder-model";

export default function AIProjectFolderPanel({projectId}:{projectId:string}){
  const [grant,setGrant]=useState<AIProjectFolderView|null>(null);
  const [excerpt,setExcerpt]=useState<(AIProjectFolderExcerpt&{fileId:string})|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const current=useRef(0);
  const folders=window.desktop?.ai?.folders;
  useEffect(()=>{
    const id=++current.current;
    if(folders)void folders.status(projectId).then(info=>{if(id===current.current)setGrant(info);})
      .catch(()=>{if(id===current.current)setError("无法检查本机文件夹权限。");});
    return()=>{current.current++;};
  },[folders,projectId]);
  useEffect(()=>{
    if(!grant)return;
    const timer=setTimeout(()=>{
      setGrant(null);setExcerpt(null);
    },Math.max(0,Date.parse(grant.expiresAt)-Date.now()));
    return()=>clearTimeout(timer);
  },[grant]);
  if(!folders)return null;

  async function choose(){
    const id=++current.current;
    setBusy(true);setError("");setExcerpt(null);
    try{
      const selected=await folders!.choose(projectId);
      if(id===current.current)setGrant(selected);
    }catch(e){if(id===current.current)setError(e instanceof Error?e.message:"无法选择文件夹。");}
    finally{if(id===current.current)setBusy(false);}
  }
  async function read(file:string){
    const id=++current.current;
    const expires=Date.parse(grant?.expiresAt??"");
    setBusy(true);setError("");setExcerpt(null);
    try{
      const text=await folders!.read(projectId,file);
      if(id===current.current&&expires>Date.now())setExcerpt({...text,fileId:file});
    }catch(e){if(id===current.current)setError(e instanceof Error?e.message:"文件预览失败。");}
    finally{if(id===current.current)setBusy(false);}
  }
  async function revoke(){
    const id=++current.current;
    setGrant(null);setExcerpt(null);setBusy(true);setError("");
    try{await folders!.revoke(projectId);}
    catch(e){if(id===current.current)setError(e instanceof Error?e.message:"撤销失败。");}
    finally{if(id===current.current)setBusy(false);}
  }

  return <div className="actual-focus-list" aria-label="本机文件夹权限">
    <h3>本机文件夹（仅本机预览）</h3>
    <p className="privacy-note">仅当前项目、当前窗口有效，30 分钟自动失效。只列出所选目录第一层的 TXT/Markdown；点击文件后才读取正文。默认不会发给模型、同步或修改原件。只有主动选段并逐次确认才可用于模型问答。</p>
    <div className="button-row">
      <button type="button" className="secondary-button" disabled={busy}
        onClick={()=>void choose()}>{grant?"重新选择文件夹":"选择并授权文件夹"}</button>
      {(grant||busy)&&<button type="button" className="secondary-button" onClick={()=>void revoke()}>撤销文件夹权限</button>}
    </div>
    {grant&&<>
      <p>当前文件夹：{grant.label} · 有效至 {new Date(grant.expiresAt).toLocaleTimeString("zh-CN")}</p>
      {grant.files.length>0?<ul className="planned-day-list">{grant.files.map(f=><li key={f.id}>
        <button type="button" className="small-button" disabled={busy} onClick={()=>void read(f.id)}>{f.name}</button>
        <span>{f.bytes} 字节</span>
      </li>)}</ul>:<p className="empty-state">在所选文件夹第一层没有符合条件的文件。</p>}
    </>}
    {excerpt&&<AIProjectFolderQuestion key={excerpt.fileId} projectId={projectId} fileId={excerpt.fileId} excerpt={excerpt}/>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
