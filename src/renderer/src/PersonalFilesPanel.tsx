import {useEffect,useRef,useState} from "react";
import type {PersonalFilesOverview,RemotePersonalFile,StagedPersonalFile}
  from "../../shared/personal-file-sync";
import {MAX_SYNC_FILE_COUNT,MAX_SYNC_FILE_PICK} from "../../shared/personal-file-sync";
import {pendingFileStatus,type PendingFileStatus} from "./personal-file-status";

const empty:PersonalFilesOverview={pending:[],remote:[],cloudAvailable:false,localLinks:[]};

function msg(error:unknown):string{
  return error instanceof Error?error.message:"个人文件同步未完成";
}

function pendingLabel(state:PendingFileStatus):string{
  switch(state.kind){
    case "unverified":return "云端未核对；副本仅保存在本机。";
    case "new":return "待上传为新的云端文件。";
    case "quota":return "云端已达到文件上限。副本保留在本机，腾出空间后可重新核对。";
    case "ready":return "待替换云端 v"+state.remote.version+"。";
    case "matches":return "云端 v"+state.remote.version+" 与暂存同名同内容；可手动核对并结束暂存。";
    case "conflict":return "云端已是 v"+state.remote.version+"。请先下载核对，或保留为独立文件；原暂存没有被覆盖。";
    case "missing":return "最新目录中已找不到对应的云端文件；可将暂存保留为独立文件。";
  }
}

export default function PersonalFilesPanel(){
  const [data,setData]=useState<PersonalFilesOverview>(empty);
  const [working,setWorking]=useState("正在核对文件列表…");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [lastChecked,setLastChecked]=useState<Date|null>(null);
  const pendingRequest=useRef(true);

  function applyOverview(value:PersonalFilesOverview){
    setData(value);
    if(value.cloudAvailable)setLastChecked(new Date());
  }

  useEffect(()=>{
    let active=true;
    void window.desktop.cloud.filesOverview().then(value=>{
      if(active)applyOverview(value);
    }).catch(reason=>{if(active)setError(msg(reason));}).finally(()=>{
      if(active){pendingRequest.current=false;setWorking("");}
    });
    return()=>{active=false;};
  },[]);

  async function run(label:string,action?:()=>Promise<string>){
    if(pendingRequest.current)return;
    pendingRequest.current=true;
    setWorking(label);setError("");setNotice("");
    try{
      if(action){
        try{setNotice(await action());}
        catch(reason){setError(msg(reason));}
      }
      try{
        const value=await window.desktop.cloud.filesOverview();
        applyOverview(value);
        if(!action&&value.cloudAvailable)setNotice("已重新核对云端目录。");
      }catch(reason){
        // Never render stale account/catalogue information as authoritative.
        setData(empty);
        setError(previous=>[previous,"刷新文件状态失败："+msg(reason)].filter(Boolean).join(" "));
      }
    }finally{pendingRequest.current=false;setWorking("");}
  }

  function chooseReplacement(file:RemotePersonalFile){
    if(!window.confirm("从本机选择一个新文件，准备替换云端「"+file.filename+
      "」的 v"+file.version+" 版本？这一步仅在本机暂存，不会上传。"))return;
    void run("正在选择替换文件…",async()=>{
      const item=await window.desktop.cloud.stageFile({fileId:file.fileId,version:file.version});
      return item?"已暂存替换版本；需要另行确认上传。":"已取消选择文件。";
    });
  }

  function recover(item:StagedPersonalFile, reviewedVersion:number|null){
    const message=reviewedVersion===null
      ? "将「"+item.filename+"」保留为独立的待上传文件？暂存内容不会改变，也不会上传。"
      : "如果你已核对云端 v"+reviewedVersion+"，是否把「"+item.filename+
        "」的本机暂存改为以它为替换基线？此步骤不会上传，后续仍需重新确认。";
    if(!window.confirm(message))return;
    void run("正在保留本机暂存…",async()=>{
      await window.desktop.cloud.recoverLocalFile(item.fileId,reviewedVersion===null?"copy":"rebase",reviewedVersion??undefined);
      return reviewedVersion===null?"已保留为独立待上传文件；云端未改变。"
        :"已更新本机基线至 v"+reviewedVersion+"；云端未改变。";
    });
  }

  function finish(item:StagedPersonalFile, remote:RemotePersonalFile){
    void run("正在核对已上传版本…",async()=>{
      await window.desktop.cloud.recoverLocalFile(item.fileId,"finish",remote.version);
      return "已确认云端文件与暂存一致，已结束本机暂存；没有重新上传。";
    });
  }

  function upload(item:StagedPersonalFile){
    // Electron Main displays a native OS confirmation BEFORE network writes.
    void run("正在处理上传…",async()=>{
      const result=await window.desktop.cloud.uploadFile(item.fileId);
      if(result.status==="cancelled")return "已取消上传；本机暂存仍保留。";
      return result.status==="conflict"
        ?"云端版本已变化；没有覆盖云端，本机暂存保留。请查看下方核对结果。"
        :"已确认云端版本 v"+result.version+"；本机暂存已清理。";
    });
  }

  function stop(item:StagedPersonalFile){
    if(!window.confirm("丢弃「"+item.filename+"」的本机待上传副本？"+
      "不会删除云端已经存在的文件，也不会删除原始文件。"))return;
    void run("正在丢弃本机暂存…",async()=>{
      await window.desktop.cloud.stopLocalFile(item.fileId);
      return "已丢弃本机待上传副本；云端与原始文件未改变。";
    });
  }

  function download(item:RemotePersonalFile){
    void run("正在下载和核验文件…",async()=>{
      const saved=await window.desktop.cloud.downloadFile(item.fileId,item.version);
      return "已核验 SHA-256 并保存 "+saved.bytes+" 字节到本机："+saved.path;
    });
  }

  function linkLocal(item:RemotePersonalFile){
    void run("正在选择并核验本机副本…",async()=>{
      const result=await window.desktop.cloud.linkLocalFile(item.fileId,item.version);
      return result?"已关联本机副本；没有上传或下载文件。":"已取消选择；原有关联不变。";
    });
  }
  function revealLocal(item:RemotePersonalFile){
    void run("正在重新核验本机副本…",async()=>{
      await window.desktop.cloud.revealLocalFile(item.fileId,item.version);
      return "已请求在系统文件管理器中定位副本。";
    });
  }
  function unlinkLocal(item:RemotePersonalFile){
    void run("正在解除本机关联…",async()=>{
      await window.desktop.cloud.unlinkLocalFile(item.fileId);
      return "已解除本机关联；本机文件和云端均未改动。";
    });
  }

  function remove(item:RemotePersonalFile){
    // Native confirmation is enforced in Main, not only in Renderer JS.
    void run("正在处理云端删除…",async()=>{
      const result=await window.desktop.cloud.deleteRemoteFile(item.fileId,item.version);
      if(result.status==="cancelled")return "已取消云端删除；文件未改变。";
      return result.status==="conflict"
        ?"云端版本已变化；删除未执行，请核对刷新后的目录。"
        :"云端内容已从当前记录删除；本机暂存和其他设备已下载的副本不会被删。";
    });
  }

  const busy=Boolean(working);
  const pendingIds=new Set(data.pending.map(item=>item.fileId));
  return <section className="panel cloud-personal-files" aria-label="个人文件选择性跨设备同步">
    <div className="panel-heading">
      <div><div className="eyebrow">V0.2 · EXPLICIT PERSONAL FILES</div>
        <h2>个人文件 · 逐份授权同步</h2></div>
      <button type="button" className="secondary-button" disabled={busy}
        onClick={()=>void run("正在重新核对云端目录…")}>{data.cloudAvailable?"刷新文件列表":"重新核对云端"}</button>
    </div>
    <p className="privacy-note">
      先从系统文件选择器挑选一个文件（PDF / MD / TXT / HTML / LaTeX / CSV / JSON / ICS），
      再在本机暂存列表中确认上传。单文件最多 1 MiB，每账号最多 {MAX_SYNC_FILE_COUNT} 个有效文件。
      不会扫描文件夹或后台上传。内容<strong>没有端到端加密</strong>，
      仅适用于你信任其管理员的独立 Supabase 测试项目。
    </p>
    <div className="button-row">
      <button type="button" className="primary-button" disabled={busy}
        onClick={()=>void run("正在选择本机文件…",async()=>{
          const result=await window.desktop.cloud.stageFiles();
          return result?"已在本机暂存 "+result.length+" 个文件；每份仍需单独确认上传。":"未选择文件，未发生更改。";
        })}>选择本机文件（最多 {MAX_SYNC_FILE_PICK} 份，仅暂存）</button>
      <span className="muted-tag">本机待上传 {data.pending.length} · {data.cloudAvailable
        ? "云端 "+data.remote.length+"/"+MAX_SYNC_FILE_COUNT : "云端数量未知"}</span>
    </div>
    {working&&<div className="connector-notice" role="status">{working}</div>}
    {error&&<div className="error-banner" role="alert">{error}</div>}
    {notice&&<div className="connector-notice" role="status">{notice}</div>}
    {data.pending.length>0&&<>
      <h3>仅本机暂存 · 不会后台发送</h3>
      <ul className="cloud-task-list">
        {data.pending.map(item=>{
          const state=pendingFileStatus(item,data);
          const canUpload=state.kind==="new"||state.kind==="ready";
          const canRebase=state.kind==="conflict"&&state.remote.version>item.baseVersion;
          const canKeep=state.kind==="conflict"||state.kind==="missing";
          return <li key={item.fileId}>
            <div>
              <strong>{item.filename}</strong>
              <small>{item.byteLength} 字节 · 基线版本 {item.baseVersion||"新文件"} ·
                SHA-256 {item.sha256.slice(0,12)}…</small>
              <small>{pendingLabel(state)}</small>
            </div>
            <div className="button-row">
              {canUpload&&<button className="primary-button" type="button" disabled={busy}
                onClick={()=>upload(item)}>确认上传</button>}
              {state.kind==="matches"&&<button className="primary-button" type="button" disabled={busy}
                onClick={()=>finish(item,state.remote)}>核对并结束暂存</button>}
              {state.kind==="conflict"&&<button className="secondary-button" type="button" disabled={busy}
                onClick={()=>download(state.remote)}>下载云端 v{state.remote.version} 核对</button>}
              {canRebase&&<button className="secondary-button" type="button" disabled={busy}
                onClick={()=>recover(item,state.remote.version)}>已核对，改用 v{state.remote.version} 为基线</button>}
              {canKeep&&<button className="secondary-button" type="button" disabled={busy}
                onClick={()=>recover(item,null)}>保留为独立文件</button>}
              <button className="secondary-button" type="button" disabled={busy}
                onClick={()=>stop(item)}>丢弃本机暂存</button>
            </div>
          </li>;
        })}
      </ul>
    </>}
    <h3>当前账号的云端文件 {data.cloudAvailable?"":"· 未核对"}</h3>
    {!data.cloudAvailable ? <p className="empty-state">
      {busy&&!lastChecked?"正在获取云端目录。":"未能核对云端目录（可能离线、尚未部署同步或权限已改变）。请在恢复连接后重新核对；不会自动上传。"}
    </p> : <>
      <p className="privacy-note">{lastChecked&&"上次核对："+lastChecked.toLocaleTimeString()+"。"}其他设备请登录同一测试项目的同一账号并手动刷新。</p>
      {data.remote.length===0?<p className="empty-state">目前没有已上传文件。</p>:
        <ul className="cloud-task-list">
          {data.remote.map(item=>{
            const link=data.localLinks.find(row=>row.fileId===item.fileId);
            return <li key={item.fileId}>
            <div><strong>{item.filename}</strong>
              <small>v{item.version} · {item.byteLength} 字节 ·
                SHA-256 {item.sha256.slice(0,12)}…</small>
              {link&&<small>{link.status==="linked"?"本机已关联，定位前会再次核验。":"云端已更新，请重新选择匹配副本。"}</small>}
            </div>
            <div className="button-row">
              <button className="secondary-button" type="button" disabled={busy}
                onClick={()=>download(item)}>核验并下载到本机</button>
              <button className="secondary-button" type="button" disabled={busy}
                onClick={()=>linkLocal(item)}>{link?"重选本机副本":"关联已有本机副本"}</button>
              {link?.status==="linked"&&<button className="secondary-button" type="button" disabled={busy}
                onClick={()=>revealLocal(item)}>在文件管理器中定位</button>}
              {link&&<button className="text-button" type="button" disabled={busy}
                onClick={()=>unlinkLocal(item)}>解除本机关联</button>}
              <button className="secondary-button" type="button" disabled={busy||pendingIds.has(item.fileId)}
                onClick={()=>chooseReplacement(item)}>
                {pendingIds.has(item.fileId)?"已有替换暂存":"选择新版替换"}
              </button>
              <button className="text-button" type="button" disabled={busy}
                onClick={()=>remove(item)}>删除云端内容</button>
            </div>
          </li>;
          })}
        </ul>}
    </>}
    <p className="privacy-note">删除云端记录不等于删除其他电脑已下载的文件或 Supabase 数据库备份。
      本机暂存和下载文件保存在独立数据目录，不属于当前五库恢复包；
      重启后同一云端账号的待上传暂存仍可恢复。</p>
  </section>;
}
