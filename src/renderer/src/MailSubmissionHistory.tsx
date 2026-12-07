import {useEffect,useRef,useState} from "react";
import type {MailReconcileChoice,MailSubmission} from "../../shared/mail-model";

export const mailSubmissionLabel:Record<MailSubmission["status"],string>={
  accepted:"服务器已接受（不代表已送达）",
  rejected:"服务器明确拒绝",
  not_submitted:"未提交正文",
  uncertain:"提交结果不明，先核对再重发",
  pending:"正在提交或等待恢复",
  observed_by_user:"你已核实邮件存在",
  retry_allowed:"你已人工核对，可重新预览",
};

export default function MailSubmissionHistory({updated,disabled}:{
  updated:number;disabled:boolean;
}){
  const [entries,setEntries]=useState<MailSubmission[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const sequence=useRef(0);
  const unmount=useRef(false);
  useEffect(()=>{unmount.current=false;return()=>{unmount.current=true;sequence.current++;};},[]);
  async function refresh(silent=false){
    const id=++sequence.current;
    if(!silent){setBusy(true);setError("");}
    try{
      const next=await window.desktop.mail.submissions();
      if(id===sequence.current){setEntries(next);setError("");}
    }catch(e){
      if(id===sequence.current){setEntries([]);setError(e instanceof Error?e.message:"无法读取本机发送记录。");}
    }finally{if(id===sequence.current)setBusy(false);}
  }
  useEffect(()=>{void refresh(true);},[updated]);
  async function reconcile(entry:MailSubmission,choice:MailReconcileChoice){
    if(busy||disabled)return;
    setBusy(true);setError("");
    try{
      if(await window.desktop.mail.reconcileSubmission(entry.messageId,choice)&&!unmount.current)
        await refresh(true);
    }catch(e){if(!unmount.current)setError(e instanceof Error?e.message:"无法核对这条记录。");}
    finally{if(!unmount.current)setBusy(false);}
  }
  return <details className="mail-drafts">
    <summary>本机发送结果与人工核对（{entries.length}）</summary>
    <p className="privacy-note">仅保留加密的本机提交记录。请按时间和邮件标识在校邮或与收件人核对；没有「已发送」副本不代表未投递。核对不会发送或改动服务器邮件。</p>
    <button className="secondary-button" type="button" disabled={busy||disabled} onClick={()=>void refresh()}>刷新本机记录</button>
    {error&&<p role="alert">{error}</p>}
    {entries.length===0&&!error&&<p>没有本机发送记录。</p>}
    <ul className="mail-list">{entries.map(entry=><li key={entry.messageId}>
      <strong>{mailSubmissionLabel[entry.status]}{entry.code===null?"":`（SMTP ${entry.code}）`}</strong>
      <div>{new Date(entry.attemptedAt).toLocaleString("zh-CN")} · <code>{entry.messageId}</code></div>
      {entry.status==="uncertain"&&<div className="button-row">
        <button type="button" className="secondary-button" disabled={busy||disabled}
          onClick={()=>void reconcile(entry,"observed_by_user")}>我已核实邮件存在</button>
        <button type="button" className="secondary-button" disabled={busy||disabled}
          onClick={()=>void reconcile(entry,"retry_allowed")}>我已核对，允许重新预览</button>
      </div>}
    </li>)}</ul>
  </details>;
}
