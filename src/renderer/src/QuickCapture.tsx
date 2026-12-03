import {useEffect,useRef,useState,type FormEvent} from "react";
import {parseQuickCapture,quickCaptureMinute,QUICK_NOTE_MAX_BODY,
  type QuickCaptureKind,type QuickCaptureResult} from "../../shared/quick-capture-model";
import type {TaskPriority} from "../../shared/local-model";
import "./QuickCapture.css";

const TYPES:Record<QuickCaptureKind,string>={task:"个人任务",event:"固定日程",note:"本机笔记"};
export default function QuickCapture({today,onClose,onSaved,onOpen}:{
  today:string;onClose:()=>void;onSaved:(result:QuickCaptureResult)=>void;
  onOpen:(result:QuickCaptureResult)=>void;
}){
  const modal=useRef<HTMLDialogElement>(null);
  const titleField=useRef<HTMLInputElement>(null);
  const busyRef=useRef(false);
  const [kind,setKind]=useState<QuickCaptureKind>("task");
  const [title,setTitle]=useState("");
  const [body,setBody]=useState("");
  const [due,setDue]=useState("");
  const [priority,setPriority]=useState<TaskPriority>("normal");
  const [day,setDay]=useState(today);
  const [time,setTime]=useState("09:00");
  const [duration,setDuration]=useState("30");
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<QuickCaptureResult|null>(null);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    const dlg=modal.current;
    if(dlg&&!dlg.open)dlg.showModal();
    titleField.current?.focus();
    return ()=>{if(dlg?.open)dlg.close();};
  },[]);
  useEffect(()=>{if(!result)titleField.current?.focus();},[result]);

  function close(){
    if(busyRef.current)return;
    if(!result&&(title.trim()||body.trim())&&!window.confirm("这条记录尚未保存。要关闭快速新建吗？"))return;
    modal.current?.close();onClose();
  }
  function open(){
    if(!result)return;
    modal.current?.close();onClose();onOpen(result);
  }
  function reset(){
    setTitle("");setBody("");setDue("");setPriority("normal");setDay(today);
    setTime("09:00");setDuration("30");setNotice("");setResult(null);
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busyRef.current||result)return;
    setNotice("");
    let input;
    try{
      input=parseQuickCapture(kind==="task"
        ?{kind,title,dueDate:due||null,priority}
        :kind==="event"?{kind,title,day,startMinute:quickCaptureMinute(time),durationMinutes:Number(duration)}
          :{kind,title,text:body});
    }catch{
      setNotice(kind==="event"?"请输入标题和有效日期；日程至少 15 分钟，而且不能跨天。":
        kind==="note"?"请输入标题和笔记内容。":"请填写任务标题，并核对截止日期。");
      return;
    }
    busyRef.current=true;setBusy(true);
    try{
      const saved=await window.desktop.quickCapture(input);
      setResult(saved);onSaved(saved);
    }catch{
      setNotice("未收到保存确认。请检查日程是否冲突或到对应模块核对；当前输入仍保留。");
    }finally{busyRef.current=false;setBusy(false);}
  }

  return <dialog ref={modal} className="quick-capture-dialog" aria-labelledby="quick-capture-title"
    onCancel={event=>{event.preventDefault();close();}}>
    <header><h2 id="quick-capture-title">快速新建</h2>
      <button type="button" className="small-button" onClick={close} disabled={busy}>关闭</button>
    </header>
    <p>直接保存到本机，不发信、不上传，也不修改你正在编辑的其他记录。</p>
    {result?<section aria-label="已保存的记录">
      <p role="status">已保存{TYPES[result.kind]}：{result.item.title}</p>
      <div className="button-row">
        <button className="primary-button" type="button" onClick={open}>打开记录</button>
        <button className="secondary-button" type="button" onClick={reset}>继续新建</button>
      </div>
    </section>:<form onSubmit={event=>void submit(event)}>
      <fieldset disabled={busy}>
        <label>类型<select value={kind} onChange={event=>{setKind(event.target.value as QuickCaptureKind);setNotice("");}}>
          {Object.entries(TYPES).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>标题<input ref={titleField} required maxLength={120} value={title}
          onChange={event=>setTitle(event.target.value)} /></label>
        {kind==="task"&&<>
          <label>截止日期（可留空）<input type="date" value={due} onChange={event=>setDue(event.target.value)}/></label>
          <label>优先级<select value={priority} onChange={event=>setPriority(event.target.value as TaskPriority)}>
            <option value="low">低</option><option value="normal">普通</option><option value="high">高</option>
          </select></label>
        </>}
        {kind==="event"&&<div className="quick-capture-fields">
          <label>日期<input type="date" required value={day} onChange={event=>setDay(event.target.value)}/></label>
          <label>开始时间<input type="time" required value={time} onChange={event=>setTime(event.target.value)}/></label>
          <label>时长（分钟）<input type="number" min="15" max="1440" step="1" required value={duration}
            onChange={event=>setDuration(event.target.value)}/></label>
        </div>}
        {kind==="note"&&<label>笔记内容<textarea required rows={5} maxLength={QUICK_NOTE_MAX_BODY} value={body}
          onChange={event=>setBody(event.target.value)}/></label>}
        <button type="submit" className="primary-button" disabled={!title.trim()}>{busy?"正在保存…":"保存到本机"}</button>
      </fieldset>
    </form>}
    {notice&&<p role="alert">{notice}</p>}
  </dialog>;
}
