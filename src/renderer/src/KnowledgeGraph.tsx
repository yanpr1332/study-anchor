import { useEffect,useState,type FormEvent } from "react";
import KnowledgeAIGraphEdge from "./KnowledgeAIGraphEdge";
import KnowledgeAIGraphDraft from "./KnowledgeAIGraphDraft";
import GraphLinkSuggestions from "./GraphLinkSuggestions";
import type { KnowledgeDocument,KnowledgePassage } from "../../shared/knowledge-model";
import { GRAPH_EDGE_EDIT_CHANGED,type GraphEdgeEdit,type GraphMergePreview,type KnowledgeGraphSnapshot,type GraphNode,type KnowledgeRelation } from "../../shared/knowledge-graph-model";

function errorMessage(e:unknown):string{return e instanceof Error?e.message:"知识图谱操作失败";}
const relationText:Record<KnowledgeRelation,string>={
  related:"相关",supports:"支持",contrasts:"对比/矛盾",
};
const empty:KnowledgeGraphSnapshot={nodes:[],edges:[]};

/** Explicitly human-curated graph. Neither the API nor this UI ever uploads content. */
export default function KnowledgeGraph({onOpenSource}:{
  onOpenSource:(documentId:string,ordinal:number)=>Promise<void>;
}){
  const [docs,setDocs]=useState<KnowledgeDocument[]>([]);
  const [graph,setGraph]=useState<KnowledgeGraphSnapshot>(empty);
  const [docId,setDocId]=useState("");
  const [ordinal,setOrdinal]=useState(0);
  const [source,setSource]=useState<KnowledgePassage|null>(null);
  const [title,setTitle]=useState("");
  const [note,setNote]=useState("");
  const [selectedId,setSelectedId]=useState("");
  const [editTitle,setEditTitle]=useState("");
  const [editNote,setEditNote]=useState("");
  const [from,setFrom]=useState("");
  const [to,setTo]=useState("");
  const [relation,setRelation]=useState<KnowledgeRelation>("related");
  const [edgeNote,setEdgeNote]=useState("");
  const [edgeEdit,setEdgeEdit]=useState<GraphEdgeEdit|null>(null);
  const [mergeId,setMergeId]=useState("");
  const [mergePreview,setMergePreview]=useState<GraphMergePreview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    let active=true;
    void Promise.all([window.desktop.knowledge.documents(),window.desktop.knowledge.graph()])
      .then(([items,snapshot])=>{
        if(!active)return;
        setDocs(items);setGraph(snapshot);
        setDocId(items[0]?.id??"");
      }).catch(e=>{if(active)setError(errorMessage(e));});
    return()=>{active=false;};
  },[]);
  async function refresh():Promise<void>{
    const snapshot=await window.desktop.knowledge.graph();
    setGraph(snapshot);
    setSelectedId(id=>snapshot.nodes.some(n=>n.id===id)?id:"");
    setEdgeEdit(edit=>edit&&snapshot.edges.some(e=>e.id===edit.id)?edit:null);
  }
  async function run(work:()=>Promise<void>):Promise<void>{
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try{await work();}catch(e){setError(errorMessage(e));}
    finally{setBusy(false);}
  }
  function selectNode(node:GraphNode):void{
    setSelectedId(node.id);setEditTitle(node.title);setEditNote(node.note);
    setMergeId("");setMergePreview(null);
  }
  async function loadSource():Promise<void>{
    await run(async()=>{
      const result=await window.desktop.knowledge.passage(docId,ordinal);
      setSource(result);
      setNotice("已加载本机原文片段。请核对证据后再创建节点。");
    });
  }
  async function createNode(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(!source || source.documentId!==docId || source.ordinal!==ordinal)return;
    await run(async()=>{
      const node=await window.desktop.knowledge.createNode({
        documentId:docId,sourceOrdinal:ordinal,expectedRevision:source.revision,title,note,
      });
      await refresh();
      selectNode(node);
      setTitle("");setNote("");
      setNotice("已创建带原文来源的知识节点；未调用 AI，也未共享。");
    });
  }
  async function updateNode(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(!selectedId)return;
    await run(async()=>{
      const node=await window.desktop.knowledge.editNode({
        id:selectedId,title:editTitle,note:editNote,
      });
      await refresh();selectNode(node);
      setNotice("已修改人工注释，原文证据及版本标记保持不变。");
    });
  }
  async function deleteNode(node:GraphNode):Promise<void>{
    if(!window.confirm(node.mergedSources?.length?
      "删除该节点、合并时保留的证据快照及全部关联边？原始资料和复习卡不会删除。":
      "删除该节点及所有关联边？资料和复习卡不会删除。"))return;
    await run(async()=>{
      await window.desktop.knowledge.deleteNode(node.id);
      await refresh();
      setSelectedId("");
      setNotice("节点和关联关系已删除。");
    });
  }
  async function previewMerge(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(!selectedId||!mergeId)return;
    await run(async()=>{
      setMergePreview(null);
      setMergePreview(await window.desktop.knowledge.previewGraphMerge({keepId:selectedId,mergeId}));
    });
  }
  async function confirmMerge():Promise<void>{
    if(!mergePreview)return;
    const {keep,absorbed,fingerprint}=mergePreview;
    await run(async()=>{
      setMergePreview(null);
      const result=await window.desktop.knowledge.confirmGraphMerge({keepId:keep.id,mergeId:absorbed.id,fingerprint});
      await refresh();selectNode(result);
      setNotice("节点已合并，原文证据、旧注释和关系说明已保留。");
    });
  }
  async function createEdge(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    await run(async()=>{
      await window.desktop.knowledge.createEdge({
        sourceId:from,targetId:to,relation,note:edgeNote,
      });
      await refresh();setEdgeNote("");
      setNotice("已创建人工确认的关系边，证据由两端知识节点追溯。");
    });
  }
  async function updateEdge(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(!edgeEdit)return;
    await run(async()=>{
      try{await window.desktop.knowledge.editEdge(edgeEdit);}
      catch(e){
        await refresh().catch(()=>{});
        if(errorMessage(e).includes(GRAPH_EDGE_EDIT_CHANGED))setEdgeEdit(null);
        throw e;
      }
      setEdgeEdit(null);await refresh();
      setNotice("关系已更新，两端的来源证据不变。");
    });
  }
  async function deleteEdge(id:string):Promise<void>{
    if(!window.confirm("删除这条知识关系？"))return;
    await run(async()=>{
      await window.desktop.knowledge.deleteEdge(id);await refresh();
    });
  }

  const selected=graph.nodes.find(n=>n.id===selectedId);
  const aiFrom=graph.nodes.find(n=>n.id===from&&!n.needsReview),aiTo=graph.nodes.find(n=>n.id===to&&!n.needsReview);
  const linked=graph.edges.some(e=>(e.sourceId===from&&e.targetId===to)||(e.sourceId===to&&e.targetId===from));
  const currentDoc=docs.find(d=>d.id===docId);
  const visible=graph.nodes.slice(-24);
  const coords=new Map(visible.map((node,index)=>[
    node.id,{x:420+280*Math.cos(index*Math.PI*2/Math.max(visible.length,1)-Math.PI/2),
      y:275+195*Math.sin(index*Math.PI*2/Math.max(visible.length,1)-Math.PI/2)},
  ] as const));
  const shownEdges=graph.edges.filter(e=>coords.has(e.sourceId)&&coords.has(e.targetId));
  return <section className="kg-space">
    <div className="connector-warning" role="note">
      <strong>人工知识图谱：</strong>节点必须引用本地资料的实际原文片段，关系由你确认。
      图谱不调用 AI、不扫描文件、不上传网络。更新来源后旧节点会显示待核对，
      不能用过期资料建立新的关系。若另行使用 AI 概念草稿，须先预览并手动确认发送。
    </div>
    {error&&<div className="error-banner" role="alert">{error}
      <button onClick={()=>setError("")}>关闭</button></div>}
    {notice&&<div className="connector-notice" role="status">{notice}</div>}
    <section className="panel kg-map-panel">
      <div className="panel-heading">
        <div><div className="eyebrow">LOCAL KNOWLEDGE MAP</div>
          <h2>知识图谱 · {graph.nodes.length} 个节点 / {graph.edges.length} 条关系</h2></div>
        <button className="secondary-button" disabled={busy} onClick={()=>void run(refresh)}>刷新图谱</button>
      </div>
      {visible.length===0?<p className="empty-state">尚无图谱节点。选一段原文创建第一个节点。</p>:
      <div className="kg-map-scroll">
        <svg viewBox="0 0 840 550" role="group" aria-label="个人知识节点与关系图" className="kg-map">
          {shownEdges.map(edge=>{
            const a=coords.get(edge.sourceId)!,b=coords.get(edge.targetId)!;
            const stale=graph.nodes.some(n=>(n.id===edge.sourceId||n.id===edge.targetId)&&n.needsReview);
            return <line key={edge.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              className={stale?"kg-edge-stale":edge.status==="pending"?"kg-edge-pending":"kg-edge-confirmed"}/>;
          })}
          {visible.map(node=>{
            const p=coords.get(node.id)!;
            return <g key={node.id} className={`${node.needsReview?"kg-node-stale":"kg-node-current"}${node.id===selectedId?" kg-node-selected":""}`}
              role="button" tabIndex={0} aria-pressed={node.id===selectedId} aria-label={`查看知识节点 ${node.title} 的来源${node.needsReview?"，旧版证据待核验":""}`}
              onClick={()=>selectNode(node)}
              onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();selectNode(node);}}}>
              <title>{node.title} · {node.documentTitle}{node.needsReview?" · 旧版证据待核验":""}</title>
              <circle cx={p.x} cy={p.y} r={40}/>
              {node.needsReview&&<text x={p.x+30} y={p.y-27} className="kg-node-warning">!</text>}
              <text x={p.x} y={p.y-3} textAnchor="middle">{node.title.slice(0,8)}</text>
              <text x={p.x} y={p.y+15} textAnchor="middle" className="kg-node-sub">{node.documentTitle.slice(0,9)}</text>
            </g>;
          })}
        </svg>
      </div>}
      {graph.nodes.length>24&&<p className="privacy-note">图中仅显示最近的 24 个节点，下面的完整节点列表仍可操作。</p>}
      <div className="kg-legend" aria-label="图谱图例"><span className="kg-key-confirmed">实线：人工确认关系</span><span className="kg-key-pending">长虚线：AI 待核验（预留）</span><span className="kg-key-stale">短虚线 / !：来源已变化</span></div>
      {visible.length>0&&<p className="kg-map-hint">选择图中节点，可在下方查看原文证据与人工注释。</p>}
    </section>
    <div className="kg-layout kg-detail-layout">
      <section className="panel">
        <div className="eyebrow">SOURCE & EVIDENCE</div><h2>节点与证据</h2>
        {graph.nodes.length===0&&<p className="empty-state">暂无节点，请在下方创建带原文证据的节点。</p>}
        {graph.nodes.length>0&&!selected&&<p className="kg-map-hint">请选择一个节点查看证据。</p>}
        <ul className="kb-document-list">{graph.nodes.map(node=><li key={node.id}>
          <button className={node.id===selectedId?"kb-doc-active":"kb-doc"}
            aria-pressed={node.id===selectedId} disabled={busy} onClick={()=>selectNode(node)}>
            {node.title} {node.fromAI&&<span className="kg-review-label">AI 起草 · 人工确认</span>} {node.needsReview&&<span className="kg-review-label">旧版证据待核验</span>}
          </button>
          <small>{node.documentTitle} · {node.sourcePage?`来源第 ${node.sourcePage} 页 · `:""}片段 #{node.sourceOrdinal+1} · 来源 v{node.sourceRevision}</small>
        </li>)}</ul>
        {selected&&<div className="kg-selection" aria-label="当前节点证据">
          <div className="kg-selected-heading"><strong>{selected.title}</strong><small>{selected.documentTitle} · 片段 #{selected.sourceOrdinal+1} · 来源 v{selected.sourceRevision}</small></div>
          {selected.needsReview&&<p className="retention-warning">该资料已重新导入，证据来自旧版。请与当前原文比对；若有变化，删除并重建节点。</p>}
          <div className="kg-evidence"><strong>创建节点时保存的原文证据</strong><p>{selected.evidence}</p></div>
          {!!selected.mergedSources?.length&&<section aria-label="合并保留的证据">
            <h3>合并保留的证据</h3>
            {selected.mergedSources.map(source=><div className="kg-evidence" key={source.id}>
              <strong>{source.title}{source.fromAI?" · AI 起草、人工确认":""}</strong>
              <small>{source.documentTitle} · {source.sourcePage? `第 ${source.sourcePage} 页 · `:""}
                片段 #{source.sourceOrdinal+1} · 来源 v{source.sourceRevision}</small>
              {source.needsReview&&<p className="retention-warning">原文已变化，以下是合并时保留的旧证据。</p>}
              <p>{source.evidence}</p>
              {source.note&&<p>原注释：{source.note}</p>}
              {!source.needsReview&&<button type="button" className="text-button" disabled={busy}
                onClick={()=>void onOpenSource(source.documentId,source.sourceOrdinal)}>打开此条原文</button>}
            </div>)}
          </section>}
          <form className="kb-card-form" onSubmit={event=>void updateNode(event)}>
            <label>名称<input required maxLength={120} disabled={busy} value={editTitle}
              onChange={e=>setEditTitle(e.target.value)}/></label>
            <label>注释<textarea rows={2} maxLength={600} disabled={busy} value={editNote}
              onChange={e=>setEditNote(e.target.value)}/></label>
            <button type="submit" className="secondary-button" disabled={busy}>保存人工注释</button>
          </form>
          <div className="button-row">
            <button className="secondary-button" disabled={busy}
              onClick={()=>void onOpenSource(selected.documentId,selected.sourceOrdinal)}>在资料中查看当前原文</button>
            <button className="text-button" disabled={busy} onClick={()=>void deleteNode(selected)}>删除节点</button>
          </div>
          {!selected.needsReview&&<GraphLinkSuggestions key={selected.id+":"+selected.updatedAt} node={selected}
            disabled={busy} onOpenSource={onOpenSource} onSaved={async()=>{
              await refresh();setNotice("已保存你确认的跨资料关系。");
            }}/>}
          {!selected.needsReview&&graph.nodes.some(n=>n.id!==selected.id&&!n.needsReview)&&
            <form className="kb-card-form" onSubmit={event=>void previewMerge(event)}>
              <label>合并到当前节点<select value={mergeId} disabled={busy} required
                onChange={event=>{setMergeId(event.target.value);setMergePreview(null);}}>
                <option value="">选择另一个节点</option>
                {graph.nodes.filter(n=>n.id!==selected.id&&!n.needsReview).map(n=>
                  <option key={n.id} value={n.id}>{n.title} · {n.documentTitle}</option>)}
              </select></label>
              <button type="submit" className="secondary-button" disabled={busy||!mergeId}>预览节点合并</button>
            </form>}
          {mergePreview&&<section className="kg-evidence" aria-label="节点合并预览">
            <strong>保留「{mergePreview.keep.title}」，合并「{mergePreview.absorbed.title}」</strong>
            {[mergePreview.keep,mergePreview.absorbed].map(n=><div key={n.id}>
              <small>{n.documentTitle} · 片段 #{n.sourceOrdinal+1} · 来源 v{n.sourceRevision}</small>
              <p>{n.evidence}</p>
              {!!n.mergedSources?.length&&<small>同时保留该节点已有的 {n.mergedSources.length} 条合并证据。</small>}
            </div>)}
            <p>原文文件和复习卡不变。合并后，第二个节点不再单独显示，不能直接撤销。</p>
            <p>迁移 {mergePreview.moves.length} 条关系，方向、类型与说明不变。</p>
            {!!mergePreview.moves.length&&<ul>{mergePreview.moves.map(({before,after,otherTitle})=>
              <li key={before.id}>{after.sourceId===mergePreview.keep.id?
                `${mergePreview.keep.title} → ${otherTitle}`:`${otherTitle} → ${mergePreview.keep.title}`}
                {" · "}{relationText[before.relation]}{before.note?` · ${before.note}`:""}</li>)}</ul>}
            <div className="button-row">
              <button type="button" className="primary-button" disabled={busy} onClick={()=>void confirmMerge()}>确认合并节点</button>
              <button type="button" className="secondary-button" disabled={busy} onClick={()=>setMergePreview(null)}>取消合并</button>
            </div>
          </section>}
        </div>}
      </section>
      <section className="panel">
        <div className="eyebrow">RELATIONSHIPS</div><h2>全部关系</h2>
        {graph.edges.length===0?<p className="empty-state">尚未建立关系，可以选两份文档中的不同节点进行关联。</p>:
        <ul className="kb-document-list">{graph.edges.map(edge=>{
          const a=graph.nodes.find(n=>n.id===edge.sourceId),b=graph.nodes.find(n=>n.id===edge.targetId);
          const canEdit=edge.status==="confirmed"&&!!a&&!!b&&!a.needsReview&&!b.needsReview;
          const edit=edgeEdit?.id===edge.id?edgeEdit:null;
          return <li key={edge.id}>
            <strong>{a?.title} — {relationText[edge.relation]} — {b?.title}</strong>
            <small>{a?.documentTitle} ↔ {b?.documentTitle} · {edge.status==="confirmed"?(edge.aiCitations?"AI 起草 · 人工确认":"人工已确认"):"待核验"}
              {a?.needsReview||b?.needsReview?" · 原文已改变":""}</small>
            {edge.note&&<p>{edge.note}</p>}
            {edge.aiCitations&&<details className="kg-evidence">
              <summary>查看起草时核对的原文证据</summary>
              {edge.aiCitations.length<2&&<p className="retention-warning">一侧或两侧原始资料已删除。</p>}
              {edge.aiCitations.map(citation=><div key={citation.side}>
                <small>{citation.side==="source"?"原起点":"原终点"} · {citation.documentTitle} ·
                  {citation.sourcePage?`第 ${citation.sourcePage} 页 · `:""}
                  片段 #{citation.sourceOrdinal+1} · 版本 {citation.sourceRevision}</small>
                <p>{citation.quote}</p>
                {citation.needsReview?<p className="retention-warning">这是旧版引文，当前资料已更新。</p>:
                  <button type="button" className="text-button" disabled={busy}
                    onClick={()=>void onOpenSource(citation.documentId,citation.sourceOrdinal)}>打开此条原文</button>}
              </div>)}
            </details>}
            {edit?<form className="kb-card-form" aria-label="编辑知识关系" onSubmit={event=>void updateEdge(event)}>
              <label>关系类型<select value={edit.relation} disabled={busy||!canEdit}
                onChange={e=>setEdgeEdit({...edit,relation:e.target.value as KnowledgeRelation})}>
                {Object.entries(relationText).map(([v,label])=><option key={v} value={v}>{label}</option>)}
              </select></label>
              <label>关系说明<textarea rows={3} maxLength={600} value={edit.note} disabled={busy||!canEdit}
                onChange={e=>setEdgeEdit({...edit,note:e.target.value})}/></label>
              <p>只修改关系类型和说明，两端节点和原文证据不会改变。</p>
              <div className="button-row">
                <button type="submit" className="primary-button" disabled={busy||!canEdit||
                  (edit.relation===edit.expectedRelation&&edit.note.trim()===edit.expectedNote)}>保存关系</button>
                <button type="button" className="secondary-button" disabled={busy}
                  onClick={()=>setEdgeEdit(null)}>取消编辑</button>
              </div>
            </form>:<div className="button-row">
              {canEdit&&<button type="button" className="secondary-button" disabled={busy}
                onClick={()=>setEdgeEdit({id:edge.id,relation:edge.relation,note:edge.note,
                  expectedRelation:edge.relation,expectedNote:edge.note})}>编辑关系</button>}
              <button type="button" className="text-button" disabled={busy}
                onClick={()=>void deleteEdge(edge.id)}>删除关系</button>
            </div>}
          </li>;
        })}</ul>}
      </section>
    </div>
    <div className="kg-layout kg-create-layout">
      <section className="panel">
        <div className="eyebrow">SOURCE-ANCHORED NODES</div>
        <h2>从原文创建知识节点</h2>
        {docs.length===0?<p className="empty-state">请先在资料与搜索页面导入文档。</p>:
        <form className="kb-card-form" onSubmit={event=>void createNode(event)}>
          <label>来源文档<select value={docId} disabled={busy} onChange={e=>{
            setDocId(e.target.value);setOrdinal(0);setSource(null);
          }}>{docs.map(d=><option key={d.id} value={d.id}>{d.title}</option>)}</select></label>
          <label>原文片段编号（从 1 开始）
            <input type="number" min={1} max={currentDoc?.chunkCount??1}
              disabled={busy} value={ordinal+1}
              onChange={e=>{setOrdinal(Number(e.target.value)-1);setSource(null);}}/>
          </label>
          <button className="secondary-button" type="button" disabled={busy||!docId}
            onClick={()=>void loadSource()}>读取并核对来源</button>
          {source&&source.documentId===docId&&source.ordinal===ordinal&&
          <div className="kg-evidence">
            <small>{source.documentTitle} · {source.pageNumber?`来源第 ${source.pageNumber} 页 · `:""}原文片段 #{source.ordinal+1} · 版本 {source.revision}</small>
            <p>{source.body.slice(0,600)}</p>
          </div>}
          <label>知识概念名称
            <input required maxLength={120} disabled={busy} value={title}
              placeholder="例如：DNA 复制" onChange={e=>setTitle(e.target.value)}/></label>
          <label>人工注释（可选）
            <textarea maxLength={600} rows={3} value={note} disabled={busy}
              onChange={e=>setNote(e.target.value)}/></label>
          <button className="primary-button" type="submit"
            disabled={busy||!source||source.documentId!==docId||source.ordinal!==ordinal}>
            建立带证据节点
          </button>
        </form>}
        {source&&source.documentId===docId&&source.ordinal===ordinal&&
          <KnowledgeAIGraphDraft key={source.documentId+":"+source.ordinal+":"+source.revision}
            passage={source} disabled={busy} onSaved={async node=>{
              await refresh();selectNode(node);setNotice("已把人工核对的概念保存到本机图谱。");
            }}/>}
      </section>
      <section className="panel">
        <div className="eyebrow">MANUAL RELATIONS</div><h2>建立节点关系</h2>
        <form className="kb-card-form" onSubmit={event=>void createEdge(event)}>
          <label>起点节点<select value={from} required disabled={busy} onChange={e=>setFrom(e.target.value)}>
            <option value="">选择起点</option>
            {graph.nodes.map(n=><option key={n.id} value={n.id}>{n.title} · {n.documentTitle}{n.needsReview?"（待核对）":""}</option>)}
          </select></label>
          <label>关系<select value={relation} disabled={busy}
            onChange={e=>setRelation(e.target.value as KnowledgeRelation)}>
            {Object.entries(relationText).map(([v,label])=><option key={v} value={v}>{label}</option>)}
          </select></label>
          <label>终点节点<select value={to} required disabled={busy} onChange={e=>setTo(e.target.value)}>
            <option value="">选择终点</option>
            {graph.nodes.map(n=><option key={n.id} value={n.id}>{n.title} · {n.documentTitle}{n.needsReview?"（待核对）":""}</option>)}
          </select></label>
          <label>人工说明（可选）<textarea rows={3} maxLength={600}
            value={edgeNote} disabled={busy} onChange={e=>setEdgeNote(e.target.value)}/></label>
          <button className="primary-button" type="submit"
            disabled={busy||graph.nodes.length<2||!from||!to||from===to}>
            确认并创建关系
          </button>
        </form>
        {aiFrom&&aiTo&&aiFrom.id!==aiTo.id&&!linked&&<KnowledgeAIGraphEdge
          key={aiFrom.id+":"+aiFrom.updatedAt+":"+aiTo.id+":"+aiTo.updatedAt}
          source={aiFrom} target={aiTo} disabled={busy} onSaved={async()=>{
            await refresh();setNotice("已保存人工核对的关系，两侧引文均留在本机。");
          }}/>}
        <p className="privacy-note">来源文档不同也可关联，点击图谱节点可查看两侧来源。手工建立的关系为「已确认」，不是 AI 自动发现。</p>
      </section>
    </div>
  </section>;
}
