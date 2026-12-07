import {useEffect,useState,type FormEvent} from "react";
import {MAIL_TRIAGE_CATEGORY,MAIL_TRIAGE_IMPORTANCE,MAIL_TRIAGE_SUMMARY_MAX,type MailTriage} from "../../shared/mail-ai";
import type {MailTriageNote,MailTriageSource} from "../../shared/mail-triage-note";

export const importanceLabel={high:"优先查看",normal:"常规",unclear:"无法判断"} as const;
export const categoryLabel={course:"课程",administration:"校务",event:"活动／会议",personal:"个人",other:"其他／待核对"} as const;
const blank:MailTriage={summary:"",importance:"unclear",category:"other"};

/** Parent keys this editor to the entire cached header, not just its UID. */
export default function MailTriageNotePanel({source,initial,onClose}:{
  source:MailTriageSource;initial?:MailTriage;onClose:()=>void;
}){
  const [snapshot]=useState(source);
  const [seed]=useState(initial);
  const [draft,setDraft]=useState(seed??blank);
  const [saved,setSaved]=useState<MailTriageNote|null|undefined>(undefined);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    let current=true;
    void window.desktop.mail.readTriage(snapshot).then(note=>{
      if(!current)return;
      setSaved(note);setDraft(note?.triage??seed??blank);
    }).catch(e=>{if(current)setError(e instanceof Error?e.message:"无法读取本机整理。");});
    return()=>{current=false;};
  },[snapshot,seed]);

  async function update(triage:MailTriage|null){
    if(busy||saved===undefined||(!triage&&!saved))return;
    if(!triage&&!window.confirm("删除这封邮件的本机整理结果？不会删除服务器邮件。"))return;
    setBusy(true);setError("");setNotice("");
    try{
      const next=await window.desktop.mail.writeTriage({source:snapshot,revision:saved?.revision??null,triage});
      setSaved(next);setDraft(next?.triage??blank);
      setNotice(next?"已加密保存到本机。":"已删除本机整理结果。");
    }catch(e){setError(e instanceof Error?e.message:"未修改本机整理。");}
    finally{setBusy(false);}
  }

  const unreadable=!!saved&&!saved.triage;
  const editing=saved!==undefined&&!busy&&!unreadable;
  function submit(event:FormEvent){
    event.preventDefault();
    if(editing&&draft.summary.trim())void update(draft);
  }
  return <form aria-label="本机邮件整理" className="privacy-note" onSubmit={submit}>
    <p>只有点保存才会留在本机。仅保存下方摘要、重要性和分类，不保存原邮件正文、附件或回复，不会发给模型或邮箱服务器。</p>
    {saved===undefined&&!error&&<p role="status">正在读取本机整理…</p>}
    {unreadable&&<p role="status">本机旧结果无法解密。你可以保留或删除它；不会自动覆盖。</p>}
    {seed&&saved?.triage&&<button type="button" className="secondary-button" disabled={!editing}
      onClick={()=>setDraft(seed)}>用本轮更正填入下方</button>}
    <label>本机摘要
      <textarea rows={2} value={draft.summary} required maxLength={MAIL_TRIAGE_SUMMARY_MAX}
        disabled={!editing} onChange={e=>setDraft({...draft,summary:e.target.value})}/>
    </label>
    <label>本机重要性
      <select value={draft.importance} disabled={!editing}
        onChange={e=>{const value=MAIL_TRIAGE_IMPORTANCE.find(x=>x===e.target.value);if(value)setDraft({...draft,importance:value});}}>
        {MAIL_TRIAGE_IMPORTANCE.map(value=><option key={value} value={value}>{importanceLabel[value]}</option>)}
      </select>
    </label>
    <label>本机分类
      <select value={draft.category} disabled={!editing}
        onChange={e=>{const value=MAIL_TRIAGE_CATEGORY.find(x=>x===e.target.value);if(value)setDraft({...draft,category:value});}}>
        {MAIL_TRIAGE_CATEGORY.map(value=><option key={value} value={value}>{categoryLabel[value]}</option>)}
      </select>
    </label>
    <div className="button-row">
      <button type="submit" disabled={!editing||!draft.summary.trim()} className="primary-button">保存到本机</button>
      {saved&&<button type="button" disabled={busy} className="secondary-button"
        onClick={()=>void update(null)}>删除本机整理</button>}
      <button type="button" disabled={busy} className="secondary-button" onClick={onClose}>收起</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
  </form>;
}
