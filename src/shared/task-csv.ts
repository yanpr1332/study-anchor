import {parseCreateTask,taskStatus,TASK_STATUS_LABELS,type LocalTask,type TaskStatus} from "./local-model";

export const TASK_CSV_HEADER="title,description,due_date,due_time,priority,status";
export const MAX_TASK_CSV_ROWS=200;
export const MAX_TASK_CSV_BYTES=1_048_576;
export type TaskCSVRow=ReturnType<typeof parseCreateTask>&{status:TaskStatus};
export type TaskCSVImportResult={created:number;skipped:number};
export type TaskCSVExportResult={cancelled:boolean;count:number};
const risky=/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u;
const pad=(n:number)=>String(n).padStart(2,"0");
const civilTime=(minute:number|undefined)=>minute===undefined?"":pad(Math.floor(minute/60))+":"+pad(minute%60);
const restore=(value:string)=>value.startsWith("'")&&(value[1]==="'"||risky.test(value.slice(1)))?value.slice(1):value;

function records(raw:string):string[][]{
  const out:string[][]=[];
  let record:string[]=[],field="",mode:"start"|"bare"|"quoted"|"closed"="start";
  const endField=()=>{record.push(field);field="";mode="start";if(record.length>6)throw Error("CSV 列数不正确。");};
  const endRow=()=>{
    endField();
    if(record.length!==1||record[0]!=="")out.push(record);
    record=[];
    if(out.length>MAX_TASK_CSV_ROWS+1)throw Error("一次最多导入 200 条个人任务。");
  };
  for(let i=0;i<raw.length;i++){
    const ch=raw[i];
    if(mode==="quoted"){
      if(ch==='"'&&raw[i+1]==='"'){field+='"';i++;}
      else if(ch==='"')mode="closed";
      else field+=ch;
    }else if(ch===",")endField();
    else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&raw[i+1]==="\n")i++;endRow();}
    else if(ch==='"'&&mode==="start")mode="quoted";
    else{
      if(ch==='"'||mode==="closed")throw Error("CSV 引号格式不正确。");
      field+=ch;mode="bare";
    }
  }
  if(mode==="quoted")throw Error("CSV 存在未闭合引号。");
  if(mode!=="start"||record.length)endRow();
  return out;
}

export function parseTaskCSV(value:unknown):TaskCSVRow[]{
  if(typeof value!=="string"||value.length>MAX_TASK_CSV_BYTES||
    new TextEncoder().encode(value).length>MAX_TASK_CSV_BYTES||value.includes("\0"))
    throw Error("CSV 必须为 UTF-8 文本，且不超过 1 MiB。");
  const [header,...rows]=records(value.replace(/^\uFEFF/u,""));
  if(header?.join(",")!==TASK_CSV_HEADER||header.length!==6)
    throw Error("CSV 表头不匹配，请使用导出模板。");
  if(!rows.length)throw Error("CSV 没有任务明细。");
  return rows.map((record,i)=>{
    const [title,description,date,clock,priority,status]=record;
    try{
      if(record.length!==6||!Object.hasOwn(TASK_STATUS_LABELS,status))throw Error();
      if(clock!==""&&!/^([01]\d|2[0-3]):[0-5]\d$/u.test(clock))throw Error();
      const draft=parseCreateTask({title:restore(title),description:restore(description),dueDate:date||null,
        ...(clock?{dueMinute:Number(clock.slice(0,2))*60+Number(clock.slice(3))}:{}),priority});
      if(date){
        const t=new Date(date+"T00:00:00Z");
        if(!Number.isFinite(t.getTime())||t.toISOString().slice(0,10)!==date)throw Error();
      }
      return {...draft,status:status as TaskStatus};
    }catch{throw Error("第 "+(i+1)+" 条任务的名称、日期、时刻、优先级或状态无效。");}
  });
}

export function exportTaskCSV(tasks:readonly LocalTask[]):{csv:string;count:number}{
  const eligible=tasks.filter(t=>t.source===null&&t.visible);
  if(eligible.length>MAX_TASK_CSV_ROWS)throw Error("导出上限为 200 条个人任务，未生成部分文件。");
  const encode=(value:string,protect=false)=>{
    const safe=protect&&(value.startsWith("'")||risky.test(value))?"'"+value:value;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  const csv="\uFEFF"+[TASK_CSV_HEADER,...eligible.map(t=>[
    encode(t.title,true),encode(t.description,true),encode(t.dueDate??""),encode(civilTime(t.dueMinute)),
    encode(t.priority),encode(taskStatus(t)),
  ].join(","))].join("\r\n")+"\r\n";
  if(new TextEncoder().encode(csv).length>MAX_TASK_CSV_BYTES)throw Error("导出超过 1 MiB，未生成部分文件。");
  return {csv,count:eligible.length};
}
