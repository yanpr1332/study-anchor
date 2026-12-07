import {useEffect,useRef,useState} from "react";
import {AI_FOLDER_MAX_QUESTION_CHARS,AI_FOLDER_MAX_SELECTED_CHARS,
  type AIFolderQuestionAnswer,type AIProjectFolderExcerpt} from "../../shared/ai-project-folder-model";
import {AI_SYSTEM_INSTRUCTIONS,type AIPreview} from "../../shared/ai-model";

export default function AIProjectFolderQuestion({projectId,fileId,excerpt}:
  {projectId:string;fileId:string;excerpt:AIProjectFolderExcerpt}){
  const bridge=window.desktop?.ai?.folderQuestion;
  const [range,setRange]=useState<{start:number;end:number}|null>(null);
  const [question,setQuestion]=useState(""),[allowed,setAllowed]=useState(false);
  const [preview,setPreview]=useState<AIPreview|null>(null);
  const [answer,setAnswer]=useState<AIFolderQuestionAnswer|null>(null);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const request=useRef(0);
  useEffect(()=>()=>{request.current++;void bridge?.cancel(projectId).catch(()=>undefined);},[bridge,projectId,fileId]);
  useEffect(()=>{
    if(!preview)return;
    const expiry=setTimeout(()=>{
      request.current++;setPreview(null);setAllowed(false);setBusy(false);
      void bridge?.cancel(projectId).catch(()=>undefined);
    },Math.max(0,Date.parse(preview.expiresAt)-Date.now()));
    return()=>clearTimeout(expiry);
  },[bridge,preview,projectId]);
  const selected=range?excerpt.text.slice(range.start,range.end):"";

  async function prepare(){
    if(!bridge||!range||!allowed||!selected.trim()||selected.length>AI_FOLDER_MAX_SELECTED_CHARS||!question.trim())return;
    const id=++request.current;setBusy(true);setError("");setAnswer(null);
    try{
      const result=await bridge.prepare({projectId,fileId,...range,question,allowSendOnce:true});
      if(request.current===id)setPreview(result);
    }catch(e){if(request.current===id)setError(e instanceof Error?e.message:"无法生成外发预览。");}
    finally{if(request.current===id){setAllowed(false);setBusy(false);}}
  }
  async function confirm(){
    if(!bridge||!preview||busy)return;
    const id=++request.current;setBusy(true);setError("");
    // Keep the exact request visible until the native confirmation and
    // provider response settle, or the user chooses to cancel.
    try{
      const result=await bridge.confirm(projectId,preview.approvalId);
      if(request.current===id)setAnswer(result);
    }catch(e){if(request.current===id)setError(e instanceof Error?e.message:"本次问答未完成。");}
    finally{if(request.current===id){setPreview(null);setAllowed(false);setBusy(false);}}
  }
  function cancel(){
    request.current++;setPreview(null);setAllowed(false);setBusy(false);
    void bridge?.cancel(projectId).catch(()=>undefined);
  }

  return <div aria-label="选择本机文本片段">
    <strong>{excerpt.name}</strong>
    {excerpt.truncated&&<small>只显示前 12,000 个字符。</small>}
    <label className="privacy-note">在下面的只读文本框里选中一段文字：
      <textarea rows={7} readOnly value={excerpt.text} aria-label="本机文本预览"
        onSelect={e=>{
          if(busy||preview)return;
          const start=e.currentTarget.selectionStart,end=e.currentTarget.selectionEnd;
          if(start!==range?.start||end!==range?.end){setRange(end>start?{start,end}:null);setAllowed(false);setAnswer(null);}
        }}/>
    </label>
    {bridge&&<div className="ai-config-form">
      {preview?<div className="ai-preview">
        <strong>准备外发 · 先核对完整内容</strong>
        <p>服务商：{preview.provider} · {preview.endpointLabel}；模型：{preview.model}；输出上限：{preview.maxOutputTokens} token。</p>
        <small>系统消息</small><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{AI_SYSTEM_INSTRUCTIONS}</pre>
        <small>用户消息</small><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{preview.prompt}</pre>
        <div className="button-row">
          <button type="button" className="primary-button" disabled={busy} onClick={()=>void confirm()}>确认发送这一次</button>
          <button type="button" className="secondary-button" onClick={cancel}>{busy?"尝试中止（可能已计费）":"取消外发"}</button>
        </div>
      </div>:<>
        <label>向模型提问
          <textarea rows={2} value={question} maxLength={AI_FOLDER_MAX_QUESTION_CHARS} disabled={busy}
            onChange={e=>{setQuestion(e.target.value);setAllowed(false);setAnswer(null);}}/>
        </label>
        <p className="privacy-note">选中 {selected.length}/{AI_FOLDER_MAX_SELECTED_CHARS} 个字符。文件名和绝对路径不会随请求发送；只发送选中的正文、问题和固定提示。</p>
        <label><input type="checkbox" checked={allowed} disabled={busy||!selected.trim()||selected.length>AI_FOLDER_MAX_SELECTED_CHARS}
          onChange={e=>setAllowed(e.target.checked)}/> 单独允许这一次把所选文本和问题发送给已配置的模型服务</label>
        <button type="button" className="primary-button" disabled={busy||!allowed||!question.trim()}
          onClick={()=>void prepare()}>生成外发预览（不发送）</button>
      </>}
      {answer&&<div className="ai-answer">
        <strong>{answer.status==="answered"?"基于已审核选段的回答":"选段证据不足"}</strong>
        <p>{answer.answer}</p>
        {answer.source&&<small>本机引用：{answer.source.name} · 所选字符 {answer.source.start+1}–{answer.source.end}</small>}
        <small>模型：{answer.providerModel} · 输入 {answer.usage.inputTokens??"未知"} token，输出 {answer.usage.outputTokens??"未知"} token</small>
      </div>}
      {error&&<p role="alert">{error}</p>}
    </div>}
  </div>;
}
