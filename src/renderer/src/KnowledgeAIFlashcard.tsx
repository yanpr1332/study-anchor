import {useEffect,useRef,useState} from "react";
import type {AIPreview,AIStatus} from "../../shared/ai-model";
import {CHOICE_OPTION_MAX,type KnowledgePassage} from "../../shared/knowledge-model";
import type {ReviewMistake} from "../../shared/review-mistake-model";
import type {AIReviewDraft,AIReviewKind} from "../../shared/knowledge-ai-card";

function explain(error:unknown):string{
  return error instanceof Error?error.message:"AI 复习卡候选处理失败";
}

/** No request on mount. Preview, each AI call and local save are separate actions. */
export default function KnowledgeAIFlashcard({passage,mistake,onCreated}:(
  {passage:KnowledgePassage;mistake?:never}|{mistake:ReviewMistake;passage?:never}
)&{onCreated:()=>Promise<void>}){
  const [status,setStatus]=useState<AIStatus|null>(null);
  const [intent,setIntent]=useState<{preview:AIPreview;kind:AIReviewKind}|null>(null);
  const [draft,setDraft]=useState<AIReviewDraft|null>(null);
  const [reviewed,setReviewed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const mounted=useRef(false);
  const owned=useRef<string|null>(null);
  useEffect(()=>{
    mounted.current=true;
    void window.desktop.ai.status().then(value=>{if(mounted.current)setStatus(value);})
      .catch(reason=>{if(mounted.current)setError(explain(reason));});
    return ()=>{
      mounted.current=false;
      const id=owned.current;owned.current=null;
      if(id)void window.desktop.ai.reviewCard.cancel(id).catch(()=>{});
    };
  },[]);

  async function prepare(kind:AIReviewKind):Promise<void>{
    if(busy||intent||draft)return;
    setBusy(true);setError("");setNotice("");setReviewed(false);
    try{
      const preview=await window.desktop.ai.reviewCard.prepare(passage?{documentId:passage.documentId,
        ordinal:passage.ordinal,revision:passage.revision,kind}:{mistakeId:mistake.id,kind});
      if(!mounted.current){await window.desktop.ai.reviewCard.cancel(preview.approvalId);return;}
      owned.current=preview.approvalId;setIntent({preview,kind});
    }catch(reason){if(mounted.current)setError(explain(reason));}
    finally{if(mounted.current)setBusy(false);}
  }
  async function cancel():Promise<void>{
    const id=owned.current;if(!id||busy)return;
    setBusy(true);setError("");
    try{
      await window.desktop.ai.reviewCard.cancel(id);
      if(!mounted.current)return;
      owned.current=null;
      setIntent(null);setDraft(null);setReviewed(false);
      setNotice(intent?"已取消预览，没有发送该段原文。":"已丢弃草稿，没有保存复习卡。");
    }catch(reason){if(mounted.current)setError(explain(reason));}
    finally{if(mounted.current)setBusy(false);}
  }
  async function confirm():Promise<void>{
    if(busy||!intent)return;
    setBusy(true);setError("");setNotice("");
    try{
      const candidate=await window.desktop.ai.reviewCard.confirm(intent.preview.approvalId);
      if(!mounted.current)return;
      setDraft(candidate);
      setNotice("这是未经核实的 AI 候选。逐字引文存在不代表答案或选项正确，请对照本机原文核对。");
    }catch(reason){
      if(mounted.current){owned.current=null;setError(explain(reason));}
    }finally{
      if(mounted.current){setIntent(null);setBusy(false);}
      void window.desktop.ai.status().then(value=>{if(mounted.current)setStatus(value);}).catch(()=>{});
    }
  }
  async function save():Promise<void>{
    if(busy||!draft||!reviewed)return;
    setBusy(true);setError("");setNotice("");
    try{
      await window.desktop.ai.reviewCard.save({id:draft.id,question:draft.question,answer:draft.answer,
        ...(draft.kind==="choice"?{distractors:draft.distractors}:{}),
        confirmation:"REVIEWED_SOURCE_AND_ANSWERS"});
      if(!mounted.current)return;
      owned.current=null;setDraft(null);setReviewed(false);
      setNotice("已人工审核并保存到本机，引用当前原文版本及逐字引文。");
      await onCreated();
    }catch(reason){if(mounted.current){setReviewed(false);setError(explain(reason));}}
    finally{if(mounted.current)setBusy(false);}
  }
  function update(patch:Partial<Pick<AIReviewDraft,"question"|"answer"|"distractors">>):void{
    setDraft(current=>current?{...current,...patch}:null);setReviewed(false);
  }
  const disabled=busy||!status?.connected||status.remainingToday===0||status.running;
  const choice=draft?.kind==="choice";
  return <section className="kb-ai-helper" aria-label="AI 辅助复习卡候选">
    <div className="eyebrow">OPTIONAL AI REVIEW DRAFT</div>
    <h3>{mistake?"围绕这条错题起草新练习":"从这一段原文起草闪卡或单选题"}</h3>
    <p className="privacy-note">先预览完整外发内容，再确认一次可能付费的模型调用，最后人工核对并保存到本机。不自动发送、不自动重试、不自动保存。</p>
    <p className="help-text">{status?.connected?"已连接 "+status.model+" · 今日剩余 "+status.remainingToday+" 次":
      "未连接 AI 服务时可以继续手动创建复习卡。"}</p>
    {!intent&&!draft&&<div className="button-row">
      <button type="button" className="secondary-button" disabled={disabled}
        onClick={()=>void prepare("flashcard")}>预览 AI 闪卡请求</button>
      <button type="button" className="secondary-button" disabled={disabled}
        onClick={()=>void prepare("choice")}>预览 AI 单选题请求</button>
    </div>}
    {intent&&<div className="ai-preview" role="region" aria-label="复习卡模型外传内容预览">
      <strong>确认外发并生成{intent.kind==="choice"?"单选题":"闪卡"}草稿</strong>
      <p>接收方：{intent.preview.endpointLabel} · 模型：{intent.preview.model} · 最多 {intent.preview.maxOutputTokens} 个输出 token</p>
      <pre className="ai-question-preview">{intent.preview.prompt}</pre>
      <p className="privacy-note">只发送上方预览的内容。{mistake?"预览包括这一条错题的原题、误选、正确选项和关联原文；不发送其他错题或简答作答。":
        "资料："+passage.documentTitle+" · 第 "+passage.revision+" 版 · 片段 #"+(passage.ordinal+1)+
        (passage.pageNumber?" · 来源第 "+passage.pageNumber+" 页":"")+"。"}</p>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy} onClick={()=>void confirm()}>确认外传并生成候选</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={()=>void cancel()}>取消预览</button>
      </div>
    </div>}
    {draft&&<div className="ai-preview" role="region" aria-label={choice?"人工核对 AI 单选题":"人工核对 AI 闪卡"}>
      <strong>人工核对原文、编辑后再保存</strong>
      <label>候选问题<input value={draft.question} maxLength={500} disabled={busy}
        onChange={event=>update({question:event.target.value})}/></label>
      <label>{choice?"正确选项":"候选答案"}<textarea value={draft.answer} rows={3}
        maxLength={choice?CHOICE_OPTION_MAX:2000} disabled={busy}
        onChange={event=>update({answer:event.target.value})}/></label>
      {choice&&draft.distractors?.map((option,index)=><label key={index}>错误选项 {index+1}
        <input required value={option} maxLength={CHOICE_OPTION_MAX} disabled={busy}
          onChange={event=>update({distractors:draft.distractors?.map((text,i)=>i===index?event.target.value:text)})}/></label>)}
      <p>原文逐字引文：</p>
      <pre className="kb-ai-source-evidence">{draft.evidenceQuote}</pre>
      <details><summary>{passage?"查看本机完整选定片段":"查看已发送的原文片段"}</summary>
        <pre className="kb-ai-source-evidence">{passage?.body??draft.sourceExcerpt}</pre></details>
      <label><input type="checkbox" checked={reviewed} disabled={busy} onChange={event=>setReviewed(event.target.checked)}/>
        {choice?"我已核对原文和所有选项，确认只有一项正确，其他三项明确错误。":"我已核对题目、答案和原文，确认内容准确。"}</label>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy||!reviewed||!draft.question.trim()||
          !draft.answer.trim()||!!draft.distractors?.some(option=>!option.trim())}
          onClick={()=>void save()}>确认保存到本机知识库</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={()=>void cancel()}>丢弃候选</button>
      </div>
    </div>}
    {error&&<p className="error-message" role="alert">{error}</p>}
    {notice&&<p className="privacy-note" role="status">{notice}</p>}
  </section>;
}
