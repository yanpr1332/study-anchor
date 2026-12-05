import {useCallback,useEffect,useRef,useState} from "react";
import {DEFAULT_NOTICE_PREFS,NOTICE_PREF_KEY,NOTIFICATION_FILTERS,markNoticeRead,parseNoticePrefs,
  type DesktopReminderStatus,type LocalNotice,type NoticeFeed,type NoticeKind,type NoticePrefs,type NoticeTarget} from "../../shared/notification-center-model";
import "./NotificationCenter.css";

const LABELS:Record<NoticeKind,string>={deadline:"截止提醒",calendar:"日历提醒",mail:"近期邮件",team:"小组动态",sync:"同步异常"};
function loadPrefs():NoticePrefs{
  try{return parseNoticePrefs(window.localStorage.getItem(NOTICE_PREF_KEY));}
  catch{return DEFAULT_NOTICE_PREFS;}
}

const DESKTOP_STATUS:Record<DesktopReminderStatus["phase"],string>={
  unsupported:"当前环境不支持系统提醒。",
  off:"本次运行未开启系统提醒。",
  muted:"系统提醒已开启，但当前免打扰，不发送弹窗。",
  ready:"已开启，等待下一条提醒。系统通知权限尚未确认。",
  sending:"已请求系统显示提醒，正在等结果。",
  shown:"上次提醒由系统报告已显示。",
  failed:"上次系统提醒投递失败。请检查系统通知设置和安装状态。",
  unconfirmed:"系统未确认上次提醒是否显示。请检查系统通知设置。",
  "scan-failed":"暂时无法读取提醒记录，未发送系统提醒。",
};

export function DesktopReminderSettings({status,busy,onChange,source="固定事项"}:{
  source?:"固定事项"|"个人任务";status:DesktopReminderStatus|null;busy:boolean;onChange:(enabled:boolean)=>void;
}){
  return <section aria-label={source+"系统提醒"}>
    <label><input type="checkbox" checked={status?.enabled??false}
      disabled={busy||!status||status.phase==="unsupported"}
      onChange={event=>onChange(event.target.checked)}/>本次运行启用{source}系统提醒</label>
    <p role="status">{status?DESKTOP_STATUS[status.phase]:"正在读取系统提醒状态…"}</p>
    <p>仅在应用运行时尝试投递，不显示名称或备注；重启后默认关闭。不开启或无法投递时，仍可在应用内查看提醒。</p>
  </section>;
}

export function NoticeGroups({feed,prefs,unreadOnly,busy,onRead,onOpen}:{
  feed:NoticeFeed;prefs:NoticePrefs;unreadOnly:boolean;busy:boolean;
  onRead:(id:string)=>void;onOpen:(item:LocalNotice)=>void;
}){
  const seen=new Set(prefs.read);
  const visible=feed.items.filter(item=>!unreadOnly||!seen.has(item.id));
  return <>
    {feed.unavailable.length>0&&<p role="status">暂时无法读取：{feed.unavailable.map(k=>LABELS[k]).join("、")}。</p>}
    {visible.length===0&&<p>{unreadOnly?"当前没有未读提醒。":"当前没有可显示的提醒。"}</p>}
    {NOTIFICATION_FILTERS.map(kind=>{
      const rows=visible.filter(item=>item.kind===kind);
      return rows.length>0&&<section key={kind} aria-label={LABELS[kind]}>
        <h3>{LABELS[kind]}</h3>
        <ul>{rows.map(item=><li key={item.id}>
          <div><strong>{item.title||"未命名"}</strong><span>{item.detail}</span>
            {seen.has(item.id)?<small>已读</small>:<small className="notice-unread">未读</small>}</div>
          <div className="button-row">
            <button type="button" className="small-button" disabled={busy}
              onClick={()=>onOpen(item)}>查看来源</button>
            {!seen.has(item.id)&&<button type="button" className="small-button" disabled={busy}
              onClick={()=>onRead(item.id)}>标为已读</button>}
          </div>
        </li>)}</ul>
      </section>;
    })}
    {feed.capped&&<p>只展示各来源近期的有限条目，完整记录请到来源模块查看。</p>}
  </>;
}

export default function NotificationCenter({enabled,isOpen,onOpenChange,onNavigate,refreshSignal}:{
  enabled:boolean;isOpen:boolean;onOpenChange:(open:boolean)=>void;
  onNavigate:(target:NoticeTarget)=>void;refreshSignal:number;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const generation=useRef(0),checking=useRef(false),prefsRef=useRef<NoticePrefs|null>(null);
  const [prefs,setPrefs]=useState(loadPrefs);
  const [feed,setFeed]=useState<NoticeFeed|null>(null);
  const [unreadOnly,setUnreadOnly]=useState(false);
  const [busy,setBusy]=useState(false);
  const [togglingDesktop,setTogglingDesktop]=useState(false);
  const [quietReady,setQuietReady]=useState(false);
  const [quietSaving,setQuietSaving]=useState(false);
  const [desktopError,setDesktopError]=useState("");
  const [error,setError]=useState("");
  prefsRef.current=prefs;

  const refresh=useCallback(async (invalidate=false)=>{
    if(!enabled)return;
    if(invalidate)setFeed(null);
    const request=++generation.current;
    try{
      const latest=await window.desktop.notifications();
      if(request===generation.current){setFeed(latest);setError("");}
    }catch{
      if(request===generation.current){
        setFeed(null);setError("未能刷新本机提醒，请重试。");
      }
    }
  },[enabled]);
  useEffect(()=>{
    if(!enabled)return;
    void refresh();
    const mail=window.desktop.mail.onSyncUpdated(()=>void refresh(true));
    const canvas=window.desktop.canvas.onSyncUpdated(()=>void refresh(true));
    const team=window.desktop.cloud.onWorkspaceLiveUpdated(()=>void refresh(true));
    const timer=window.setInterval(()=>void refresh(),60_000);
    return ()=>{generation.current++;mail();canvas();team();window.clearInterval(timer);};
  },[enabled,refresh,refreshSignal]);
  useEffect(()=>{
    if(!isOpen)return;
    const el=dialog.current;
    if(el&&!el.open)el.showModal();
    void refresh(true);
    return ()=>{if(el?.open)el.close();};
  },[isOpen,refresh]);

  useEffect(()=>{
    let current=true;
    setQuietReady(false);
    if(enabled)void window.desktop.setDesktopReminderQuiet(prefsRef.current?.quiet??false)
      .then(()=>{if(current){setQuietReady(true);void refresh();}})
      .catch(()=>{if(current)setDesktopError("未能同步免打扰设置，请在通知中心重试。");});
    return ()=>{current=false;};
  },[enabled,refresh]);

  async function toggleQuiet(next:boolean){
    if(quietSaving||togglingDesktop)return;
    setQuietSaving(true);setDesktopError("");
    try{
      const status=await window.desktop.setDesktopReminderQuiet(next);
      update({...(prefsRef.current??prefs),quiet:next});
      setQuietReady(true);
      generation.current++;
      setFeed(previous=>previous?{...previous,desktopReminder:status}:previous);
      await refresh();
    }catch{setDesktopError("未能切换免打扰，已保留原设置。");}
    finally{setQuietSaving(false);}
  }

  async function toggleDesktop(next:boolean,personal=false){
    if(togglingDesktop||quietSaving||!quietReady)return;
    setTogglingDesktop(true);setDesktopError("");
    try{
      const status=personal?await window.desktop.setPersonalDesktopReminder(next):await window.desktop.setDesktopReminder(next);
      const field=personal?"personalDesktopReminder":"desktopReminder";
      generation.current++;
      setFeed(previous=>previous?{...previous,[field]:status}:previous);
      await refresh();
    }catch{setDesktopError("未能更改系统提醒设置，请刷新后重试。");}
    finally{setTogglingDesktop(false);}
  }

  function update(next:NoticePrefs){
    prefsRef.current=next;
    setPrefs(next);
    try{window.localStorage.setItem(NOTICE_PREF_KEY,JSON.stringify(next));}
    catch{/* Current-session preference remains available if local storage is inaccessible. */}
  }
  function read(ids:readonly string[]){update(markNoticeRead(prefsRef.current??prefs,ids));}
  function close(){
    dialog.current?.close();
    onOpenChange(false);
  }
  async function go(item:LocalNotice){
    if(checking.current)return;
    checking.current=true;setBusy(true);setError("");
    const request=++generation.current;
    try{
      const latest=await window.desktop.notifications();
      if(request!==generation.current)return;
      setFeed(latest);
      const found=latest.items.find(row=>row.id===item.id);
      if(!found){setError("此提醒已更新、清除或不再可见。");return;}
      read([found.id]);close();onNavigate(found.target);
    }catch{if(request===generation.current)setError("未能核对来源，请刷新后重试。");}
    finally{checking.current=false;setBusy(false);}
  }

  const readIds=new Set(prefs.read), unread=feed?.items.filter(item=>!readIds.has(item.id)).length??0;
  return <>
    <button type="button" className="small-button notice-bell" aria-haspopup="dialog"
      disabled={!enabled} onClick={()=>onOpenChange(true)}>
      通知{!prefs.quiet&&unread>0&&<span className="notice-count" aria-label={unread+" 条未读"}>{unread}</span>}
      {prefs.quiet&&<span className="notice-muted">免打扰</span>}
    </button>
    {isOpen&&<dialog className="notice-dialog" ref={dialog} aria-labelledby="notice-heading"
      onCancel={event=>{event.preventDefault();if(!checking.current)close();}}>
      <header><h2 id="notice-heading">通知中心</h2>
        <button type="button" className="small-button" disabled={busy} onClick={close}>关闭</button>
      </header>
      <p>标为已读只影响这个面板，不会把邮件标为已读。</p>
      <div className="notice-actions">
        <label><input type="checkbox" checked={prefs.quiet}
          disabled={quietSaving||togglingDesktop}
          onChange={event=>void toggleQuiet(event.target.checked)}/>免打扰（暂停系统提醒并隐藏未读角标）</label>
        <label><input type="checkbox" checked={unreadOnly}
          onChange={event=>setUnreadOnly(event.target.checked)}/>只显示未读</label>
        <button type="button" className="small-button" disabled={!unread||busy}
          onClick={()=>read(feed?.items.map(item=>item.id)??[])}>全部标为已读</button>
        <button type="button" className="small-button" disabled={busy}
          onClick={()=>void refresh(true)}>刷新</button>
      </div>
      {error&&<p role="alert">{error}</p>}
      {!feed&&!error&&<p role="status">正在读取本机提醒…</p>}
      <DesktopReminderSettings status={feed?.desktopReminder??null}
        busy={togglingDesktop||quietSaving||!quietReady} onChange={next=>void toggleDesktop(next)}/>
      <DesktopReminderSettings source="个人任务" status={feed?.personalDesktopReminder??null}
        busy={togglingDesktop||quietSaving||!quietReady} onChange={next=>void toggleDesktop(next,true)}/>
      {desktopError&&<p role="alert">{desktopError}</p>}
      {feed&&<NoticeGroups feed={feed} prefs={prefs} unreadOnly={unreadOnly} busy={busy}
        onRead={id=>read([id])} onOpen={item=>void go(item)}/>}
    </dialog>}
  </>;
}
