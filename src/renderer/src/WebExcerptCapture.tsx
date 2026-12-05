import {useState,type FormEvent} from "react";
import type {KnowledgeDocument} from "../../shared/knowledge-model";
import {parseWebExcerpt,sanitizeExcerptUrl,WEB_EXCERPT_BOUNDS} from "../../shared/web-excerpt";

const empty={title:"",url:"",text:""};

export default function WebExcerptCapture({disabled,perform,onImported}:{
  disabled:boolean;perform:(work:()=>Promise<void>)=>Promise<void>;
  onImported:(result:{document:KnowledgeDocument;changed:boolean})=>Promise<void>;
}){
  const [draft,setDraft]=useState(empty);
  let citation="";
  try{citation=sanitizeExcerptUrl(draft.url);}catch{/* The form explains invalid URLs. */}
  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled)return;
    void perform(async()=>{
      const result=await window.desktop.knowledge.importWebExcerpt(parseWebExcerpt(draft));
      setDraft(empty);
      await onImported(result);
    });
  }
  return <details className="panel kb-source-lifecycle">
    <summary>摘录网页正文到本机</summary>
    <form className="kb-card-form" aria-label="网页摘录" onSubmit={save}>
      <p className="privacy-note">粘贴要保留的正文与来源。只保存纯文本，不打开网页、读取浏览器内容或连接网络。
        来源地址不保留查询参数和片段，避免存入跟踪参数。需要时可手动复制来源地址。</p>
      <label>摘录标题<input required disabled={disabled} maxLength={WEB_EXCERPT_BOUNDS.title}
        value={draft.title} onChange={event=>setDraft({...draft,title:event.target.value})}/></label>
      <label>网页地址<input required disabled={disabled} type="url" maxLength={WEB_EXCERPT_BOUNDS.url}
        placeholder="https://example.org/article" value={draft.url}
        onChange={event=>setDraft({...draft,url:event.target.value})}/></label>
      {draft.url&&<p role="status">{citation?"将保存的来源："+citation:"请输入不含账号或密码的 HTTP(S) 地址。"}</p>}
      <label>摘录正文<textarea required disabled={disabled} maxLength={WEB_EXCERPT_BOUNDS.text}
        value={draft.text} rows={5} onChange={event=>setDraft({...draft,text:event.target.value})}/></label>
      <div className="button-row">
        <button type="submit" className="primary-button"
          disabled={disabled||!citation||!draft.title.trim()||!draft.text.trim()}>保存网页摘录</button>
        <button type="button" className="secondary-button" disabled={disabled||!(draft.title||draft.url||draft.text)}
          onClick={()=>setDraft(empty)}>清空草稿</button>
      </div>
    </form>
  </details>;
}
