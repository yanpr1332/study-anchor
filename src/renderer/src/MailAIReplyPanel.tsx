import {useEffect,useRef,useState} from "react";
import {AI_SYSTEM_INSTRUCTIONS,type AIPreview} from "../../shared/ai-model";
import {MAIL_REPLY_EXCERPT_MAX,MAIL_REPLY_PURPOSE_MAX,
  type MailReplySourcePreview,type MailReplySuggestion} from "../../shared/mail-ai-reply";
import type {MailRecord} from "../../shared/mail-model";

export default function MailAIReplyPanel({record,onApply,onClose}:{
  record:MailRecord;onApply:(record:MailRecord,body:string)=>Promise<boolean>;onClose:()=>void;
}){
  const bridge=window.desktop.mail.replyAI;
  const [source,setSource]=useState<MailReplySourcePreview|null>(null);
  const [range,setRange]=useState({start:0,end:0});
  const [purpose,setPurpose]=useState("");
  const [allowed,setAllowed]=useState(false);
  const [preview,setPreview]=useState<AIPreview|null>(null);
  const [suggestion,setSuggestion]=useState<MailReplySuggestion|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const sequence=useRef(0);

  useEffect(()=>()=>{sequence.current++;void bridge.cancel().catch(()=>{});},[bridge]);
  useEffect(()=>{
    if(!source)return;
    const handle=setTimeout(()=>{
      sequence.current++;
      setSource(null);setPreview(null);setAllowed(false);setBusy(false);
      setRange({start:0,end:0});setError("本机选段已过期，请重新读取。");
      void bridge.cancel().catch(()=>{});
    },Math.max(0,Date.parse(source.expiresAt)-Date.now()));
    return ()=>clearTimeout(handle);
  },[source,bridge]);

  const selected=source?.text.slice(range.start,range.end)??"";
  async function run(work:(id:number)=>Promise<void>){
    if(busy)return;
    const id=++sequence.current;setBusy(true);setError("");
    try{await work(id);}
    catch(reason){if(sequence.current===id)setError(reason instanceof Error?reason.message:"邮件草稿操作未完成。");}
    finally{if(sequence.current===id)setBusy(false);}
  }

  return <div className="ai-config-form" aria-label="起草单封邮件回复">
    <strong>AI 回复草稿（不会发送邮件）</strong>
    <p className="privacy-note">先在本机读取该邮件，再选一段原文。只有你确认的选段与回复目的会发给模型，不会额外附加邮件地址、主题或附件。</p>
    {!source&&!preview&&!suggestion&&<button className="secondary-button" type="button" disabled={busy}
      onClick={()=>void run(async id=>{
        const result=await bridge.load({account:record.account,uid:record.uid,uidValidity:record.uidValidity,receivedAt:record.receivedAt});
        if(sequence.current===id)setSource(result);
      })}>授权读取原文</button>}
    {source&&!preview&&!suggestion&&<>
      <label>在原文里选中一段
        <textarea readOnly rows={5} value={source.text} aria-label="本机来信纯文本"
          onSelect={e=>{
            if(busy)return;
            const {selectionStart:start,selectionEnd:end}=e.currentTarget;
            if(start!==range.start||end!==range.end){setRange({start,end});setAllowed(false);}
          }}/>
      </label>
      <p>已选 {selected.length}/{MAIL_REPLY_EXCERPT_MAX} 字符。</p>
      <label>你打算怎么回复？
        <textarea rows={2} maxLength={MAIL_REPLY_PURPOSE_MAX} value={purpose} disabled={busy}
          placeholder="例如：确认我会参加周三的讨论，请对方补发地点"
          onChange={e=>{setPurpose(e.target.value);setAllowed(false);}}/>
      </label>
      <label><input type="checkbox" checked={allowed}
        disabled={busy||!purpose.trim()||!selected.trim()||selected.length>MAIL_REPLY_EXCERPT_MAX}
        onChange={e=>setAllowed(e.target.checked)}/> 允许这一次将选段和回复目的发送给已配置的模型</label>
      <button type="button" className="primary-button" disabled={busy||!allowed}
        onClick={()=>void run(async id=>{
          const result=await bridge.prepare({sourceId:source.sourceId,...range,purpose,allowSendOnce:true});
          if(sequence.current===id){setPreview(result);setAllowed(false);}
        })}>核对将发给模型的内容</button>
    </>}
    {preview&&<div className="ai-preview" aria-label="模型外发的完整内容">
      <strong>未外发 · 请核对</strong>
      <p>{preview.provider}（{preview.endpointLabel}） · {preview.model} · 输出最多 {preview.maxOutputTokens} token。</p>
      <p>系统消息</p><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{AI_SYSTEM_INSTRUCTIONS}</pre>
      <p>用户消息</p><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{preview.prompt}</pre>
      <button type="button" className="primary-button" disabled={busy}
        onClick={()=>void run(async id=>{
          try{
            const result=await bridge.confirm(preview.approvalId);
            if(sequence.current===id){
              setSuggestion(result);
              if(!result)setError("已取消，未请求模型。");
            }
          }finally{
            if(sequence.current===id){setPreview(null);setSource(null);setRange({start:0,end:0});}
          }
        })}>确认仅本次发送给模型</button>
    </div>}
    {suggestion&&<div className="ai-answer" aria-label="待采用的回复正文">
      <strong>待核对 · 尚未发送</strong>
      <div className="mail-preview-body">{suggestion.body}</div>
      <p>模型：{suggestion.model}。采用后可编辑或保存，发送仍需单独确认。</p>
      <button className="primary-button" type="button" disabled={busy}
        onClick={()=>void run(async()=>{
          if(await onApply(record,suggestion.body))onClose();
        })}>采用正文，进入回复编辑</button>
    </div>}
    <button type="button" className="secondary-button" onClick={onClose}>
      {busy?"关闭并尝试中止（模型可能已计费）":"关闭 AI 回复"}
    </button>
    {error&&<p role="alert">{error}</p>}
  </div>;
}
