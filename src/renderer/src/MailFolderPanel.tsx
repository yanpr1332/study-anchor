import { useEffect, useRef, useState } from "react";
import type { MailFolderChoice, MailFolderHeader } from "../../shared/mail-model";
import {AI_SYSTEM_INSTRUCTIONS,type AIPreview} from "../../shared/ai-model";
import {MAIL_FOLDER_AI_MAX,MAIL_FOLDER_AI_SCOPE_TTL,type MailFolderAIResult} from "../../shared/mail-folder-ai";
import {categoryLabel,importanceLabel} from "./MailTriageNotePanel";

export default function MailFolderPanel() {
  const [folders, setFolders] = useState<MailFolderChoice[] | null>(null);
  const [selected, setSelected] = useState("");
  const [headers, setHeaders] = useState<MailFolderHeader[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [chosen,setChosen]=useState<string[]>([]);
  const [approval,setApproval]=useState<AIPreview|null>(null);
  const [result,setResult]=useState<MailFolderAIResult|null>(null);
  const [aiExpired,setAIExpired]=useState(false);
  const version = useRef(0);
  useEffect(() => () => {
    version.current++;
    void window.desktop.mail.folderAICancel(true).catch(()=>undefined);
  }, []);
  useEffect(()=>{
    if(!headers)return;
    const timer=setTimeout(()=>{
      setAIExpired(true);setChosen([]);setApproval(null);setResult(null);
      version.current++;setBusy(false);
      void window.desktop.mail.folderAICancel(true).catch(()=>undefined);
    },MAIL_FOLDER_AI_SCOPE_TTL);
    return ()=>clearTimeout(timer);
  },[headers]);
  function clearAI(){
    setChosen([]);setApproval(null);setResult(null);setAIExpired(false);
  }
  async function load() {
    const revision = ++version.current;
    setBusy(true);
    setError("");
    setFolders(null);
    setSelected("");
    setHeaders(null);
    clearAI();
    try {
      const result = await window.desktop.mail.folders();
      if (version.current === revision) setFolders(result);
    } catch {
      if (version.current === revision) setError("无法加载文件夹。请检查邮箱连接后重试。");
    } finally { if (version.current === revision) setBusy(false); }
  }
  async function preview(id: string) {
    setSelected(id);
    setHeaders(null);
    clearAI();
    setError("");
    const revision = ++version.current;
    if(!id){
      await window.desktop.mail.folderAICancel(true).catch(()=>undefined);
      return;
    }
    setBusy(true);
    try {
      const result = await window.desktop.mail.previewFolder(id);
      if (version.current === revision) setHeaders(result);
    } catch {
      if (version.current === revision) setError("无法读取该文件夹，请重新加载文件夹列表后重试。");
    } finally { if (version.current === revision) setBusy(false); }
  }

  async function analyze(confirm:boolean){
    const revision=++version.current;
    setBusy(true);setError("");setResult(null);
    try{
      if(confirm){
        if(!approval)return;
        const classified=await window.desktop.mail.folderAIConfirm(approval.approvalId);
        if(version.current===revision)setResult(classified);
      }else{
        const prepared=await window.desktop.mail.folderAIPrepare(chosen);
        if(version.current===revision)setApproval(prepared);
      }
    }catch(e){
      if(version.current===revision)setError(e instanceof Error?e.message:"未完成此次邮件头分析。");
    }finally{
      if(version.current===revision){
        setBusy(false);
        if(confirm)setApproval(null);
      }
    }
  }
  async function cancelAI(){
    const revision=++version.current;
    setApproval(null);setResult(null);setBusy(true);setError("");
    try{await window.desktop.mail.folderAICancel();}
    catch{if(version.current===revision)setError("无法确认取消，请重新选择文件夹。");}
    finally{if(version.current===revision)setBusy(false);}
  }
  return <section className="panel mail-inbox" aria-label="其他邮件文件夹">
    <div className="panel-heading"><h2>其他邮件文件夹</h2>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void load()}>
        {folders === null ? "加载文件夹" : "重新加载"}
      </button>
    </div>
    <p className="privacy-note">仅在你选择文件夹后读取最近 50 封邮件头，不标记已读、不写入本地数据库。默认不参与 AI。你可单独选择最多 3 封，用当前快照进行一次摘要和分类；不读取正文、附件，不创建待办，也不发送邮件。</p>
    {folders?.length ? <label>选择文件夹 <select value={selected} disabled={busy}
      onChange={event => void preview(event.target.value)}>
      <option value="">请选择</option>
      {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.label}</option>)}
    </select></label> : folders !== null && <p className="empty-state">没有可浏览的其他文件夹。</p>}
    {busy && <p role="status">正在处理…</p>}
    {error && <p role="alert">{error}</p>}
    {headers?.length ? <ul className="mail-list">
      {headers.map((header, index) => <li key={header.analysisId??index}>
        <label>{header.analysisId&&!aiExpired&&<input type="checkbox" aria-label={"选入本次分析："+header.subject}
          checked={chosen.includes(header.analysisId)}
          disabled={busy||!!approval||(chosen.length>=MAIL_FOLDER_AI_MAX&&!chosen.includes(header.analysisId))}
          onChange={e=>setChosen(items=>e.target.checked?[...items,header.analysisId!]:items.filter(id=>id!==header.analysisId))}/>}
          <strong>{header.subject}</strong></label>
        <div className="mail-meta"><span>发件人：{header.from}</span>
          {header.date && <span>{new Date(header.date).toLocaleString("zh-CN")}</span>}</div>
        {result?.items.filter(x=>x.id===header.analysisId).map(({id,triage})=><div key={id} className="privacy-note">
          <strong>{importanceLabel[triage.importance]} · {categoryLabel[triage.category]}</strong>
          <p>{triage.summary}</p>
        </div>)}
      </li>)}
    </ul> : headers !== null && <p className="empty-state">这个文件夹暂无可见邮件。</p>}
    {result&&<p role="status">分析完成，模型：{result.model}。结果仅显示在本次文件夹预览。</p>}
    {headers?.some(x=>x.analysisId)&&!aiExpired&&!approval&&<button type="button" className="secondary-button"
      disabled={busy||!chosen.length} onClick={()=>void analyze(false)}>预览所选 {chosen.length} 封邮件头的 AI 外发内容</button>}
    {aiExpired&&<p className="privacy-note">本次 AI 范围已过期。请重新选择文件夹。</p>}
    {approval&&<div role="region" aria-label="邮件文件夹 AI 外发确认" className="ai-preview">
      <h3>核对本次外发内容</h3>
      <p>发送到 {approval.endpointLabel}，模型 {approval.model}，可能扣除 API 用量。</p>
      <div className="ai-question-preview" style={{whiteSpace:"pre-wrap"}}>{AI_SYSTEM_INSTRUCTIONS}</div>
      <div className="ai-question-preview" style={{whiteSpace:"pre-wrap"}}>{approval.prompt}</div>
      <p>确认截止：{new Date(approval.expiresAt).toLocaleTimeString("zh-CN")}。过期后请重新预览，不自动重试。</p>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy} onClick={()=>void analyze(true)}>确认本次发送给模型</button>
        <button type="button" className="secondary-button" onClick={()=>void cancelAI()}>取消</button>
      </div>
    </div>}
  </section>;
}
