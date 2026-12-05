import {useRef,useState} from "react";
import {MAX_TASK_CSV_BYTES,parseTaskCSV,TASK_CSV_HEADER,type TaskCSVRow} from "../../shared/task-csv";
import {TASK_STATUS_LABELS} from "../../shared/local-model";
import {minuteString} from "../../shared/planning-model";

export default function TaskCSVPanel({disabled,onImported}:{disabled:boolean;onImported:()=>void}){
  const [input,setInput]=useState(""),[rows,setRows]=useState<TaskCSVRow[]|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const work=useRef(false);
  function preview(){
    setError("");setMessage("");setRows(null);
    try{setRows(parseTaskCSV(input));}
    catch(reason){setError(reason instanceof Error?reason.message:"无法读取 CSV。");}
  }
  async function openFile(file:File|undefined){
    if(!file||work.current||disabled)return;
    work.current=true;setBusy(true);setError("");setMessage("");setRows(null);setInput("");
    try{
      if(file.size>MAX_TASK_CSV_BYTES)throw Error("CSV 不超过 1 MiB。");
      const content=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      const previewRows=parseTaskCSV(content);
      setInput(content);setRows(previewRows);
    }catch(reason){
      setError(reason instanceof TypeError?"文件不是有效的 UTF-8 CSV。":
        reason instanceof Error?reason.message:"无法读取 CSV 文件。");
    }finally{work.current=false;setBusy(false);}
  }
  async function transfer(kind:"import"|"export"){
    if(work.current||disabled||(kind==="import"&&!rows))return;
    work.current=true;setBusy(true);setError("");setMessage("");
    try{
      if(kind==="import"){
        const result=await window.desktop.tasks.importCSV(input);
        setMessage("已导入 "+result.created+" 条，跳过 "+result.skipped+" 条相同任务。");
        setRows(null);setInput("");onImported();
      }else{
        const result=await window.desktop.tasks.exportCSV();
        if(!result.cancelled)setMessage("已导出 "+result.count+" 条个人任务。");
      }
    }catch{
      setError(kind==="import"?"未收到导入成功确认。可重新预览后重试，重复记录会跳过。":
        "未能导出。请使用尚不存在的 CSV 文件名，并检查字节和任务数量上限。");
    }finally{work.current=false;setBusy(false);}
  }
  return <details className="task-csv-panel">
    <summary>个人任务 CSV 导入／导出</summary>
    <p className="privacy-note">仅个人任务基础字段，不含 Canvas、附件、子任务、提醒或云端授权。一次最多 200 条、1 MiB；相同记录跳过，不覆盖。</p>
    <button className="small-button" type="button" disabled={disabled||busy} onClick={()=>void transfer("export")}>导出个人任务 CSV</button>
    <label>选择本机 CSV（先预览）
      <input type="file" accept=".csv,text/csv" disabled={disabled||busy} onChange={event=>{
        const file=event.target.files?.[0];event.target.value="";void openFile(file);
      }}/>
    </label>
    <label>或粘贴 CSV（先预览）
      <textarea disabled={disabled||busy} rows={3} maxLength={MAX_TASK_CSV_BYTES} placeholder={TASK_CSV_HEADER}
        value={input} onChange={event=>{setInput(event.target.value);setRows(null);setError("");setMessage("");}}/>
    </label>
    <button className="small-button" type="button" disabled={disabled||busy||!input.trim()} onClick={preview}>预览导入</button>
    {rows&&<div>
      <p>将检查 {rows.length} 条记录，确认后才写入。可在下方逐条检查。</p>
      <ol className="task-csv-preview">{rows.map((row,i)=><li key={i}>
        <strong>{row.title}</strong> · {row.dueDate??"无截止日期"}
        {row.dueMinute!=null?" "+minuteString(row.dueMinute):""} · {TASK_STATUS_LABELS[row.status]} · {row.priority}
        {row.description&&<p>{row.description}</p>}
      </li>)}</ol>
      <button className="small-button" type="button" disabled={disabled||busy} onClick={()=>void transfer("import")}>确认导入 {rows.length} 条</button>
    </div>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
  </details>;
}
