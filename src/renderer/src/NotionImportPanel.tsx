import {useEffect,useRef,useState} from "react";
import type {NotionColumn,NotionMapping,NotionPreview,NotionTaskPlan,NotionConnectionStatus,NotionAccessError} from "../../shared/notion-import-model";

const planLabel:Record<NotionTaskPlan["action"],string>={
  create:"新任务",update:"可更新",unchanged:"无变化",
  protected:"保留本机版本（已有编辑、云同步、字段映射不同或缺少导入记录）",removed:"本机已删除，不会重新创建",
};

const accessHelp:Record<NotionAccessError,string>={
  credential:"令牌无效或已撤销。请重新授权并更换令牌。",
  source:"无法读取指定来源。请核对资源 ID，并在 Notion 中仅分享所需页面或数据源。",
  throttled:"Notion 限流。请稍后手动重试。",
  network:"无法连接 Notion。请检查网络后手动重试。",
  provider:"Notion 暂时没有返回可用数据。请稍后手动重试。",
};

export default function NotionImportPanel({onImported}:{onImported:()=>void}){
  const [status,setStatus]=useState<NotionConnectionStatus>({connected:false});
  const [replacing,setReplacing]=useState(false);
  const connected=status.connected;
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(""),[message,setMessage]=useState("");
  const [kind,setKind]=useState<"note"|"tasks">("note");
  const [sourceId,setSourceId]=useState("");
  const [columns,setColumns]=useState<NotionColumn[]>([]);
  const [mapping,setMapping]=useState<NotionMapping>({title:""});
  const [preview,setPreview]=useState<NotionPreview|null>(null);
  const [selected,setSelected]=useState<string[]>([]);
  const counter=useRef(0),secret=useRef<HTMLInputElement>(null);
  const notion=window.desktop?.notionImport;
  useEffect(()=>{
    const generation=++counter.current;
    if(notion)void notion.status().then(result=>{
      if(counter.current===generation)setStatus(result);
    }).catch(()=>{if(counter.current===generation)setError("无法读取本机 Notion 连接。");});
    return()=>{counter.current++;void notion?.cancel().catch(()=>undefined);};
  },[notion]);
  if(!notion)return null;

  async function run(action:()=>Promise<void>){
    const generation=++counter.current;
    setError("");setMessage("");setBusy(true);
    try{await action();}
    catch(e){if(counter.current===generation)setError(e instanceof Error?e.message:"Notion 操作未完成。");}
    finally{
      // Status is local-only and deliberately does not probe Notion.
      if(counter.current===generation&&notion){
        try{const next=await notion.status();if(counter.current===generation)setStatus(next);}
        catch{if(counter.current===generation)setError(current=>current||"无法读取本机 Notion 连接。");}
      }
      if(counter.current===generation)setBusy(false);
    }
  }
  function clearDraft(clearColumns:boolean){
    setPreview(null);setSelected([]);
    if(clearColumns){setColumns([]);setMapping({title:""});}
  }
  function setField(key:keyof NotionMapping,value:string){
    clearDraft(false);
    setMapping(x=>({...x,[key]:value||undefined,title:key==="title"?value:x.title}));
  }

  return <section className="panel" aria-label="Notion 只读导入与更新">
    <div className="panel-heading"><div><div className="eyebrow">NOTION</div><h2>Notion 只读导入与更新</h2></div></div>
    <p className="privacy-note">使用仅获读取权限的内部集成，手动指定页面或数据源。预览不会创建任务或笔记，也不会修改 Notion。</p>
    {status.connected&&<div role="status">
      <p>连接范围：只读访问你在 Notion 中授权、并在此处指定的页面或数据源。不访问整个工作区。</p>
      <p>最近一次成功手动导入或更新：{status.lastSuccessfulSyncAt
        ? <time dateTime={status.lastSuccessfulSyncAt}>{new Date(status.lastSuccessfulSyncAt).toLocaleString()}</time>
        : "暂无记录"}</p>
      {status.lastAccessError&&<p>上次访问：{accessHelp[status.lastAccessError]}</p>}
    </div>}
    {(!connected||replacing)&&<form onSubmit={e=>{
      e.preventDefault();
      const token=secret.current?.value??"";
      if(secret.current)secret.current.value="";
      void run(async()=>{await notion.connect(token);clearDraft(true);setSourceId("");setReplacing(false);setMessage(connected?"Notion 令牌已更换。":"Notion 已连接。");});
    }}>
      <label>内部集成令牌 <input ref={secret} type="password" autoComplete="off" required disabled={busy}/></label>
      <div className="button-row"><button type="submit" className="primary-button" disabled={busy}>{replacing?"验证并更换令牌":"连接 Notion"}</button>
        {replacing?<button type="button" className="secondary-button" disabled={busy} onClick={()=>setReplacing(false)}>取消更换</button>:
          <button type="button" className="secondary-button" disabled={busy} onClick={()=>void run(async()=>{
            await notion.disconnect();setMessage("已清除本机连接。");
          })}>清除本机连接</button>}</div>
    </form>}
    {connected&&!replacing&&<>
      <div className="button-row">
        <button className="secondary-button" type="button" disabled={busy} onClick={()=>{
          clearDraft(true);setReplacing(true);
        }}>重新授权 / 更换令牌</button>
        <button className="secondary-button" type="button" disabled={busy} onClick={()=>void run(async()=>{
          await notion.disconnect();clearDraft(true);setSourceId("");setMessage("已断开，导入的个人笔记和任务仍保留。");
        })}>断开 Notion</button>
      </div>
      <label>来源类型 <select value={kind} disabled={busy} onChange={e=>{
        setKind(e.target.value==="tasks"?"tasks":"note");setSourceId("");clearDraft(true);
      }}><option value="note">页面 → 本机笔记</option><option value="tasks">数据源 → 个人任务</option></select></label>
      <label>{kind==="note"?"页面 ID":"数据源 ID"} <input value={sourceId} maxLength={36} disabled={busy}
        onChange={e=>{setSourceId(e.target.value);clearDraft(true);}} placeholder="请输入 Notion 资源 ID"/></label>
      {kind==="tasks"&&<>
        <button type="button" className="secondary-button" disabled={busy||!sourceId.trim()}
          onClick={()=>void run(async()=>{
            clearDraft(true);const c=await notion.columns(sourceId);setColumns(c);
            setMapping({title:c.find(x=>x.type==="title")?.id??""});
            if(!c.length)setMessage("这个数据源没有可映射的字段。");
          })}>读取可映射字段</button>
        {!!columns.length&&<div className="button-row">
          <label>标题 <select value={mapping.title} disabled={busy} onChange={e=>setField("title",e.target.value)}>
            <option value="">选择标题列</option>{columns.filter(x=>x.type==="title").map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
          <label>描述 <select value={mapping.description??""} disabled={busy} onChange={e=>setField("description",e.target.value)}>
            <option value="">不导入</option>{columns.filter(x=>x.type==="rich_text").map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
          <label>截止日期 <select value={mapping.dueDate??""} disabled={busy} onChange={e=>setField("dueDate",e.target.value)}>
            <option value="">不导入</option>{columns.filter(x=>x.type==="date").map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        </div>}
      </>}
      <div className="button-row"><button type="button" className="primary-button"
        disabled={busy||!sourceId.trim()||(kind==="tasks"&&!mapping.title)}
        onClick={()=>void run(async()=>{
          clearDraft(false);
          const fields={title:mapping.title,...(mapping.description?{description:mapping.description}:{}),...(mapping.dueDate?{dueDate:mapping.dueDate}:{})};
          setPreview(await notion.preview(kind==="note"?{kind,sourceId}:{kind,sourceId,mapping:fields}));
        })}>读取并预览</button></div>
      {preview&&<div className="actual-focus-list">
        <h3>{preview.title}</h3>
        {preview.kind==="note"?<>
          {preview.skippedBlocks>0&&<p className="privacy-note">另有 {preview.skippedBlocks} 处嵌套或非文本内容未复制。</p>}
          <p className="privacy-note">{planLabel[preview.plan?.action??"protected"]}</p>
          {preview.plan?.action==="update"&&<details open>
            <summary>当前本机笔记：{preview.plan.before.title}</summary>
            <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"14rem",overflow:"auto"}}>{preview.plan.before.text}</pre>
          </details>}
          <h4>Notion 页面预览</h4>
          <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"22rem",overflow:"auto"}}>{preview.text}</pre>
        </>:<>
          <p className="privacy-note">请选择最多 20 条新建或可更新的任务。未能映射：{preview.skippedRows} 条。仅更新选中的本机任务，不回写 Notion，不自动创建提醒。</p>
          <ul className="planned-day-list">{preview.rows.map(row=><li key={row.id}><label>
            <input type="checkbox" checked={selected.includes(row.id)}
              disabled={busy||(row.plan?.action!=="create"&&row.plan?.action!=="update")||(selected.length>=20&&!selected.includes(row.id))}
              onChange={e=>setSelected(current=>e.target.checked?[...current,row.id]:current.filter(id=>id!==row.id))}/>
            <strong>{row.title}</strong>
            <small> {planLabel[row.plan?.action??"protected"]}</small>
            {row.plan?.action==="update"&&<small>原值：{row.plan.before.title}
              {" · "+(row.plan.before.dueDate??"无截止日期")}
              {row.plan.before.description&&" · "+row.plan.before.description}</small>}
            <span> {row.dueDate??"无截止日期"}</span>{row.description&&<small> {row.description}</small>}
          </label></li>)}</ul>
        </>}
        <button className="primary-button" type="button" disabled={busy||(preview.kind==="tasks"?!selected.length:
          preview.plan?.action!=="create"&&preview.plan?.action!=="update")}
          onClick={()=>void run(async()=>{
            const result=await notion.commit(preview.id,preview.kind==="tasks"?selected:undefined);
            clearDraft(false);
            setMessage(preview.kind==="tasks"
              ? "本机新增 "+result.created+" 项、更新 "+(result.updated??0)+" 项。未选任务保持原样。"
              : "本机新增 "+result.created+" 篇、更新 "+(result.updated??0)+" 篇笔记。");onImported();
          })}>{preview.kind==="tasks"?"确认新建或更新选中任务":preview.plan?.action==="update"?"确认更新本机笔记":"确认复制笔记到本机"}</button>
      </div>}
    </>}
    {busy&&<button type="button" className="small-button" onClick={()=>void notion.cancel()}>取消当前操作</button>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
