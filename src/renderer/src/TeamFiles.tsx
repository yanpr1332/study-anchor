import {useCallback,useEffect,useRef,useState} from "react";
import type {TeamFileChoice,TeamFileAudience,TeamFileItem,TeamFilesResult} from "../../shared/team-files";

const mb=(bytes:number)=>bytes<1024?bytes+" B":(bytes/1024).toFixed(1)+" KiB";
export default function TeamFiles({workspace,workspaceName}:{workspace:string;workspaceName:string}){
  const [rows,setRows]=useState<TeamFileItem[]|null>(null);
  const [folder,setFolder]=useState("");
  const [audience,setAudience]=useState<TeamFileAudience>("team");
  const [staged,setStaged]=useState<TeamFileChoice|null>(null);
  const [remove,setRemove]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const active=useRef(false),locked=useRef(false),staging=useRef<TeamFileChoice|null>(null);
  const api=window.desktop.cloud;
  const show=useCallback((r:TeamFilesResult)=>{
    if(!active.current)return false;
    if(r.kind==="ready"){setRows(r.items);setError("");return true;}
    if(r.kind==="unavailable")setRows(null);
    setError(r.kind==="unavailable"?"小组服务尚未安装团队文件迁移。":r.kind==="full"?
      "已达到小组文件数量或容量上限。":"尚未核实云端结果。可重试同一操作或刷新。");
    return false;
  },[]);
  const refresh=useCallback(async()=>{
    if(locked.current||!active.current)return;
    locked.current=true;
    try{show(await api.teamFiles(workspace));}
    catch{if(active.current){setRows(null);setError("无法核验文件权限，已隐藏上次读取的清单。");}}
    finally{locked.current=false;}
  },[api,workspace,show]);
  useEffect(()=>{
    active.current=true;
    void refresh();
    const poll=window.setInterval(()=>void refresh(),10000);
    return ()=>{
      active.current=false;window.clearInterval(poll);
      const choice=staging.current;
      if(choice)void api.teamFileCancel(choice.id).catch(()=>{});
    };
  },[api,refresh]);
  async function act(work:()=>Promise<void>){
    if(locked.current||!active.current)return;
    locked.current=true;setBusy(true);setNotice("");setError("");
    try{await work();}
    catch(e){if(active.current)setError(e instanceof Error?e.message:"文件操作未完成。");}
    finally{locked.current=false;if(active.current)setBusy(false);}
  }
  const groups=new Map<string|null,TeamFileItem[]>();
  for(const r of rows??[])groups.set(r.folder,[...(groups.get(r.folder)??[]),r]);
  return <section className="panel" aria-label="小组文件">
    <div className="eyebrow">TEAM FILES</div><h2>小组文件 · {workspaceName}</h2>
    <p className="privacy-note">手动选取并确认后才上传。不与个人同步混用。单个最大 2 MiB，小组合计 32 MiB、最多 50 个。
      移除后不能再次下载，但无法收回已保存的副本。</p>
    <div className="button-row">
      <button type="button" className="secondary-button" onClick={()=>void refresh()} disabled={busy}>刷新小组文件</button>
    </div>
    <div className="cloud-form">
      <label>分组目录（可留空） <input maxLength={60} value={folder} disabled={busy||Boolean(staged)}
        onChange={e=>setFolder(e.target.value)} placeholder="例如：读书会资料"/></label>
      <label>可查看的人 <select value={audience} disabled={busy||Boolean(staged)}
        onChange={e=>setAudience(e.target.value==="owner"?"owner":"team")}>
        <option value="team">当前及以后加入的所有成员</option>
        <option value="owner">仅小组所有者与上传者本人</option>
      </select></label>
      {!staged&&<button type="button" className="secondary-button" disabled={busy||rows===null}
        onClick={()=>void act(async()=>{
          const item=await api.teamFilePick(workspace,folder.trim()||null,audience);
          if(!active.current){if(item)await api.teamFileCancel(item.id);return;}
          staging.current=item;setStaged(item);
        })}>选择要共享的文件</button>}
      {staged&&<div>
        <p>待上传：{staged.filename}（{mb(staged.bytes)}）→ {workspaceName} / {staged.folder??"未分组"} ·
          {staged.audience==="owner"?" 仅所有者和本人":" 全组"}</p>
        <div className="button-row">
          <button type="button" className="primary-button" disabled={busy}
            onClick={()=>void act(async()=>{
              if(show(await api.teamFileConfirm(workspace,staged.id))&&active.current){
                staging.current=null;setStaged(null);setNotice("文件已共享。");
              }
            })}>确认上传此文件</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={()=>void act(async()=>{
            await api.teamFileCancel(staged.id);
            if(active.current){staging.current=null;setStaged(null);}
          })}>取消上传</button>
        </div>
      </div>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {rows?.length===0&&<p className="empty-state">没有你可访问的小组文件。</p>}
    {[...groups.entries()].map(([name,files])=><details key={name===null?"root":"folder:"+name} open>
      <summary>{name??"未分组"}（{files.length}）</summary>
      <ul>{files.map(file=><li key={file.id}>
        <strong>{file.filename}</strong> · {mb(file.bytes)} · {file.audience==="owner"?"受限":"全组"}
        <div className="button-row">
          <button type="button" className="secondary-button" disabled={busy} onClick={()=>void act(async()=>{
            if(await api.teamFileSave(workspace,file.id,file.filename,file.sha256)&&active.current)setNotice("已保存文件副本。");
          })}>保存副本</button>
          {file.mayWithdraw&&(remove===file.id?<>
            <button type="button" className="secondary-button" disabled={busy}
              onClick={()=>void act(async()=>{
                if(show(await api.teamFileWithdraw(workspace,file.id))&&active.current){
                  setRemove(null);setNotice("已移除云端文件。");
                }
              })}>确认移除「{file.filename}」</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={()=>setRemove(null)}>取消</button>
          </>:<button type="button" className="secondary-button" disabled={busy}
            onClick={()=>setRemove(file.id)}>移除</button>)}
        </div>
      </li>)}</ul>
    </details>)}
  </section>;
}
