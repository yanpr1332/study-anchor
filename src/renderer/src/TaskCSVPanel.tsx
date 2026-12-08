import {useEffect,useRef,useState} from "react";
import {MAX_TASK_CSV_BYTES,inspectTaskCSVColumns,TASK_CSV_FIELDS,TASK_CSV_HEADER,type TaskCSVMapping,type TaskCSVPreview} from "../../shared/task-csv";
import {TASK_STATUS_LABELS} from "../../shared/local-model";
import {minuteString} from "../../shared/planning-model";

const columnNames={title:"标题",description:"描述",due_date:"截止日期",
  due_time:"截止时刻",priority:"优先级",status:"任务状态"} as const;
export default function TaskCSVPanel({disabled,onImported}:{disabled:boolean;onImported:()=>void}){
  const [input,setInput]=useState(""),[review,setReview]=useState<TaskCSVPreview|null>(null);
  const [columns,setColumns]=useState<ReturnType<typeof inspectTaskCSVColumns>|null>(null);
  const [mapping,setMapping]=useState<TaskCSVMapping>({});
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const work=useRef(false);
  const cancel=()=>void window.desktop.tasks.cancelCSV().catch(()=>undefined);
  useEffect(()=>()=>{void window.desktop.tasks.cancelCSV().catch(()=>undefined);},[]);
  async function buildReview(content=input,selection?:TaskCSVMapping){
    const next=await window.desktop.tasks.previewCSV(selection?{csv:content,mapping:selection}:{csv:content});
    setReview(next);
  }
  async function preview(){
    if(work.current||disabled)return;
    work.current=true;setBusy(true);setError("");setMessage("");setReview(null);
    try{
      const next=inspectTaskCSVColumns(input);
      if(!columns)setColumns(next);
      if(next.template)await buildReview();
      else if(mapping.title!==undefined)await buildReview(input,mapping);
    }catch(reason){setError(reason instanceof Error?reason.message:"无法读取 CSV。");}
    finally{work.current=false;setBusy(false);}
  }
  async function openFile(file:File|undefined){
    if(!file||work.current||disabled)return;
    work.current=true;setBusy(true);cancel();setError("");setMessage("");setReview(null);setInput("");setColumns(null);setMapping({});
    try{
      if(file.size>MAX_TASK_CSV_BYTES)throw Error("CSV 不超过 1 MiB。");
      const content=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      const next=inspectTaskCSVColumns(content);
      setInput(content);setColumns(next);
      if(next.template)await buildReview(content);
    }catch(reason){
      setError(reason instanceof TypeError?"文件不是有效的 UTF-8 CSV。":
        reason instanceof Error?reason.message:"无法读取 CSV 文件。");
    }finally{work.current=false;setBusy(false);}
  }
  async function transfer(kind:"import"|"export"){
    if(work.current||disabled||(kind==="import"&&!review))return;
    work.current=true;setBusy(true);setError("");setMessage("");
    try{
      if(kind==="import"){
        const result=await window.desktop.tasks.importCSV(review!.id);
        setMessage("已导入 "+result.created+" 条，跳过 "+result.skipped+" 条相同任务。");
        setReview(null);setInput("");setColumns(null);setMapping({});onImported();
      }else{
        const result=await window.desktop.tasks.exportCSV();
        if(!result.cancelled)setMessage("已导出 "+result.count+" 条个人任务。");
      }
    }catch{
      if(kind==="import")setReview(null);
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
        value={input} onChange={event=>{
          cancel();setInput(event.target.value);setReview(null);setColumns(null);setMapping({});setError("");setMessage("");
        }}/>
    </label>
    {columns&&!columns.template&&<fieldset disabled={disabled||busy}>
      <legend>匹配 CSV 列</legend>
      <p>标题必选。未选状态默认为待办，未选优先级默认为普通。日期使用 YYYY-MM-DD，时刻使用 HH:mm。</p>
      {TASK_CSV_FIELDS.map(field=><label key={field}>{columnNames[field]}
        <select value={mapping[field]??""} onChange={event=>{
          const value=event.target.value;
          cancel();setReview(null);setError("");setMessage("");
          setMapping(previous=>{
            const next={...previous};
            if(value==="")delete next[field];
            else next[field]=Number(value);
            return next;
          });
        }}>
          <option value="">{field==="title"?"请选择标题列":"不导入此字段"}</option>
          {columns.headers.map((header,index)=><option key={index} value={index}
            disabled={TASK_CSV_FIELDS.some(key=>key!==field&&mapping[key]===index)}>
            {index+1}. {header||"（无列名）"}
          </option>)}
        </select>
      </label>)}
    </fieldset>}
    <button className="small-button" type="button" disabled={disabled||busy||!input.trim()||
      (!!columns&&!columns.template&&mapping.title===undefined)} onClick={()=>void preview()}>
      {columns?"预览导入":"读取表头并预览"}
    </button>
    {review&&<div>
      <p>将检查 {review.rows.length} 条记录，确认后才写入。可在下方逐条检查。</p>
      <ol className="task-csv-preview">{review.rows.map((row,i)=><li key={i}>
        <strong>{row.title}</strong> · {row.dueDate??"无截止日期"}
        {row.dueMinute!=null?" "+minuteString(row.dueMinute):""} · {TASK_STATUS_LABELS[row.status]} · {row.priority}
        {row.description&&<p>{row.description}</p>}
      </li>)}</ol>
      <button className="small-button" type="button" disabled={disabled||busy} onClick={()=>void transfer("import")}>确认导入 {review.rows.length} 条</button>
      <button className="small-button" type="button" disabled={disabled||busy} onClick={()=>{cancel();setReview(null);}}>取消预览</button>
    </div>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
  </details>;
}
