import MailAIEditPanel from "./MailAIEditPanel";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { replyAddress, MAIL_ATTACHMENT_MAX_COUNT, MAIL_RECIPIENT_MAX_COUNT, type MailAttachment, type MailIncomingAttachment, type MailRecord, type MailSendPreview, type MailSyncState, type MailInboxAIStatus, type MailSavedDraft } from "../../shared/mail-model";
import {suggestedTaskTitle,type MailCandidate,type MailCandidateAction,type ReviewedMailTask} from "../../shared/mail-candidates";
import type {MailCalendarRequest} from "../../shared/mail-calendar-candidate";
import MailCalendarCandidateForm from "./MailCalendarCandidateForm";
import MailFolderPanel from "./MailFolderPanel";
import MailAIReviewPanel from "./MailAIReviewPanel";
import MailTriageNotePanel from "./MailTriageNotePanel";
import {mailTriageSource} from "../../shared/mail-triage-note";
import MailAIReplyPanel from "./MailAIReplyPanel";
import MailSubmissionHistory,{mailSubmissionLabel} from "./MailSubmissionHistory";
import type {GlobalSearchHit} from "../../shared/global-search-model";
import { inboxMailIdentity, organizeInboxThreads } from "../../shared/mail-threads";
import {focusSearchTarget} from "./GlobalSearch";

function candidateKey(item:MailRecord):string{
  return `${item.account}:${item.uidValidity}:${item.uid}:${item.receivedAt}`;
}

function inboxAnchor(item:MailRecord):string{
  return "inbox-" + encodeURIComponent(candidateKey(item));
}

const initial: MailSyncState = {
  connected:false,email:null,running:false,lastAttempt:null,
  lastSuccess:null,lastError:null,messageCount:0,
};
function message(error:unknown):string {
  return error instanceof Error ? error.message : "操作失败，请检查邮箱服务器或授权设置";
}
function attachmentSize(bytes: number): string {
  return `${bytes.toLocaleString("zh-CN")} 字节`;
}
function date(value:string|null):string {
  return value ? new Date(value).toLocaleString("zh-CN") : "尚无记录";
}

/** Personal mail headers stay in local SQLite; sending always needs confirmation. */
export default function CampusMail({searchHit}:{
  searchHit?:Extract<GlobalSearchHit,{kind:"mail"}>;
}={}) {
  const [status,setStatus] = useState<MailSyncState>(initial);
  const [messages,setMessages] = useState<MailRecord[]>([]);
  const threads = useMemo(() => organizeInboxThreads(status.email, messages), [status.email, messages]);
  const [candidates,setCandidates] = useState<MailCandidate[]>([]);
  const [showIgnored,setShowIgnored] = useState(false);
  const [calendarEditor,setCalendarEditor]=useState<string|null>(null);
  const [candidateEditor,setCandidateEditor]=useState<{key:string;title:string;dueDate:string}|null>(null);
  const [email,setEmail] = useState("");
  const [username,setUsername] = useState("");
  const [password,setPassword] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [recipientText,setRecipientText] = useState("");
  const [ccText,setCcText]=useState("");
  const [bccText,setBccText]=useState("");
  const [subject,setSubject] = useState("");
  const [body,setBody] = useState("");
  const bodyField=useRef<HTMLTextAreaElement|null>(null);
  const [attachments,setAttachments] = useState<MailAttachment[]>([]);
  const composeAccount = useRef<string|null>(null);
  const [submissionVersion,setSubmissionVersion]=useState(0);
  const [preview,setPreview] = useState<MailSendPreview|null>(null);
  const [savedDrafts,setSavedDrafts] = useState<MailSavedDraft[]>([]);
  const [editingDraftId,setEditingDraftId] = useState<string|null>(null);
  const [replyMessageId,setReplyMessageId] = useState<string|undefined>(undefined);
  const [replyAIKey,setReplyAIKey]=useState<string|null>(null);
  const [triageKey,setTriageKey]=useState<string|null>(null);
  const [inboxAI,setInboxAI]=useState<MailInboxAIStatus|null>(null);
  const aiReadRevision=useRef(0);
  const aiAllowed=!!status.email&&inboxAI?.account===status.email&&inboxAI.enabled;
  const [incomingPreview,setIncomingPreview]=useState<{
    key:string; items:MailIncomingAttachment[];
  }|null>(null);
  const [openedBody,setOpenedBody] = useState<{key:string;text:string}|null>(null);

  useEffect(() => {
    let active=true;
    const update=() => {
      const revision=++aiReadRevision.current;
      void window.desktop.mail.inboxAIStatus().then(policy=>{
        if(active&&aiReadRevision.current===revision)setInboxAI(policy);
      }).catch(()=>{
        if(active&&aiReadRevision.current===revision)setInboxAI(null);
      });
      void Promise.all([window.desktop.mail.status(),window.desktop.mail.list(),window.desktop.mail.candidates(),window.desktop.mail.savedDrafts()])
        .then(([next,list,suggestions,drafts]) => {
          if (!active) return;
          setStatus(next);
          setMessages(list);
          setCandidates(suggestions);
          setSavedDrafts(drafts);
        }).catch(reason => { if (active) setError(message(reason)); });
    };
    const unsubscribe=window.desktop.mail.onSyncUpdated(update);
    update();
    return () => {
      active=false;unsubscribe();
      void window.desktop.mail.cancelCompose(false).catch(()=>{});
    };
  },[]);

  useEffect(() => {
    if (composeAccount.current && composeAccount.current !== status.email) {
      setTriageKey(null);
      setIncomingPreview(null);setReplyAIKey(null);setAttachments([]);setPreview(null);setEditingDraftId(null);
      setRecipientText("");setCcText("");setBccText("");setSubject("");setBody("");setReplyMessageId(undefined);
      void window.desktop.mail.cancelCompose(false).catch(()=>{});
    }
    composeAccount.current = status.email;
  },[status.email]);

  useEffect(()=>{
    if(!aiAllowed)setReplyAIKey(null);
  },[aiAllowed]);

  async function changeInboxAI():Promise<void>{
    if(busy||!inboxAI||inboxAI.account!==status.email)return;
    setBusy(true);setError("");setNotice("");
    aiReadRevision.current++;
    try{
      const policy=await window.desktop.mail.setInboxAI({account:inboxAI.account,enabled:!inboxAI.enabled});
      aiReadRevision.current++;
      setInboxAI(policy);
      setNotice(policy.enabled?"收件箱可参与 AI；每次仍需你的授权。":"已关闭收件箱 AI。同步、阅读和手动回复不受影响。");
    }catch(reason){
      setInboxAI(null);
      setError(message(reason));
      const revision=++aiReadRevision.current;
      await window.desktop.mail.inboxAIStatus().then(policy=>{
        if(aiReadRevision.current===revision)setInboxAI(policy);
      }).catch(()=>{});
    }finally{setBusy(false);}
  }

  async function chooseAttachment():Promise<void>{
    if (busy || preview) return;
    setBusy(true);setError("");
    try {setAttachments(await window.desktop.mail.pickAttachment());}
    catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function removeAttachment(id:string):Promise<void>{
    if (busy || preview) return;
    setBusy(true);setError("");
    try {setAttachments(await window.desktop.mail.removeAttachment(id));}
    catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function closePreview():Promise<void>{
    if (busy) return;
    setBusy(true);
    try {await window.desktop.mail.cancelCompose(true);setPreview(null);}
    catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function connect(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if (busy) return;
    setBusy(true);setError("");setNotice("");
    try {
      const connected=await window.desktop.mail.connect({email,username,password});
      setStatus(connected);
      const [headers,suggestions]=await Promise.all([
        window.desktop.mail.list(),window.desktop.mail.candidates(),
      ]);
      setMessages(headers);setCandidates(suggestions);
      setSavedDrafts(await window.desktop.mail.savedDrafts());
      setNotice("邮箱已连接。后续自动同步邮件头并整理任务候选；不会未经确认创建任务。");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setPassword(""); // Never retain credentials in the renderer after a request.
      setBusy(false);
    }
  }

  async function synchronize():Promise<void>{
    if (busy) return;
    setBusy(true);setError("");setNotice("");
    try {
      const result=await window.desktop.mail.syncNow();
      setStatus(result);
      const [headers,suggestions]=await Promise.all([
        window.desktop.mail.list(),window.desktop.mail.candidates(),
      ]);
      setMessages(headers);setCandidates(suggestions);
      setNotice(result.lastError || `收件箱同步完成，目前有 ${result.messageCount} 条本地邮件头记录。`);
    } catch(reason) {setError(message(reason));}
    finally {setBusy(false);}
  }

  async function disconnect():Promise<void>{
    if (!window.confirm("断开邮箱并删除本机凭据、邮件头、整理结果和草稿？加密发送记录会保留以防重复发送。不会删除服务器邮件。")) return;
    setBusy(true);setError("");setPreview(null);setOpenedBody(null);setIncomingPreview(null);setReplyAIKey(null);setTriageKey(null);
    try {
      await window.desktop.mail.disconnect();
      setStatus(initial);setInboxAI(null);setAttachments([]);setMessages([]);setCandidates([]);setCandidateEditor(null);setCalendarEditor(null);setSavedDrafts([]);setEditingDraftId(null);
      setReplyMessageId(undefined);setRecipientText("");setCcText("");setBccText("");setSubject("");setBody("");
      setEmail("");setUsername("");setPassword("");
      setNotice("已清理本机邮箱凭据、邮件头、整理结果和加密草稿；为防重保留本机加密发送记录。未改动服务器邮件。");
    } catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function reviewCandidate(candidate:MailCandidate,action:MailCandidateAction,draft?:ReviewedMailTask):Promise<void>{
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try {
      const result=await window.desktop.mail.reviewCandidate({
        uid:candidate.uid,uidValidity:candidate.uidValidity,action,
        ...(draft?{review:{account:candidate.account,receivedAt:candidate.receivedAt,draft}}:{}),
      });
      setCandidates(await window.desktop.mail.candidates());
      if(candidateEditor?.key===candidateKey(candidate))setCandidateEditor(null);
      if(action==="accept") setNotice(result.created
        ? (draft?.dueDate?"已按确认的内容创建个人任务。":"已创建本机任务，未设置截止日期。")
        : "这封邮件此前已经接受，未重复创建任务。");
      else if(action==="ignore") setNotice("已忽略此候选，后续同步不会反复提示。");
      else setNotice("候选已恢复，可重新考虑是否创建任务。");
    }catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function confirmCalendar(input:MailCalendarRequest):Promise<void>{
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try{
      const result=await window.desktop.mail.confirmCalendarCandidate(input);
      setCalendarEditor(null);
      setNotice(result.created?"已加入本机日历。":"此邮件此前已确认加入日历，未重复创建。");
      setCandidates(await window.desktop.mail.candidates());
    }catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  function composerRecipients() {
    const addresses=(input:string)=>input.split(/[;,，；]/).map(value=>value.trim()).filter(Boolean);
    return {to:addresses(recipientText),cc:addresses(ccText),bcc:addresses(bccText)};
  }

  async function prepare(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if (busy || preview) return;
    setBusy(true);setError("");setNotice("");
    try {
      const response=await window.desktop.mail.prepareSend({...composerRecipients(),subject,body,attachmentIds:attachments.map(file=>file.id),...(replyMessageId ? {replyMessageId} : {})});
      setPreview(response);
    } catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function confirm():Promise<void>{
    if (!preview || busy) return;
    setBusy(true);setError("");setNotice("");
    try {
      const result=await window.desktop.mail.confirmSend(preview.confirmationId);
      setPreview(null);
      if (result.kind==="canceled") {setNotice("已取消发送；草稿和所选附件仍在。");return;}
      setSubmissionVersion(n=>n+1);
      const {entry,recorded}=result;
      const code=entry.code!==null?`（SMTP ${entry.code}）`:"";
      const summary=`${mailSubmissionLabel[entry.status]}${code}。邮件标识：${entry.messageId}。${recorded?"":"本机记录未能更新，仍按结果待确认保留。"}`;
      if(entry.status!=="accepted"){setNotice(summary+" 当前草稿与附件选择仍在。");return;}
      setAttachments([]);setRecipientText("");setCcText("");setBccText("");setSubject("");setBody("");setReplyMessageId(undefined);
      if (editingDraftId) {
        try {
          await window.desktop.mail.deleteDraft(editingDraftId);
          setSavedDrafts(await window.desktop.mail.savedDrafts());setEditingDraftId(null);
        } catch { /* SMTP accepted already; a draft cleanup problem must not imply send failure. */ }
      }
      setNotice(summary);
    } catch(reason){
      setPreview(null);
      setError(message(reason));
    } finally{setBusy(false);}
  }


  async function inspectIncomingAttachments(record:MailRecord):Promise<void>{
    const key=candidateKey(record);
    if(incomingPreview?.key===key){setIncomingPreview(null);return;}
    setIncomingPreview(null);setBusy(true);setError("");
    try{
      const items=await window.desktop.mail.previewIncomingAttachments(record);
      if(items!==null)setIncomingPreview({key,items});
    }catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function saveIncomingFile(id:string):Promise<void>{
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try{
      const saved=await window.desktop.mail.saveIncomingAttachment(id);
      if(saved)setNotice("附件已保存为新文件，未自动打开。");
    }catch(reason){setError(message(reason));}
    finally{
      setIncomingPreview(previous=>previous?{...previous,items:previous.items.map(item=>
        item.saveId===id?{...item,saveId:undefined}:item)}:null);
      setBusy(false);
    }
  }

  async function openMessage(record:MailRecord):Promise<void>{
    if (busy) return;
    const key=record.account+":"+record.uidValidity+":"+record.uid;
    if (openedBody?.key===key) {setOpenedBody(null);return;}
    if (!window.confirm("仅本次通过 IMAP 只读获取这封邮件的纯文本正文（最多 2400 字），不保存附件或正文到数据库。继续？")) return;
    setBusy(true);setError("");setOpenedBody(null);
    try {
      const text=await window.desktop.mail.readBody(record);
      setOpenedBody({key,text});
    } catch (reason) {setError(message(reason));}
    finally {setBusy(false);}
  }

  function confirmReplaceComposer():boolean {
    return !(recipientText||ccText||bccText||subject||body||attachments.length||preview)||
      window.confirm("这会替换当前编辑中的内容和附件选择，已保存的本机草稿不会删除。继续？");
  }

  async function startDerived(record:MailRecord,mode:"reply-all"|"forward"):Promise<void>{
    if(busy||record.account!==composeAccount.current||!confirmReplaceComposer())return;
    setBusy(true);setError("");
    try {
      const draft=await window.desktop.mail.deriveDraft(mode,record);
      if(!draft)return;
      if(record.account!==composeAccount.current)throw Error("邮箱已变化，请重新打开来信。");
      await window.desktop.mail.cancelCompose(false);
      if(record.account!==composeAccount.current)throw Error("邮箱已变化，请重新打开来信。");
      setAttachments([]);setEditingDraftId(null);setReplyMessageId(draft.replyMessageId);
      setRecipientText(draft.to.join(", "));setCcText(draft.cc?.join(", ")??"");
      setBccText("");setSubject(draft.subject);setBody(draft.body);setPreview(null);
      setNotice(mode==="forward"
        ?"纯文本摘录已放进草稿。未附带原收件人或附件，请填写收件人并核对正文。"
        :"已预填可见收件人与抄送人。请逐个核对地址，邮件尚未发送。");
      document.getElementById("mail-compose-body")?.scrollIntoView({block:"center"});
    } catch(reason) {setError(message(reason));}
    finally {setBusy(false);}
  }

  async function startReply(record:MailRecord,draftBody=""):Promise<boolean> {
    if (busy || record.account!==composeAccount.current) return false;
    if(!confirmReplaceComposer())
      return false;
    setBusy(true);setError("");
    try {
      const address=replyAddress(record.from);
      await window.desktop.mail.cancelCompose(false);
      if(record.account!==composeAccount.current)throw Error("邮箱已变化，请重新打开来信。");
      setAttachments([]);setEditingDraftId(null);setReplyMessageId(record.messageId ?? undefined);
      setRecipientText(address);setCcText("");setBccText("");setSubject((/^re:/i.test(record.subject)?record.subject:"Re: "+record.subject).slice(0,180));
      setBody(draftBody);setPreview(null);setNotice(draftBody
        ?"已将建议正文放入回复编辑器。请核对收件人与正文，邮件尚未发送。"
        :"已准备回复草稿，请核对收件人并撰写正文；不会自动发送。");
      if(draftBody)document.getElementById("mail-compose-body")?.scrollIntoView({block:"center"});
      return true;
    } catch (reason) {setError(message(reason));return false;}
    finally {setBusy(false);}
  }

  async function saveCurrentDraft():Promise<void>{
    if (busy || preview) return;
    setBusy(true);setError("");setNotice("");
    try {
      const saved=await window.desktop.mail.saveDraft({
        ...(editingDraftId ? {id:editingDraftId}:{}),...composerRecipients(),subject,body,
        ...(replyMessageId ? {replyMessageId}:{}),
      });
      setEditingDraftId(saved.id);
      setSavedDrafts(await window.desktop.mail.savedDrafts());
      setNotice(attachments.length
        ? "文字草稿已加密保存。附件仅保留在当前编辑中，重新载入时需要再选择。"
        : "草稿已在此设备通过系统安全存储加密保存；不会自动发送。");
    } catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function loadDraft(draft:MailSavedDraft):Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      await window.desktop.mail.cancelCompose(false);setAttachments([]);
      setEditingDraftId(draft.id);setRecipientText(draft.to.join(", "));
      setCcText(draft.cc?.join(", ")??"");setBccText(draft.bcc?.join(", ")??"");
      setSubject(draft.subject);setBody(draft.body);setReplyMessageId(draft.replyMessageId);
      setPreview(null);setNotice("已载入本机文字草稿；如需附件，请重新选择。");
    } catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  async function removeDraft(draft:MailSavedDraft):Promise<void>{
    if (busy || !window.confirm("永久删除这份设备上的加密草稿？此操作不会删除任何已发送邮件。")) return;
    setBusy(true);setError("");
    try {
      await window.desktop.mail.deleteDraft(draft.id);
      setSavedDrafts(await window.desktop.mail.savedDrafts());
      if (editingDraftId===draft.id) setEditingDraftId(null);
      setNotice("已删除草稿。");
    } catch(reason){setError(message(reason));}
    finally{setBusy(false);}
  }

  return (
    <section className="mail-page">
      <div className="page-heading">
        <div><div className="eyebrow">CAMPUS IMAP / SMTP</div><h1>交大邮箱</h1>
          <p>只读同步收件箱元数据 · 写草稿 · 核对后单次确认发送</p></div>
        <span className="count-chip" role="status">{status.running ? "同步中…" : status.connected ? `已连接 · ${status.email}` : "尚未连接"}</span>
      </div>
      <div className="connector-warning" role="note">
        <strong>隐私与发送控制</strong>
        收件箱每 10 分钟自动同步最近邮件的发件人、主题与日期，保存在此设备。
        默认不下载正文或附件；你可单独同意读取指定邮件纯文本正文（仅限本次界面展示）。
        邮件主题会自动整理可能的任务候选（不等于确认存在截止日期）。
        只有点击「创建个人任务」才写入日历；密码使用系统安全加密保存；
        发送邮件必须先预览完整内容，再由你手动点击「确认发送」。
        请勿在聊天或 GitHub 中提交邮箱密码。
      </div>
      {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={()=>setError("")}>关闭</button></div>}
      {notice && <div className="connector-notice" role="status">{notice}</div>}
      <div className="mail-layout">
        <section className="panel mail-connection">
          <div className="eyebrow">SECURE CONNECTION</div><h2>邮箱连接</h2>
          {status.connected ? (
            <>
              <p className="connector-host">{status.email}</p>
              <p className="help-text">IMAP: mail.sjtu.edu.cn:993 (TLS)</p>
              <p className="help-text">SMTP: mail.sjtu.edu.cn:465 (TLS)</p>
              <div className="runtime-line"><span>上次成功同步</span><strong>{date(status.lastSuccess)}</strong></div>
              <div className="runtime-line"><span>本地邮件头记录</span><strong>{status.messageCount}</strong></div>
              {status.lastError && <p className="error-message">{status.lastError}</p>}
              <div className="button-row">
                <button className="secondary-button" disabled={busy || status.running} onClick={()=>void synchronize()}>
                  {busy || status.running ? "同步中…" : "立即同步收件箱"}
                </button>
                <button className="secondary-button" disabled={busy} onClick={()=>void disconnect()}>断开并清理本地缓存</button>
              </div>
            </>
          ) : (
            <form className="mail-form" onSubmit={(event)=>void connect(event)}>
              <label>交大邮箱地址<input type="email" value={email} required maxLength={254}
                placeholder="jaccount@sjtu.edu.cn" onChange={event=>setEmail(event.target.value)} /></label>
              <label>jAccount 登录用户名<input type="text" value={username} required maxLength={128}
                placeholder="jAccount 用户名" autoComplete="username"
                onChange={event=>setUsername(event.target.value)} /></label>
              <label>邮箱密码或官方客户端授权码<input type="password" value={password} required maxLength={1024}
                autoComplete="off" onChange={event=>setPassword(event.target.value)} /></label>
              <button className="primary-button full-width" type="submit" disabled={busy}>
                {busy ? "正在验证 IMAP…" : "验证并连接邮箱"}
              </button>
              <p className="privacy-note">不支持交大医学院独立云邮箱端点；首版仅使用交大网络信息中心公布的校级邮箱服务器。系统加密不可用时拒绝保存密码。</p>
            </form>
          )}
        </section>
        <section className="panel mail-inbox">
          <div className="eyebrow">LOCAL INBOX HEADERS</div>
          <div className="panel-heading"><h2>最近收件</h2><span className="muted-tag">{messages.length} 条</span></div>
          {status.connected && <div className="privacy-note">
            <p>AI 范围：收件箱 {inboxAI?.account!==status.email || !inboxAI ? "设置不可用，暂停使用" : aiAllowed ? "仅在逐次授权后参与" : "已排除"}。
              其他文件夹默认排除；仅可在下方单独选择邮件头并逐次确认。收件箱设置仅保存在本机。</p>
            <button type="button" className="secondary-button"
              disabled={busy||!inboxAI||inboxAI.account!==status.email} onClick={()=>void changeInboxAI()}>
              {aiAllowed?"关闭收件箱 AI 分析":"允许收件箱 AI 分析"}
            </button>
          </div>}
          {messages.length ? (
            <ul className="mail-list">{messages.map(item=>{
              const triageSource=mailTriageSource(item), triageId=JSON.stringify(triageSource);
              const related=threads.get(inboxMailIdentity(item));
              const matched=searchHit?.account===status.email&&searchHit?.account===item.account&&
                searchHit.uidValidity===item.uidValidity&&searchHit.uid===item.uid;
              return <li key={`${item.account}:${item.uidValidity}:${item.uid}`} id={inboxAnchor(item)}
                data-global-search-target={matched||undefined} tabIndex={-1}
                ref={matched?focusSearchTarget:undefined}>
              <strong>{item.subject}</strong>
              <div className="mail-meta"><span>发件人：{item.from}</span>
                <span>{date(item.date)}</span></div>
              {related && <details key={candidateKey(item)}>
                <summary>此会话 · 已缓存 {related.length} 封</summary>
                <ul>{related.map(member => <li key={inboxMailIdentity(member)}>
                  {inboxMailIdentity(member)===inboxMailIdentity(item) ? <span>当前邮件：{member.subject}</span> :
                    <button type="button" className="secondary-button" onClick={() => {
                      const target = document.getElementById(inboxAnchor(member));
                      target?.scrollIntoView({block:"nearest"});
                      target?.focus({preventScroll:true});
                    }}>{member.subject} · {member.from}</button>}
                </li>)}</ul>
              </details>}
              <div className="button-row">
                <button type="button" className="secondary-button" disabled={busy||item.account!==status.email}
                  onClick={()=>setTriageKey(key=>key===triageId?null:triageId)}>本机整理</button>
                <button className="secondary-button" disabled={busy} onClick={()=>void openMessage(item)}>
                  {openedBody?.key===`${item.account}:${item.uidValidity}:${item.uid}`?"收起正文":"授权读取本封正文"}
                </button>
                <button type="button" className="secondary-button" disabled={busy||item.account!==status.email}
                  onClick={()=>void inspectIncomingAttachments(item)}>
                  {incomingPreview?.key===candidateKey(item)?"收起附件清单":"查看附件清单"}
                </button>
                <button className="secondary-button" disabled={busy} onClick={()=>void startReply(item)}>回复此邮件</button>
                <button className="secondary-button" disabled={busy||item.account!==status.email}
                  onClick={()=>void startDerived(item,"reply-all")}>回复全部</button>
                <button className="secondary-button" disabled={busy||item.account!==status.email}
                  onClick={()=>void startDerived(item,"forward")}>转发纯文本摘录</button>
                {aiAllowed && <button className="secondary-button" disabled={busy||item.account!==status.email}
                  onClick={()=>setReplyAIKey(key=>key===candidateKey(item)?null:candidateKey(item))}>
                  {replyAIKey===candidateKey(item)?"收起 AI 回复":"起草 AI 回复"}
                </button>}
              </div>
              {item.account===status.email&&triageKey===triageId&&
                <MailTriageNotePanel key={triageId} source={triageSource} onClose={()=>setTriageKey(null)}/>}
              {item.account===status.email&&incomingPreview?.key===candidateKey(item)&&
                <section aria-label="只读附件清单" className="privacy-note">
                  {incomingPreview.items.length ? <>
                    <p>大小为服务器报告的编码字节数。支持的附件可在两分钟内单独确认保存。</p>
                    <ul>{incomingPreview.items.map((file,i)=><li key={i}>
                      {file.name||"未命名附件"} · {file.mediaType} · {attachmentSize(file.encodedBytes)}
                      {file.saveId&&<button type="button" className="secondary-button" disabled={busy}
                        onClick={()=>void saveIncomingFile(file.saveId!)}>另存为新文件</button>}
                    </li>)}</ul>
                  </> : <p>未识别到可列出的独立附件。</p>}
                </section>}
              {aiAllowed&&replyAIKey===candidateKey(item)&&item.account===status.email&&
                <MailAIReplyPanel key={replyAIKey} record={item} onApply={startReply} onClose={()=>setReplyAIKey(null)}/>}
              {openedBody?.key===`${item.account}:${item.uidValidity}:${item.uid}` &&
                <div className="mail-preview-body" aria-label="本次授权阅读的纯文本正文">{openedBody.text}</div>}
              {/作业|截止|报名|deadline|assignment|meeting|提交/i.test(item.subject) &&
                <small className="mail-candidate">可能包含待办事项 · 尚未自动创建任务</small>}
            </li>;})}</ul>
          ) : <p className="empty-state">{status.connected ? "暂无最近的收件箱邮件头。" : "连接后在这里查看你邮箱中最近的邮件元数据。"}</p>}
          <p className="privacy-note">仅 INBOX，最多保留 200 条邮件头；会话仅关联当前列表中邮件头明确引用的邮件；不按主题猜测。正文只在逐封确认后临时获取，切换页面或断开连接会清空显示；不自动下载附件，也不会标记邮件已读。其他文件夹只能在下方临时浏览。</p>
        </section>
      </div>
      {status.connected && status.email && <MailFolderPanel key={status.email} />}
      {status.connected && <section className="panel mail-candidates">
        <div className="panel-heading"><div>
          <div className="eyebrow">REVIEWABLE TASK SUGGESTIONS</div>
          <h2>邮件自动整理 · 待办候选</h2>
        </div><span className="muted-tag">{candidates.filter(item=>item.decision==="pending").length} 条待处理</span></div>
        <p className="privacy-note">系统自动扫描已同步的邮件主题生成候选；不会读取正文、推断截止日期或自动创建任务。候选识别可能有误；可先核对并修改任务名称和截止日期，再确认创建。</p>
        <label className="mail-candidate-toggle">
          <input type="checkbox" checked={showIgnored} onChange={event=>setShowIgnored(event.target.checked)} />
          显示已忽略的候选
        </label>
        {candidates.filter(item=>showIgnored || item.decision!=="ignored").length ? (
          <ul className="mail-list mail-review-list">{candidates.filter(item=>
            showIgnored || item.decision!=="ignored").map(item=>(
            <li key={candidateKey(item)}>
              <div className="mail-candidate-title">
                <strong>{item.subject}</strong>
                <span className="muted-tag">{item.kind==="coursework"?"课程作业":item.kind==="deadline"?"可能的截止事项":"会议或报名"}</span>
              </div>
              <div className="mail-meta"><span>发件人：{item.from}</span>
                <span>邮件时间：{date(item.date)}（不是截止时间）</span></div>
              <div className="button-row mail-review-actions">
                {item.decision==="pending" && <>
                  {item.kind==="event"&&calendarEditor!==candidateKey(item)&&<button type="button" className="primary-button" disabled={busy}
                    onClick={()=>{setCandidateEditor(null);setCalendarEditor(candidateKey(item));setError("");}}>
                    审核为日程
                  </button>}
                  {candidateEditor?.key!==candidateKey(item)&&<button className="primary-button" disabled={busy}
                    onClick={()=>{setCalendarEditor(null);setCandidateEditor({key:candidateKey(item),
                      title:suggestedTaskTitle(item.subject),dueDate:""});}}>审核为任务</button>}
                  <button className="secondary-button" disabled={busy}
                    onClick={()=>void reviewCandidate(item,"ignore")}>忽略此候选</button>
                </>}
                {item.decision==="ignored" && <button className="secondary-button" disabled={busy}
                  onClick={()=>void reviewCandidate(item,"reopen")}>撤销忽略</button>}
                {item.decision==="accepted" && <span className="mail-reviewed">
                  {item.calendarAccepted?"已确认加入本机日历 · 不会重复创建":"已创建个人任务 · 后续同步不会重复创建"}
                </span>}
              </div>
              {item.decision==="pending"&&calendarEditor===candidateKey(item)&&
                <MailCalendarCandidateForm item={item} busy={busy}
                  onConfirm={input=>void confirmCalendar(input)} onCancel={()=>{setCalendarEditor(null);setError("");}}/>}
              {item.decision==="pending"&&candidateEditor?.key===candidateKey(item)&&
                <form aria-label="审核邮件任务" onSubmit={event=>{
                  event.preventDefault();
                  if(candidateEditor.title.trim())void reviewCandidate(item,"accept",{
                    title:candidateEditor.title,dueDate:candidateEditor.dueDate||null,
                  });
                }}>
                  <label>任务名称<input value={candidateEditor.title} required maxLength={120} disabled={busy}
                    onChange={event=>setCandidateEditor({...candidateEditor,title:event.target.value})}/></label>
                  <label>截止日期（选填）<input type="date" value={candidateEditor.dueDate} disabled={busy}
                    onChange={event=>setCandidateEditor({...candidateEditor,dueDate:event.target.value})}/></label>
                  <div className="button-row">
                    <button type="submit" className="primary-button" disabled={busy||!candidateEditor.title.trim()}>确认创建任务</button>
                    <button type="button" className="secondary-button" disabled={busy} onClick={()=>setCandidateEditor(null)}>取消编辑</button>
                  </div>
                </form>}
            </li>
          ))}</ul>
        ) : <p className="empty-state">暂无待处理的邮件任务候选。</p>}
      </section>}
      {aiAllowed && <MailAIReviewPanel key={status.email} messages={messages} onUseReply={startReply} onLocate={record=>{
        const target=document.getElementById(inboxAnchor(record));
        target?.scrollIntoView({block:"center"});
        target?.focus({preventScroll:true});
      }}/>}
      {status.connected && <section className="panel mail-compose">
        <div className="eyebrow">CONFIRMED SEND ONLY</div><h2>撰写、保存草稿与回复纯文本邮件</h2>
        <p className="privacy-note">最多保存 20 份仅在本机 OS 安全加密的草稿；支持重启恢复，断开邮箱后会清除。草稿不会自动上传或发送。</p>
        {savedDrafts.length>0 && <div className="mail-drafts" aria-label="本机已保存草稿">
          <h3>本机草稿（{savedDrafts.length}）</h3>
          <ul className="mail-list">{savedDrafts.map(item=><li key={item.id}>
            <strong>{item.subject||"（无主题）"}</strong>
            <div className="mail-meta"><span>{item.to.join("、")||"未填写收件人"}</span>{item.cc?.length? <span>抄送 {item.cc.length} 人</span>:null}
              {item.bcc?.length?<span>密送 {item.bcc.length} 人</span>:null}<span>{date(item.updatedAt)}</span></div>
            <div className="button-row"><button className="secondary-button" disabled={busy} onClick={()=>void loadDraft(item)}>载入编辑</button>
            <button className="secondary-button" disabled={busy} onClick={()=>void removeDraft(item)}>删除草稿</button></div>
          </li>)}</ul>
        </div>}
        <MailSubmissionHistory key={status.email??"disconnected"} updated={submissionVersion} disabled={busy}/>
        {preview ? (
          <div className="mail-preview" role="region" aria-label="邮件发送确认预览">
            <strong className="review-stage-label">待确认 · 邮件尚未发送</strong>
            <p><strong>发件人：</strong>{preview.from}</p>
            <p><strong>收件人：</strong>{preview.to.join("、")}</p>
            <p><strong>抄送：</strong>{preview.cc?.join("、")||"无"}</p>
            <p><strong>密送：</strong>{preview.bcc?.join("、")||"无"}</p>
            <p><strong>主题：</strong>{preview.subject}</p>
            {preview.replyMessageId&&<p><strong>回复邮件：</strong>{preview.replyMessageId}</p>}
            <div className="mail-preview-body">{preview.body}</div>
            <strong>附件（{preview.attachments.length}）</strong>
            {preview.attachments.length ? <ul className="mail-list">{preview.attachments.map(file=>
              <li key={file.id}><bdi>{file.name}</bdi> · {attachmentSize(file.bytes)}</li>)}</ul> : <p>无附件</p>}
            <p className="privacy-note">此次确认有效至 {date(preview.expiresAt)}，且只能使用一次。请仔细核对所有收件人和内容。</p>
            <div className="button-row">
              <button className="primary-button" disabled={busy} onClick={()=>void confirm()}>
                {busy ? "正在发送…" : "确认发送这封邮件"}
              </button>
              <button className="secondary-button" disabled={busy} onClick={()=>void closePreview()}>取消，返回编辑</button>
            </div>
          </div>
        ) : (
          <form className="mail-form" onSubmit={(event)=>void prepare(event)}>
            <label>收件人<input type="text" value={recipientText}
              required disabled={busy} placeholder="person@sjtu.edu.cn" onChange={event=>setRecipientText(event.target.value)} /></label>
            <label>抄送（选填）<input type="text" value={ccText} maxLength={1300} disabled={busy}
              onChange={event=>setCcText(event.target.value)} /></label>
            <label>密送（选填）<input type="text" value={bccText} maxLength={1300} disabled={busy}
              onChange={event=>setBccText(event.target.value)} /></label>
            <p className="privacy-note">三栏合计最多 {MAIL_RECIPIENT_MAX_COUNT} 人，多个地址用逗号分隔。密送地址不写入邮件头。</p>
            <label>主题<input type="text" value={subject} required disabled={busy} maxLength={180}
              onChange={event=>setSubject(event.target.value)} /></label>
            <label>正文<textarea id="mail-compose-body" ref={bodyField} rows={8} value={body} required disabled={busy} maxLength={10000}
              onChange={event=>setBody(event.target.value)} /></label>
            {aiAllowed&&<MailAIEditPanel key={JSON.stringify([status.email,editingDraftId,replyMessageId])}
              body={body} input={bodyField} disabled={busy} onReplace={setBody}/>}
            <div className="mail-drafts" aria-label="本次发送的本机附件">
              <strong>本机附件（{attachments.length}/{MAIL_ATTACHMENT_MAX_COUNT}）</strong>
              {attachments.length>0 && <ul className="mail-list">{attachments.map(file=>
                <li key={file.id}>
                  <bdi>{file.name}</bdi> · {attachmentSize(file.bytes)}
                  <button type="button" className="secondary-button" disabled={busy}
                    aria-label={`移除 ${file.name}`} onClick={()=>void removeAttachment(file.id)}>移除</button>
                </li>)}</ul>}
              <button type="button" className="secondary-button" disabled={busy||attachments.length>=MAIL_ATTACHMENT_MAX_COUNT}
                onClick={()=>void chooseAttachment()}>选择本机附件</button>
              <p className="privacy-note">支持常用文档和图片，每个 5 MiB、合计 10 MiB。仅发送本次手动选择的文件；附件不会随草稿保存。</p>
            </div>
            <div className="button-row">
              <button className="primary-button" disabled={busy} type="submit">预览并请求发送确认</button>
              <button className="secondary-button" disabled={busy} type="button" onClick={()=>void saveCurrentDraft()}>{editingDraftId?"更新本机草稿":"保存本机草稿"}</button>
            </div>
            {replyMessageId&&<p className="privacy-note">正在回复邮件 {replyMessageId}。收件人是待确认的建议，请核对所有地址。</p>}
            <p className="privacy-note">正文为纯文本。不支持 HTML 或自动群发。SMTP 不会自动重试。结果不明时先在本机记录里找到邮件标识，再通过校邮或收件人核对，不要盲目重发。</p>
          </form>
        )}
      </section>}
    </section>
  );
}
