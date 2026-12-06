import {useRef,useState,type FormEvent} from "react";
import type {GraphLinkSuggestion,GraphNode,KnowledgeRelation} from "../../shared/knowledge-graph-model";

export default function GraphLinkSuggestions({node,disabled,onOpenSource,onSaved}:{
  node:GraphNode;disabled:boolean;
  onOpenSource:(documentId:string,ordinal:number)=>Promise<void>;onSaved:()=>Promise<void>;
}){
  const [items,setItems]=useState<GraphLinkSuggestion[]|null>(null);
  const [draft,setDraft]=useState<{item:GraphLinkSuggestion;relation:KnowledgeRelation;note:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const processing=useRef(false);
  async function run(work:()=>Promise<void>){
    if(processing.current||disabled)return;
    processing.current=true;setBusy(true);setError("");
    try{await work();}
    catch(e){setError(e instanceof Error?e.message:"本机跨资料关联操作未完成。");}
    finally{processing.current=false;setBusy(false);}
  }
  async function accept(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!draft)return;
    const {item,relation,note}=draft;
    await run(async()=>{
      await window.desktop.knowledge.confirmGraphLink({sourceId:item.source.id,targetId:item.target.id,
        fingerprint:item.fingerprint,relation,note});
      setItems(old=>old?.filter(x=>x.target.id!==item.target.id)??null);
      setDraft(null);
      await onSaved();
    });
  }
  return <section aria-label="跨资料关联建议" className="kg-evidence">
    <h3>跨资料关联建议</h3>
    <p>只比对本机图谱中已有节点的名称和原文，不调用 AI，也不会自动建立关系。</p>
    <button type="button" className="secondary-button" disabled={disabled||busy} onClick={()=>void run(async()=>{
      setDraft(null);setItems(null);
      setItems(await window.desktop.knowledge.previewGraphLinks(node.id));
    })}>{items===null?"查找跨资料建议":"刷新跨资料建议"}</button>
    {error&&<p role="alert">{error}</p>}
    {items?.length===0&&<p role="status">没有符合规则的未关联节点。你仍可以手动建立关系。</p>}
    {!!items?.length&&<ul className="kb-document-list">{items.map(item=><li key={item.target.id}>
      <strong>{item.target.title} · {item.target.documentTitle}</strong>
      <p>{item.basis==="same-title"?"节点名称相同":"两边原文都有相同词组"}：{item.match}</p>
      {draft?.item===item?<form aria-label="确认跨资料关系" className="kb-card-form" onSubmit={e=>void accept(e)}>
        {[item.source,item.target].map(endpoint=><div className="kg-evidence" key={endpoint.id}>
          <small>{endpoint.documentTitle} · {endpoint.sourcePage? `第 ${endpoint.sourcePage} 页 · `:""}
            片段 #{endpoint.sourceOrdinal+1} · 来源 v{endpoint.sourceRevision}</small>
          <p>{endpoint.evidence}</p>
          <button type="button" className="text-button" disabled={disabled||busy}
            onClick={()=>void run(()=>onOpenSource(endpoint.documentId,endpoint.sourceOrdinal))}>打开此条原文</button>
        </div>)}
        <label>关系类型<select value={draft.relation} disabled={disabled||busy}
          onChange={e=>setDraft({...draft,relation:e.target.value as KnowledgeRelation})}>
          <option value="related">相关</option><option value="supports">支持</option><option value="contrasts">对比/矛盾</option>
        </select></label>
        <label>关系说明<textarea rows={2} maxLength={600} disabled={disabled||busy} value={draft.note}
          onChange={e=>setDraft({...draft,note:e.target.value})}/></label>
        <div className="button-row">
          <button type="submit" className="primary-button" disabled={disabled||busy}>确认并保存关系</button>
          <button type="button" className="secondary-button" disabled={disabled||busy} onClick={()=>setDraft(null)}>取消核对</button>
        </div>
      </form>:<button type="button" className="text-button" disabled={disabled||busy}
        onClick={()=>setDraft({item,relation:"related",note:""})}>查看两侧依据</button>}
    </li>)}</ul>}
  </section>;
}
