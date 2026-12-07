import {useEffect,useRef,useState,type RefObject} from "react";
import type {AIPreview} from "../../shared/ai-model";
import {MAIL_EDIT_EXCERPT_MAX,type MailAIEditMode} from "../../shared/mail-ai-edit";

type Selection={body:string;start:number;end:number};
type Props={body:string;input:RefObject<HTMLTextAreaElement|null>;disabled:boolean;
  onReplace:(body:string)=>void;};
const errorText=(error:unknown)=>error instanceof Error?error.message:"草稿建议未完成，原稿未更改。";

export default function MailAIEditPanel({body,input,disabled,onReplace}:Props){
  const [mode,setMode]=useState<MailAIEditMode>("polish");
  const [selected,setSelected]=useState<Selection|null>(null);
  const [allowed,setAllowed]=useState(false);
  const [preview,setPreview]=useState<AIPreview|null>(null);
  const [suggestion,setSuggestion]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const epoch=useRef(0);
  const ai=window.desktop.mail.editAI;
  const valid=!!selected&&selected.body===body;
  const excerpt=selected?.body.slice(selected.start,selected.end)??"";
  const replacement=selected&&suggestion!==null
    ?selected.body.slice(0,selected.start)+suggestion+selected.body.slice(selected.end):null;

  function clear(){
    epoch.current++;
    setSelected(null);setAllowed(false);setPreview(null);setSuggestion(null);setBusy(false);
    void ai.cancel().catch(()=>{});
  }
  useEffect(()=>()=>{epoch.current++;void window.desktop.mail.editAI.cancel().catch(()=>{});},[]);
  useEffect(()=>{
    if(selected&&!valid){
      clear();
      setError("草稿已变更，请重新选择片段。没有替换正文。");
    }
  },[selected,valid]);

  function select(){
    const element=input.current;
    if(!element)return;
    const start=element.selectionStart,end=element.selectionEnd;
    clear();setError("");
    if(start>=end||end-start>MAIL_EDIT_EXCERPT_MAX||!body.slice(start,end).trim()){
      setError("请先在正文中选取 1–1000 字符的非空纯文本。");return;
    }
    setSelected({body,start,end});
  }

  async function prepare(){
    if(!valid||!allowed||busy||disabled)return;
    setBusy(true);setError("");
    const current=++epoch.current;
    try{
      const p=await ai.prepare({mode,excerpt,allowSendOnce:true});
      if(epoch.current===current)setPreview(p);
    }catch(error){if(epoch.current===current)setError(errorText(error));}
    finally{if(epoch.current===current)setBusy(false);}
  }
  async function confirm(){
    if(!preview||!valid||busy||disabled)return;
    setBusy(true);setError("");
    const current=++epoch.current;
    try{
      const result=await ai.confirm(preview.approvalId);
      if(epoch.current===current)setSuggestion(result?.body??null);
    }catch(error){if(epoch.current===current)setError(errorText(error));}
    finally{if(epoch.current===current){setPreview(null);setAllowed(false);setBusy(false);}}
  }
  function apply(){
    if(!valid||replacement===null||replacement.length>10000||disabled)return;
    onReplace(replacement);
    clear();setError("");
  }

  return <section className="mail-drafts" aria-label="草稿 AI 润色和翻译">
    <div className="button-row"><button type="button" className="secondary-button" onClick={select}
      disabled={disabled||busy||!body.trim()}>载入选中的正文片段</button>
      {selected&&<button type="button" className="secondary-button" onClick={()=>{clear();setError("");}}>清除草稿 AI 建议</button>}
    </div>
    <p className="privacy-note">先选中正文的一小段。不会发送主题、收件人、附件或未选正文。AI 只给建议，不保存或发送邮件。</p>
    {error&&<p role="alert">{error}</p>}
    {selected&&valid&&!preview&&suggestion===null&&<>
      <div className="mail-preview-body">{excerpt}</div>
      <label>处理方式<select value={mode} disabled={busy||disabled} onChange={e=>setMode(e.target.value as MailAIEditMode)}>
        <option value="polish">润色</option><option value="to-zh">翻译成简体中文</option><option value="to-en">翻译成英文</option>
      </select></label>
      <label><input type="checkbox" checked={allowed} disabled={busy||disabled} onChange={e=>setAllowed(e.target.checked)}/>仅本次允许外发这段文字</label>
      <button type="button" className="secondary-button" disabled={!allowed||busy||disabled} onClick={()=>void prepare()}>预览外发内容</button>
    </>}
    {preview&&valid&&<div className="ai-preview">
      <p>发送给 {preview.provider}（{preview.endpointLabel}）的 {preview.model}。调用可能产生费用。</p>
      <div className="ai-question-preview" style={{whiteSpace:"pre-wrap"}}>{preview.prompt}</div>
      <button type="button" className="secondary-button" disabled={busy||disabled} onClick={()=>void confirm()}>确认调用模型</button>
    </div>}
    {suggestion!==null&&valid&&<>
      <label>待核对的纯文本建议<textarea rows={4} maxLength={1800} value={suggestion} disabled={disabled}
        onChange={e=>setSuggestion(e.target.value)}/></label>
      <button type="button" className="secondary-button" disabled={disabled||!suggestion.trim()||replacement===null||replacement.length>10000}
        onClick={apply}>只替换原选段</button>
      <p className="privacy-note">替换只编辑当前正文；仍需你单独保存或预览并确认发送。</p>
    </>}
  </section>;
}
