import AIProjectFolderQuestion from "./AIProjectFolderQuestion";
import {useEffect,useRef,useState} from "react";
import type {AIProjectFolderExcerpt,AIProjectFolderView,AIProjectLocalSource} from "../../shared/ai-project-folder-model";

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

  async function choose(source:AIProjectLocalSource){
    const id=++current.current;
    setBusy(true);setError("");setExcerpt(null);
    try{
      const selected=await folders!.choose(projectId,source);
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
    <h3>本机文件夹和 Git 仓库（只读）</h3>
    <p className="privacy-note">仅当前项目、当前窗口有效，30 分钟自动失效。只列出所选目录第一层的 TXT/Markdown；点击文件后才读取正文。默认不会发给模型、同步或修改原件。只有主动选段并逐次确认才可用于模型问答。</p>
    <p className="privacy-note">如果只想开放部分子目录，先选择父文件夹，再明确选择要开放的子目录。只有选中的目录第一层会列出文件；父文件夹、未选的目录和更深层目录都不在授权范围内。</p>
    <p className="privacy-note">Git 仓库需另选要授权的文件，不读取 Git 元数据，不连接远程。新授权会替换当前授权。</p>
    <div className="button-row">
      <button type="button" className="secondary-button" disabled={busy}
        onClick={()=>void choose("folder")}>选择并授权普通文件夹</button>
      <button type="button" className="secondary-button" disabled={busy}
        onClick={()=>void choose("folder-scoped")}>仅授权指定子目录</button>
      <button type="button" className="secondary-button" disabled={busy}
        onClick={()=>void choose("git")}>选择 Git 仓库与文件</button>
      {(grant||busy)&&<button type="button" className="secondary-button" onClick={()=>void revoke()}>撤销本机文件权限</button>}
    </div>
    {grant&&<>
      <p>{grant.source==="git"?"当前 Git 仓库":"当前文件夹"}：{grant.label} · 有效至 {new Date(grant.expiresAt).toLocaleTimeString("zh-CN")}</p>
      {grant.source==="folder-scoped"&&<p className="privacy-note">只授权：{grant.directories?.join("、")}。未列出的目录均已排除。</p>}
      {grant.files.length>0?<ul className="planned-day-list">{grant.files.map(f=><li key={f.id}>
        <button type="button" className="small-button" disabled={busy} onClick={()=>void read(f.id)}>{f.name}</button>
        <span>{f.bytes} 字节</span>
      </li>)}</ul>:<p className="empty-state">当前没有可预览的文件。</p>}
    </>}
    {excerpt&&<AIProjectFolderQuestion key={excerpt.fileId} projectId={projectId} fileId={excerpt.fileId} excerpt={excerpt}/>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
