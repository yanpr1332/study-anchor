import {useCallback,useEffect,useRef,useState} from "react";
import type {KnowledgeShareAudience} from "../../shared/team-knowledge";
import {
  COLLECTION_MAX_ENTRIES,COLLECTION_MIN_ENTRIES,COLLECTION_TITLE_LIMIT,
  type CollectionSource,type CollectionSelection,type CollectionPreview,type CollectionRequest,type TeamKnowledgeCollection,
} from "../../shared/team-knowledge-collections";
type Choice=CollectionSource&{label:string};
type Pending={id:string;selection:CollectionSelection;preview:CollectionPreview};
const audiences:Record<KnowledgeShareAudience,string>={
  all:"所有现有及今后加入的小组成员",owner:"仅小组所有者",member:"仅普通成员",
};
const sourceKey=(x:CollectionSource)=>x.sourceKind+":"+x.sourceId;
const plainStyle={whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"10rem",overflow:"auto"} as const;

export default function TeamKnowledgeCollections({workspace,name,userId}:{
  workspace:string;name:string;userId:string;
}){
  const [items,setItems]=useState<TeamKnowledgeCollection[]|null>(null),[choices,setChoices]=useState<Choice[]>([]);
  const [form,setForm]=useState(false),[loadingChoices,setLoadingChoices]=useState(false);
  const [title,setTitle]=useState(""),[audience,setAudience]=useState<KnowledgeShareAudience>("all");
  const [sources,setSources]=useState<Choice[]>([]),[selected,setSelected]=useState("");
  const [draft,setDraft]=useState<Pending|null>(null),[remove,setRemove]=useState<string|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const active=useRef(false),locked=useRef(false);
  const api=window.desktop.cloud;
  const run=useCallback(async(request:CollectionRequest)=>{
    if(!active.current||locked.current)return;
    locked.current=true;
    if(request.kind!=="list"){setBusy(true);setError("");setNotice("");}
    try{
      const r=await api.knowledgeCollections(workspace,request);
      if(!active.current)return;
      if(r.kind!=="ready"){
        if(r.kind==="unavailable"||r.kind==="unknown")setItems(null);
        setError(r.kind==="unavailable"?"当前服务尚未安装知识集合迁移。":r.kind==="full"?
          "小组已达 12 个有效集合上限。":"未能确认操作结果。可重试或刷新。");return;
      }
      if(r.accountId!==userId)throw Error("账号已切换");
      setItems(r.items);setError("");
      if(request.kind==="share"){
        setDraft(null);setTitle("");setAudience("all");setSources([]);setSelected("");setForm(false);
        setNotice("集合已按所选范围共享。");
      }
      if(request.kind==="withdraw"){setRemove(null);setNotice("已撤销整组的后续访问。");}
    }catch(e){
      if(active.current){
        setItems(null);
        setError(e instanceof Error&&e.message.includes("重新预览")?"所选内容已改变，请重新预览整个集合。":
          "无法核验知识集合，已隐藏旧结果。");
      }
    }finally{locked.current=false;if(active.current&&request.kind!=="list")setBusy(false);}
  },[api,workspace,userId]);
  useEffect(()=>{
    active.current=true;
    void run({kind:"list"});
    const timer=window.setInterval(()=>void run({kind:"list"}),10000);
    return ()=>{active.current=false;window.clearInterval(timer);};
  },[run]);
  useEffect(()=>{
    if(!form)return;
    let current=true;
    setLoadingChoices(true);
    void Promise.all([window.desktop.knowledge.documents(),window.desktop.knowledge.graph()]).then(([docs,graph])=>{
      if(current)setChoices([...docs.map(d=>({sourceKind:"document" as const,sourceId:d.id,label:d.title})),
        ...graph.nodes.map(d=>({sourceKind:"node" as const,sourceId:d.id,label:d.title}))]);
    }).catch(()=>{if(current)setError("无法加载本机可选资料。");}).finally(()=>{
      if(current)setLoadingChoices(false);
    });
    return ()=>{current=false;};
  },[form]);
  async function preview(){
    if(locked.current||sources.length<COLLECTION_MIN_ENTRIES||sources.length>COLLECTION_MAX_ENTRIES)return;
    const selection={title,audience,sources:sources.map(({sourceKind,sourceId})=>({sourceKind,sourceId}))};
    locked.current=true;setBusy(true);setError("");setNotice("");setDraft(null);
    try{
      const v=await api.knowledgeCollectionPreview(workspace,selection);
      if(active.current)setDraft({id:crypto.randomUUID(),selection,preview:v});
    }catch(e){if(active.current)setError(e instanceof Error?e.message:"无法预览所选内容。");}
    finally{locked.current=false;if(active.current)setBusy(false);}
  }
  return <section className="panel" aria-label="知识集合">
    <div className="eyebrow">TEAM KNOWLEDGE COLLECTIONS</div><h2>知识集合 · {name}</h2>
    <p className="privacy-note">逐项选择 2 至 6 个本机文档或节点。仅发送预览的只读文字，不包含文件夹、原件、路径或图谱关系。
      可以整体撤销，但无法收回已复制的文字。</p>
    <div className="button-row">
      <button type="button" className="secondary-button" disabled={busy} onClick={()=>void run({kind:"list"})}>刷新集合</button>
      <button type="button" className="secondary-button" disabled={busy||(!form&&items===null)} onClick={()=>{
        setForm(!form);setDraft(null);setNotice("");
      }}>{form?"关闭集合表单":"新建共享集合"}</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {form&&<div className="cloud-form">
      <label>集合名称 <input maxLength={COLLECTION_TITLE_LIMIT*2} value={title} disabled={busy}
        onChange={e=>{setTitle(e.target.value);setDraft(null);}}/></label>
      <label>共享角色 <select value={audience} disabled={busy} onChange={e=>{
        setAudience(e.target.value==="owner"?"owner":e.target.value==="member"?"member":"all");setDraft(null);
      }}>{Object.entries(audiences).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>待加入本机条目 <select value={selected} disabled={busy||loadingChoices||sources.length>=COLLECTION_MAX_ENTRIES}
        onChange={e=>setSelected(e.target.value)}>
        <option value="">{loadingChoices?"正在加载…":"请选择一项"}</option>
        {choices.filter(c=>!sources.some(s=>sourceKey(s)===sourceKey(c))).map(c=>
          <option key={sourceKey(c)} value={sourceKey(c)}>{c.sourceKind==="node"?"节点：":"文档："}{c.label}</option>)}
      </select></label>
      <button type="button" className="secondary-button" disabled={busy||!selected||sources.length>=COLLECTION_MAX_ENTRIES}
        onClick={()=>{
          const picked=choices.find(c=>sourceKey(c)===selected);
          if(picked&&!sources.some(c=>sourceKey(c)===selected)){setSources([...sources,picked]);setSelected("");setDraft(null);}
        }}>加入集合</button>
      <ol>{sources.map(s=><li key={sourceKey(s)}>{s.label}{" "}
        <button type="button" className="small-button" disabled={busy} onClick={()=>{
          setSources(sources.filter(c=>sourceKey(c)!==sourceKey(s)));setDraft(null);
        }}>移除此条</button>
      </li>)}</ol>
      <button type="button" className="secondary-button" disabled={busy||!title.trim()||sources.length<COLLECTION_MIN_ENTRIES}
        onClick={()=>void preview()}>逐项预览</button>
      {draft&&<section aria-label="知识集合共享预览">
        <h3>{draft.preview.title}</h3><p>{name} · {audiences[draft.preview.audience]} · 只读</p>
        {draft.preview.entries.map((item,index)=><div key={index}>
          <strong>{index+1}. {item.title}</strong>{draft.preview.truncated[index]&&<small>（仅共享下方截取文字）</small>}
          <pre style={plainStyle}>{item.excerpt}</pre>
        </div>)}
        <button type="button" className="primary-button" disabled={busy}
          onClick={()=>void run({kind:"share",id:draft.id,selection:draft.selection,digest:draft.preview.digest})}>确认共享整个集合</button>
      </section>}
    </div>}
    {items?.length===0&&<p className="empty-state">暂无可访问的知识集合。</p>}
    {items?.map(item=><details key={item.id}>
      <summary>{item.title} · {item.entries.length} 项 · {audiences[item.audience]} · 只读</summary>
      {item.entries.map((entry,index)=><div key={index}>
        <strong>{index+1}. {entry.title}</strong><pre style={plainStyle}>{entry.excerpt}</pre>
      </div>)}
      {item.authorId===userId&&(remove===item.id?<div className="button-row">
        <button type="button" className="secondary-button" disabled={busy}
          onClick={()=>void run({kind:"withdraw",id:item.id})}>确认撤销整组</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={()=>setRemove(null)}>取消</button>
      </div>:<button type="button" className="secondary-button" disabled={busy}
        onClick={()=>setRemove(item.id)}>撤销集合共享</button>)}
    </details>)}
    {remove&&items===null&&<button type="button" className="secondary-button" disabled={busy}
      onClick={()=>void run({kind:"withdraw",id:remove})}>重试撤销同一集合</button>}
  </section>;
}
