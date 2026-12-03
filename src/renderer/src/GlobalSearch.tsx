import {useEffect,useRef,useState,type FormEvent} from "react";
import {GLOBAL_SEARCH_LIMIT,globalSearchHitKey,parseGlobalSearchQuery,
  type GlobalSearchGroup,type GlobalSearchHit,type GlobalSearchResult} from "../../shared/global-search-model";
import "./GlobalSearch.css";

const labels:Record<GlobalSearchGroup,string>={
  tasks:"任务",calendar:"日程",knowledge:"知识资料",mail:"邮件头",
};

export function focusSearchTarget(node:HTMLElement|null):void{
  if(!node)return;
  // The native dialog restores focus when it closes; focus the destination after
  // the destination is committed, never an arbitrary selector or user-supplied path.
  queueMicrotask(()=>{
    if(node.isConnected){node.focus({preventScroll:true});node.scrollIntoView({block:"nearest"});}
  });
}

export function GlobalSearchResults({result,busy,onOpen}:{
  result:GlobalSearchResult;busy:boolean;onOpen:(hit:GlobalSearchHit)=>void;
}){
  const count=result.sections.reduce((sum,section)=>sum+section.hits.length,0);
  return <div className="global-search-results">
    <p role="status">{count?("显示 "+count+" 条结果"):"在可用来源中没有找到匹配。"}</p>
    {result.sections.map(section=><section key={section.group} aria-label={labels[section.group]}>
      <h3>{labels[section.group]}</h3>
      {section.status==="not-connected"&&<p>当前没有可检索的已授权邮箱缓存。</p>}
      {section.status==="unavailable"&&<p>暂时无法读取此来源；其他来源不受影响。</p>}
      {section.status==="ready"&&!section.hits.length&&<p>无匹配。</p>}
      {section.hits.length>0&&<ul>{section.hits.map(hit=><li key={globalSearchHitKey(hit)}>
        <button type="button" disabled={busy} onClick={()=>onOpen(hit)}>
          <strong>{hit.title||"未命名"}</strong>{hit.detail&&<span>{hit.detail}</span>}
        </button>
      </li>)}</ul>}
      {section.hasMore&&<p>本组只显示前 {GLOBAL_SEARCH_LIMIT} 条，请细化关键词。</p>}
    </section>)}
  </div>;
}

export default function GlobalSearch({onClose,onOpen}:{
  onClose:()=>void;onOpen:(hit:GlobalSearchHit)=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const generation=useRef(0);
  const [query,setQuery]=useState("");
  const [result,setResult]=useState<GlobalSearchResult|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    const element=dialog.current;
    if(element&&!element.open)element.showModal();
    input.current?.focus();
    const invalidate=()=>{
      generation.current++;
      setResult(null);setBusy(false);
      setNotice("连接状态已变化，请重新搜索以核对可见来源。");
    };
    const mail=window.desktop.mail.onSyncUpdated(invalidate);
    const canvas=window.desktop.canvas.onSyncUpdated(invalidate);
    return ()=>{
      generation.current++;mail();canvas();
      if(element?.open)element.close();
    };
  },[]);

  function close(){
    generation.current++;
    if(dialog.current?.open)dialog.current.close();
    onClose();
  }
  function changeQuery(value:string){
    generation.current++;
    setQuery(value);setResult(null);setNotice("");setBusy(false);
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    let term:string;
    try{term=parseGlobalSearchQuery(query);}
    catch{setNotice("请输入不超过 120 字、12 个词的搜索内容。");return;}
    const id=++generation.current;
    setBusy(true);setResult(null);setNotice("");
    try{
      const next=await window.desktop.searchLocal(term);
      if(id===generation.current)setResult(next);
    }catch{if(id===generation.current)setNotice("本机搜索未完成，请重试。");}
    finally{if(id===generation.current)setBusy(false);}
  }
  async function open(hit:GlobalSearchHit){
    if(busy)return;
    const id=++generation.current;
    setBusy(true);setNotice("");
    try{
      // Verify again in Main. A deleted, edited, hidden, or revoked result must
      // not navigate using the raw snapshot left behind in this dialog.
      const next=await window.desktop.searchLocal(query);
      if(id!==generation.current)return;
      const key=globalSearchHitKey(hit);
      const current=next.sections.find(section=>section.group===hit.kind)
        ?.hits.find(item=>globalSearchHitKey(item)===key);
      if(!current){setResult(next);setNotice("找不到这条结果，可能已更改或失去访问权限。");return;}
      close();onOpen(current);
    }catch{if(id===generation.current)setNotice("暂时无法核对这条结果，请重试。");}
    finally{if(id===generation.current)setBusy(false);}
  }

  return <dialog ref={dialog} className="global-search-dialog" aria-labelledby="global-search-heading"
    onCancel={event=>{event.preventDefault();close();}}>
    <header>
      <h2 id="global-search-heading">全局搜索</h2>
      <button type="button" className="small-button" onClick={close}>关闭</button>
    </header>
    <p id="global-search-privacy">只查本机可见的任务、日程、知识资料及已授权邮箱的发件人和主题；不读取邮件正文，不联网。</p>
    <form onSubmit={event=>void submit(event)}>
      <label htmlFor="global-search-query">关键词</label>
      <div className="global-search-field">
        <input ref={input} id="global-search-query" type="search" autoComplete="off" spellCheck={false}
          maxLength={120} value={query} aria-describedby="global-search-privacy"
          onChange={event=>changeQuery(event.target.value)}/>
        <button className="primary-button" type="submit" disabled={busy||!query.trim()}>搜索</button>
      </div>
    </form>
    {busy&&<p role="status">正在核对本机结果…</p>}
    {notice&&<p role="status">{notice}</p>}
    {result&&<GlobalSearchResults result={result} busy={busy} onOpen={hit=>void open(hit)}/>}
  </dialog>;
}
