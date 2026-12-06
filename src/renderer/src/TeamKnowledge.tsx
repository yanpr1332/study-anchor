import {useCallback,useEffect,useRef,useState} from "react";
import type {SharedMember} from "../../shared/cloud-model";
import type {
  KnowledgeShareAudience,KnowledgeShareKind,KnowledgeSharePreview,KnowledgeShareSelection,
  TeamKnowledgeRequest,WorkspaceKnowledgeShare,
} from "../../shared/team-knowledge";

const audienceLabels:Record<KnowledgeShareAudience,string>={
  all:"所有现有及今后加入的小组成员",owner:"仅小组所有者",member:"仅普通成员",
};
type Choice={id:string;title:string};
type Draft={selection:KnowledgeShareSelection;preview:KnowledgeSharePreview;id:string};
export default function TeamKnowledge({workspaceId,workspaceName,userId,members}:{
  workspaceId:string;workspaceName:string;userId:string;members:SharedMember[];
}){
  const [items,setItems]=useState<WorkspaceKnowledgeShare[]|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [compose,setCompose]=useState(false);
  const [choices,setChoices]=useState<Choice[]>([]);
  const [sourceKind,setSourceKind]=useState<KnowledgeShareKind>("document");
  const [sourceId,setSourceId]=useState("");
  const [audience,setAudience]=useState<KnowledgeShareAudience>("all");
  const [draft,setDraft]=useState<Draft|null>(null);
  const [pendingWithdraw,setPendingWithdraw]=useState<string|null>(null);
  const active=useRef(false),inFlight=useRef(false),optionToken=useRef(0);

  const run=useCallback(async(request:TeamKnowledgeRequest)=>{
    if(!active.current||inFlight.current)return;
    inFlight.current=true;
    if(request.kind!=="list"){setBusy(true);setError("");setNotice("");}
    try{
      const result=await window.desktop.cloud.teamKnowledge(workspaceId,request);
      if(!active.current)return;
      if(result.kind==="unavailable"){
        setItems(null);setError("当前小组服务尚未安装知识共享迁移。");return;
      }
      if(result.kind!=="ready"){
        setItems(null);setError("尚未确认操作结果。请用同一次操作重试，或刷新查看。");return;
      }
      if(result.accountId!==userId)throw Error("账号已切换。");
      setItems(result.items);setError("");
      if(request.kind==="share"){setDraft(null);setSourceId("");setCompose(false);setNotice("已共享预览中的只读文本。");}
      if(request.kind==="withdraw"){setPendingWithdraw(null);setNotice("已撤销后续访问。");}
    }catch(e){
      if(active.current){
        setItems(null);setError(request.kind==="list"?"无法验证当前小组知识，已隐藏上次结果。":
          e instanceof Error&&e.message.includes("重新预览")?"选中的资料或范围已改变，请重新预览。":
          "未能确认操作结果。可重试或先刷新核对。");
      }
    }finally{
      inFlight.current=false;
      if(active.current&&request.kind!=="list")setBusy(false);
    }
  },[workspaceId,userId]);

  useEffect(()=>{
    active.current=true;
    void run({kind:"list"});
    const timer=window.setInterval(()=>void run({kind:"list"}),10000);
    return ()=>{active.current=false;window.clearInterval(timer);};
  },[run]);
  useEffect(()=>{
    const token=++optionToken.current;
    setChoices([]);
    if(!compose)return;
    const options=sourceKind==="document"?window.desktop.knowledge.documents():
      window.desktop.knowledge.graph().then(graph=>graph.nodes);
    void options.then(list=>{
      if(active.current&&token===optionToken.current)
        setChoices(list.map(({id,title})=>({id,title})));
    }).catch(()=>{
      if(active.current&&token===optionToken.current)setNotice("无法加载本机资料。");
    });
    return ()=>{optionToken.current++;};
  },[compose,sourceKind]);

  async function preview(){
    if(!sourceId||inFlight.current)return;
    const selection={sourceId,sourceKind,audience};
    inFlight.current=true;setBusy(true);setNotice("");setError("");setDraft(null);
    try{
      const value=await window.desktop.cloud.teamKnowledgePreview(workspaceId,selection);
      if(active.current)setDraft({selection,preview:value,id:crypto.randomUUID()});
    }catch(e){
      if(active.current)setError(e instanceof Error?e.message:"无法读取所选内容。");
    }finally{
      inFlight.current=false;
      if(active.current)setBusy(false);
    }
  }

  return <section className="panel" aria-label="团队知识">
    <div className="eyebrow">TEAM KNOWLEDGE</div><h2>团队知识 · 只读快照</h2>
    <p className="privacy-note">只共享你预览并确认的文字，不含源文件、附件、图谱关系或本机路径。
      本机编辑不会同步到快照；撤销后可阻止再次访问，但无法收回已复制的内容。小组最多保留 40 条有效快照。</p>
    <div className="button-row">
      <button type="button" className="secondary-button" disabled={busy} onClick={()=>void run({kind:"list"})}>刷新共享知识</button>
      <button type="button" className="secondary-button" disabled={busy||(!compose&&items===null)}
        onClick={()=>{setDraft(null);setNotice("");setSourceId("");setCompose(!compose);}}>{compose?"关闭共享表单":"选择本机资料共享"}</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {compose&&<div className="cloud-form">
      <label>内容类型 <select value={sourceKind} disabled={busy} onChange={e=>{
        setSourceKind(e.target.value==="node"?"node":"document");setSourceId("");setDraft(null);
      }}><option value="document">文档文字</option><option value="node">节点笔记及证据</option></select></label>
      <label>本机条目 <select value={sourceId} disabled={busy} onChange={e=>{setSourceId(e.target.value);setDraft(null);}}>
        <option value="">请选择</option>{choices.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      <label>共享给 {workspaceName} 的 <select value={audience} disabled={busy} onChange={e=>{
        const value=e.target.value;
        setAudience(value==="owner"||value==="member"?value:"all");setDraft(null);
      }}>
        {Object.entries(audienceLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <div className="button-row"><button type="button" className="secondary-button" disabled={busy||!sourceId}
        onClick={()=>void preview()}>预览将共享的文字</button></div>
      {draft&&<section aria-label="确切共享预览">
        <h3>{draft.preview.title}</h3>
        <p>发送至 {workspaceName} · {audienceLabels[draft.preview.audience]} · 只读</p>
        {draft.preview.truncated&&<p>内容超过单条长度上限，只会共享下面显示的文字。</p>}
        <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"16rem",overflow:"auto"}}>{draft.preview.excerpt}</pre>
        <button type="button" className="primary-button" disabled={busy}
          onClick={()=>void run({kind:"share",id:draft.id,digest:draft.preview.digest,...draft.selection})}>确认共享此快照</button>
      </section>}
    </div>}
    {items?.length===0&&<p className="empty-state">当前没有你可访问的共享快照。</p>}
    {items?.map(item=><details key={item.id}>
      <summary>{item.title} · {members.find(member=>member.user_id===item.authorId)?.display_name??"小组成员"} ·
        {item.sourceKind==="document"?"文档":"节点"} · {audienceLabels[item.audience]}</summary>
      <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"20rem",overflow:"auto"}}>{item.excerpt}</pre>
      {item.authorId===userId&&<div className="button-row">
        {pendingWithdraw===item.id?<><span>确定停止对此快照的后续访问？</span>
          <button type="button" className="secondary-button" disabled={busy}
            onClick={()=>void run({kind:"withdraw",id:item.id})}>确认撤销</button>
          <button type="button" className="secondary-button" disabled={busy}
            onClick={()=>setPendingWithdraw(null)}>取消</button>
        </>:<button type="button" className="secondary-button" disabled={busy}
          onClick={()=>setPendingWithdraw(item.id)}>撤销共享</button>}
      </div>}
    </details>)}
    {items===null&&pendingWithdraw&&<button type="button" className="secondary-button" disabled={busy}
      onClick={()=>void run({kind:"withdraw",id:pendingWithdraw})}>重试撤销同一条快照</button>}
  </section>;
}
