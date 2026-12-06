import {useEffect,useRef,useState} from "react";
import type {AIPreview,AIStatus} from "../../shared/ai-model";
import type {KnowledgePassage} from "../../shared/knowledge-model";
import type {AIGraphDraft} from "../../shared/knowledge-ai-graph";
import type {GraphNode} from "../../shared/knowledge-graph-model";

export default function KnowledgeAIGraphDraft({passage,onSaved,disabled}:{
  passage:KnowledgePassage;onSaved:(node:GraphNode)=>Promise<void>;disabled:boolean;
}){
  const mounted=useRef(false),owned=useRef<string|null>(null),inProcess=useRef(false);
  const [status,setStatus]=useState<AIStatus|null>(null);
  const [preview,setPreview]=useState<AIPreview|null>(null);
  const [draft,setDraft]=useState<AIGraphDraft|null>(null);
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
      if(id)void window.desktop.ai.graphDraft.cancel(id).catch(()=>{});
    };
  },[]);
  async function run(action:()=>Promise<void>){
    if(inProcess.current||disabled)return;
    inProcess.current=true;setBusy(true);setError("");
    try{await action();}
    catch(e){if(mounted.current)setError(e instanceof Error?e.message:"未完成 AI 概念草稿操作。");}
    finally{inProcess.current=false;if(mounted.current)setBusy(false);}
  }
  async function prepare(){
    const value=await window.desktop.ai.graphDraft.prepare({documentId:passage.documentId,
      ordinal:passage.ordinal,revision:passage.revision});
    if(!mounted.current){await window.desktop.ai.graphDraft.cancel(value.approvalId);return;}
    owned.current=value.approvalId;setPreview(value);
  }
  async function generate(){
    if(!preview)return;
    try{
      const value=await window.desktop.ai.graphDraft.confirm(preview.approvalId);
      if(mounted.current){setDraft(value);setChecked(false);}
    }catch(e){if(mounted.current)owned.current=null;throw e;}
    finally{if(mounted.current){setPreview(null);loadStatus();}}
  }
  async function cancel(){
    const id=owned.current;
    if(id)await window.desktop.ai.graphDraft.cancel(id);
    if(mounted.current){owned.current=null;setPreview(null);setDraft(null);setChecked(false);}
  }
  async function save(){
    if(!draft||!checked)return;
    const node=await window.desktop.ai.graphDraft.save({id:draft.id,title:draft.title,note:draft.note,
      confirmation:"REVIEWED_GRAPH_EVIDENCE"});
    if(mounted.current){owned.current=null;setDraft(null);setChecked(false);await onSaved(node);}
  }
  const blocked=disabled||busy;
  return <section className="kb-ai-helper" aria-label="AI 概念草稿">
    <h3>从选定片段起草概念</h3>
    <p>先查看发送内容，再确认调用你配置的模型。草稿不是事实判断，不会自动写入图谱。</p>
    {!preview&&!draft&&<button type="button" className="secondary-button"
      disabled={blocked||!status?.connected||status.running||status.remainingToday===0}
      onClick={()=>void run(prepare)}>预览 AI 概念请求</button>}
    {!status?.connected&&<p className="help-text">未连接模型时，可以继续手动创建节点。</p>}
    {preview&&<div className="ai-preview" aria-label="模型接收内容">
      <p>接收方：{preview.endpointLabel} · 模型：{preview.model} · 最多 {preview.maxOutputTokens} 个输出 token</p>
      <pre className="ai-question-preview">{preview.prompt}</pre>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={blocked} onClick={()=>void run(generate)}>确认发送并起草</button>
        <button type="button" className="secondary-button" disabled={blocked} onClick={()=>void run(cancel)}>取消预览</button>
      </div>
    </div>}
    {draft&&<form className="kb-card-form" onSubmit={e=>{e.preventDefault();void run(save);}}>
      <p>请核对概念和说明是否确实得到此引文支持。</p>
      <div className="kg-evidence">
        <small>{passage.documentTitle} · {passage.pageNumber?`第 ${passage.pageNumber} 页 · `:""}
          片段 #{passage.ordinal+1} · 版本 {passage.revision}</small><p>{draft.quote}</p>
      </div>
      <label>概念名称<input required maxLength={120} disabled={blocked} value={draft.title}
        onChange={e=>{setChecked(false);setDraft({...draft,title:e.target.value});}}/></label>
      <label>概念说明<textarea maxLength={600} rows={3} disabled={blocked} value={draft.note}
        onChange={e=>{setChecked(false);setDraft({...draft,note:e.target.value});}}/></label>
      <label><input type="checkbox" checked={checked} disabled={blocked} onChange={e=>setChecked(e.target.checked)}/>
        我已核对原文与概念说明</label>
      <div className="button-row">
        <button type="submit" className="primary-button" disabled={blocked||!checked||!draft.title.trim()}>保存到本机图谱</button>
        <button type="button" className="secondary-button" disabled={blocked} onClick={()=>void run(cancel)}>丢弃草稿</button>
      </div>
    </form>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
