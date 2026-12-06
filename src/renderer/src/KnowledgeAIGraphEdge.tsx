import {useEffect,useRef,useState} from "react";
import type {AIPreview,AIStatus} from "../../shared/ai-model";
import type {AIGraphEdgeDraft} from "../../shared/knowledge-ai-graph-edge";
import type {GraphEdge,GraphNode,KnowledgeRelation} from "../../shared/knowledge-graph-model";

export default function KnowledgeAIGraphEdge({source,target,onSaved,disabled}:{
  source:GraphNode;target:GraphNode;onSaved:(edge:GraphEdge)=>Promise<void>;disabled:boolean;
}){
  const mounted=useRef(false),owned=useRef<string|null>(null),inProcess=useRef(false);
  const [status,setStatus]=useState<AIStatus|null>(null);
  const [preview,setPreview]=useState<AIPreview|null>(null);
  const [draft,setDraft]=useState<AIGraphEdgeDraft|null>(null);
  const [checked,setChecked]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  function loadStatus(){
    void window.desktop.ai.status().then(s=>{if(mounted.current)setStatus(s);}).catch(()=>{});
  }
  useEffect(()=>{
    mounted.current=true;loadStatus();
    return ()=>{
      mounted.current=false;
      const id=owned.current;owned.current=null;
      if(id)void window.desktop.ai.graphEdge.cancel(id).catch(()=>{});
    };
  },[]);
  async function run(action:()=>Promise<void>){
    if(inProcess.current||disabled)return;
    inProcess.current=true;setBusy(true);setError("");
    try{await action();}
    catch(e){if(mounted.current)setError(e instanceof Error?e.message:"未完成 AI 关系草稿操作。");}
    finally{inProcess.current=false;if(mounted.current)setBusy(false);}
  }
  async function prepare(){
    const value=await window.desktop.ai.graphEdge.prepare({sourceId:source.id,targetId:target.id});
    if(!mounted.current){await window.desktop.ai.graphEdge.cancel(value.approvalId);return;}
    owned.current=value.approvalId;setPreview(value);
  }
  async function generate(){
    if(!preview)return;
    try{
      const value=await window.desktop.ai.graphEdge.confirm(preview.approvalId);
      if(mounted.current){setDraft(value);setChecked(false);}
    }catch(e){if(mounted.current)owned.current=null;throw e;}
    finally{if(mounted.current){setPreview(null);loadStatus();}}
  }
  async function cancel(){
    const id=owned.current;
    if(id)await window.desktop.ai.graphEdge.cancel(id);
    if(mounted.current){owned.current=null;setPreview(null);setDraft(null);setChecked(false);}
  }
  async function save(){
    if(!draft||!checked)return;
    const edge=await window.desktop.ai.graphEdge.save({id:draft.id,relation:draft.relation,note:draft.note,
      confirmation:"REVIEWED_BOTH_GRAPH_SOURCES"});
    if(mounted.current){owned.current=null;setDraft(null);setChecked(false);await onSaved(edge);}
  }
  const blocked=disabled||busy;
  return <section className="kb-ai-helper" aria-label="AI 关系草稿">
    <h3>为选定的两个节点起草关系</h3>
    <p>仅使用上方选定的起点与终点。先核对发给模型的内容，草稿不会自动保存。</p>
    {!preview&&!draft&&<button type="button" className="secondary-button"
      disabled={blocked||!status?.connected||status.running||status.remainingToday===0}
      onClick={()=>void run(prepare)}>预览 AI 关系请求</button>}
    {!status?.connected&&<p className="help-text">未连接模型时，可以继续手动建立关系。</p>}
    {preview&&<div className="ai-preview" aria-label="模型接收内容">
      <p>接收方：{preview.endpointLabel} · 模型：{preview.model} · 最多 {preview.maxOutputTokens} 个输出 token</p>
      <pre className="ai-question-preview">{preview.prompt}</pre>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={blocked} onClick={()=>void run(generate)}>确认发送并起草</button>
        <button type="button" className="secondary-button" disabled={blocked} onClick={()=>void run(cancel)}>取消预览</button>
      </div>
    </div>}
    {draft&&<form className="kb-card-form" onSubmit={e=>{e.preventDefault();void run(save);}}>
      <p>请核对方向及说明是否得到两边引文支持：{source.title} → {target.title}。</p>
      {([source,target] as const).map((node,i)=><div className="kg-evidence" key={node.id}>
        <small>{i===0?"起点":"终点"} · {node.documentTitle} · {node.sourcePage?`第 ${node.sourcePage} 页 · `:""}
          片段 #{node.sourceOrdinal+1} · 版本 {node.sourceRevision}</small>
        <p>{i===0?draft.sourceQuote:draft.targetQuote}</p>
      </div>)}
      <label>关系类型<select value={draft.relation} disabled={blocked}
        onChange={e=>{setChecked(false);setDraft({...draft,relation:e.target.value as KnowledgeRelation});}}>
        <option value="related">相关</option><option value="supports">支持</option><option value="contrasts">对比/矛盾</option>
      </select></label>
      <label>关系说明<textarea maxLength={600} rows={3} disabled={blocked} value={draft.note}
        onChange={e=>{setChecked(false);setDraft({...draft,note:e.target.value});}}/></label>
      <label><input type="checkbox" checked={checked} disabled={blocked} onChange={e=>setChecked(e.target.checked)}/>
        我已核对两边原文、关系方向及说明</label>
      <div className="button-row">
        <button type="submit" className="primary-button" disabled={blocked||!checked}>保存关系到本机图谱</button>
        <button type="button" className="secondary-button" disabled={blocked} onClick={()=>void run(cancel)}>丢弃草稿</button>
      </div>
    </form>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
