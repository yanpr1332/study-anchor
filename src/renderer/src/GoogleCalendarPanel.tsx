import {useEffect,useRef,useState} from "react";
import type {GoogleCalendarEvent,GoogleCalendarSnapshot} from "../../shared/google-calendar-model";

function localDay(value:string):string{
  const date=new Date(value);
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
}
export function googleEventsOnDay(events:readonly GoogleCalendarEvent[],day:string):GoogleCalendarEvent[]{
  return events.filter(event=>event.allDay?event.start<=day&&event.end>day:
    localDay(event.start)<=day&&localDay(new Date(Date.parse(event.end)-1).toISOString())>=day);
}
function eventTime(event:GoogleCalendarEvent):string{
  if(event.allDay)return event.start+" · 全天";
  const time=new Intl.DateTimeFormat("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  return time.format(new Date(event.start))+" – "+time.format(new Date(event.end));
}

export default function GoogleCalendarPanel({day,openConnections,provider="Google"}:
  {day?:string;openConnections?:()=>void;provider?:"Google"|"Outlook"}){
  const key=provider==="Google"?"googleCalendar":"outlookCalendar";
  const [snapshot,setSnapshot]=useState<GoogleCalendarSnapshot|null>(null);
  const [busy,setBusy]=useState<"connect"|"sync"|"cancel"|"disconnect"|null>(null);
  const [error,setError]=useState("");
  const generation=useRef(0);
  useEffect(()=>{
    const id=++generation.current;
    const calendar=window.desktop?.[key];
    if(calendar)void calendar.status().then(result=>{if(generation.current===id)setSnapshot(result);})
      .catch(()=>{if(generation.current===id)setError("无法读取 "+provider+" 日历本机状态。");});
    return()=>{generation.current++;};
  },[key]);
  async function run(action:"connect"|"sync"|"cancel"|"disconnect"){
    const calendar=window.desktop?.[key];
    if(!calendar)return;
    const id=++generation.current;
    setBusy(action);setError("");
    try{
      const result=await calendar[action]();
      if(generation.current===id)setSnapshot(result);
    }catch(e){
      if(generation.current!==id)return;
      setError(e instanceof Error?e.message:provider+" 日历操作失败。");
      // A revoked grant invalidates any previously rendered snapshot.
      try{
        const latest=await calendar.status();
        if(generation.current===id)setSnapshot(latest);
      }catch{if(generation.current===id)setSnapshot(null);}
    }finally{if(generation.current===id)setBusy(null);}
  }
  const events=day?googleEventsOnDay(snapshot?.events??[],day):snapshot?.events??[];
  if(day&&!snapshot?.connected)return null;
  return <section className="panel" aria-label={provider+" 日历（只读）"}>
    <div className="panel-heading"><div><div className="eyebrow">{provider.toUpperCase()} CALENDAR</div>
      <h2>{day?"当天 "+provider+" 日程（只读）":provider+" 日历（只读）"}</h2></div>
      {openConnections&&<button type="button" className="small-button" onClick={openConnections}>管理连接</button>}
    </div>
    {!day&&<>
      <p className="privacy-note">只读主日历。手动同步约最近 30 天和未来 90 天，数据加密保存在本机，不写回 Google，不加入 AI 或团队同步。</p>
      {!snapshot&&<p className="empty-state">尚未取得本机连接状态。</p>}
      {snapshot&&!snapshot.configured&&<p className="empty-state">尚未配置桌面 OAuth 客户端。请按仓库的 {provider} 日历接入文档配置并重启。</p>}
      {snapshot?.issue==="configuration-changed"&&<p role="status">OAuth 客户端已变化，旧连接数据不会显示。请重新连接或清除旧副本。</p>}
      {snapshot?.issue==="authorization-expired"&&<p role="status">读取授权已失效，请重新连接。</p>}
      {snapshot?.issue==="snapshot-expired"&&<p role="status">上次快照已失效，旧日程已隐藏。请重新手动同步。</p>}
      <div className="button-row">
        {snapshot?.configured&&!snapshot.connected&&<button type="button" className="primary-button" disabled={busy!==null}
          onClick={()=>void run("connect")}>在浏览器中授权并读取</button>}
        {snapshot?.connected&&<button type="button" className="primary-button" disabled={busy!==null}
          onClick={()=>void run("sync")}>立即手动同步</button>}
        {(busy==="connect"||busy==="sync")?<button type="button" className="secondary-button"
          onClick={()=>void run("cancel")}>取消当前操作</button>:
          (snapshot?.connected||snapshot?.issue||error)&&<button type="button" className="secondary-button"
            disabled={busy!==null} onClick={()=>void run("disconnect")}>断开连接并清除本机副本</button>}
      </div>
      {busy&&<p role="status">{busy==="connect"?"请在系统浏览器里完成 "+provider+" 授权。":busy==="sync"?"正在读取只读日程…":busy==="cancel"?"正在取消…":"正在断开连接…"}</p>}
      {error&&<p role="alert">{error}</p>}
      {snapshot?.syncedAt&&<p className="privacy-note">上次成功读取：{new Date(snapshot.syncedAt).toLocaleString("zh-CN")}{snapshot.syncMode==="incremental"?" · 增量同步":snapshot.syncMode==="full"?" · 完整刷新":""}</p>}
    </>}
    {snapshot?.connected&&snapshot.issue!=="snapshot-expired"&&(events.length>0?<ul className="planned-day-list">
      {events.slice(0,day?100:40).map(event=><li key={event.id}>
        <span>{eventTime(event)}</span><strong>{event.title}</strong>
      </li>)}
    </ul>:<p className="empty-state">{day?"这一天没有 "+provider+" 日程。":"读取范围内无日程。"}</p>)}
    {events.length>(day?100:40)&&<p className="privacy-note">仅在此显示前 {day?100:40} 项；共读取 {events.length} 项。</p>}
  </section>;
}
