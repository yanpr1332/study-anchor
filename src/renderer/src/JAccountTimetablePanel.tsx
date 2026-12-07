import {useEffect,useRef,useState} from "react";
import type {JAccountTimetableSnapshot,JAccountTimetableStatus} from "../../shared/jaccount-timetable";

const campusClock=new Intl.DateTimeFormat("zh-CN",{
  timeZone:"Asia/Shanghai",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",
});
export default function JAccountTimetablePanel(){
  const bridge=window.desktop.jAccountTimetable;
  const [status,setStatus]=useState<JAccountTimetableStatus|null>(null);
  const [term,setTerm]=useState("");
  const [snapshot,setSnapshot]=useState<JAccountTimetableSnapshot|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const request=useRef(0);

  useEffect(()=>{
    let active=true;
    const refresh=()=>{
      void bridge.status().then(value=>{
        if(!active)return;
        setStatus(value);
        if(value.kind!=="authorized_read_only")setSnapshot(null);
      }).catch(()=>{if(active){setStatus(null);setSnapshot(null);setError("无法获取课表授权状态。");}});
    };
    refresh();
    const timer=setInterval(refresh,5000);
    return()=>{active=false;clearInterval(timer);request.current++;void bridge.cancel().catch(()=>{});};
  },[bridge]);

  async function read(){
    if(busy||status?.kind!=="authorized_read_only")return;
    const n=++request.current;setBusy(true);setSnapshot(null);setError("");
    try{
      const result=await bridge.read(term.trim()||null);
      if(n===request.current)setSnapshot(result);
    }catch(e){
      if(n===request.current)setError(e instanceof Error?e.message:"未能读取课表。");
    }finally{if(n===request.current)setBusy(false);}
  }
  function cancel(){
    request.current++;setBusy(false);setSnapshot(null);setError("");
    void bridge.cancel().catch(()=>{});
  }

  return <section className="panel" aria-label="交大本人课表">
    <h2>交大课表（只读）</h2>
    {status?.kind!=="authorized_read_only" ?
      <p className="help-text">本版本未启用正式 jAccount 授权。需先取得校方批准的本人课表权限；这里不接收账号密码或个人令牌。</p> :
      <>
        <p className="help-text">只读预览所选学期，不会上传或写入日历。校方未提供明确日期时只显示周次、星期和节次。</p>
        <label>学期（选填）<input value={term} maxLength={11} disabled={busy} placeholder="2026-2027-1"
          onChange={e=>{setTerm(e.target.value);setSnapshot(null);}} /></label>
        <div className="button-row">
          <button type="button" className="secondary-button" disabled={busy} onClick={()=>void read()}>授权读取本次课表</button>
          {(busy||snapshot)&&<button type="button" className="secondary-button" onClick={cancel}>关闭本机预览</button>}
        </div>
      </>}
    {error&&<p role="alert">{error}</p>}
    {snapshot&&<section aria-label="交大课表本机预览">
      <h3>{snapshot.requestedTerm??"当前学期"} · {snapshot.lessons.length} 门</h3>
      {snapshot.lessons.length===0&&<p>本次未返回课程。</p>}
      <ul className="mail-list">{snapshot.lessons.map(lesson=><li key={lesson.code}>
        <strong>{lesson.title} · {lesson.courseCode}</strong>
        {lesson.slots.length===0?<p>校方未提供上课安排。</p>:
          <ul>{lesson.slots.map((slot,index)=><li key={index}>
            第 {slot.week} 周 · 星期{["一","二","三","四","五","六","日"][slot.weekday-1]} · 第 {slot.firstPeriod} 节
            {slot.periodCount!==null?`起，共 ${slot.periodCount} 节`:""}
            {slot.room? ` · ${slot.room}`:""}
            {slot.startAt&&slot.endAt
              ? ` · ${campusClock.format(new Date(slot.startAt))}–${campusClock.format(new Date(slot.endAt))}（北京时间）`
              : " · 无具体日期"}
          </li>)}</ul>}
      </li>)}</ul>
    </section>}
  </section>;
}
