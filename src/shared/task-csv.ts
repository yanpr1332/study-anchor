import {parseCreateTask,taskStatus,TASK_STATUS_LABELS,type LocalTask,type TaskStatus} from "./local-model";

export const TASK_CSV_HEADER="title,description,due_date,due_time,priority,status";
export const MAX_TASK_CSV_ROWS=200;
export const MAX_TASK_CSV_BYTES=1_048_576;
const MAX_TASK_CSV_COLUMNS=32;
export const TASK_CSV_FIELDS=["title","description","due_date","due_time","priority","status"] as const;
export type TaskCSVField=typeof TASK_CSV_FIELDS[number];
export type TaskCSVMapping=Partial<Record<TaskCSVField,number>>;
export type TaskCSVPreviewInput={csv:string;mapping?:TaskCSVMapping};
export type TaskCSVPreview={id:string;rows:TaskCSVRow[]};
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
  const endField=()=>{record.push(field);field="";mode="start";if(record.length>MAX_TASK_CSV_COLUMNS)throw Error("CSV 最多允许 32 列。");};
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

function readTaskCSV(value:unknown):{header:string[];rows:string[][];template:boolean}{
  if(typeof value!=="string"||value.length>MAX_TASK_CSV_BYTES||
    new TextEncoder().encode(value).length>MAX_TASK_CSV_BYTES||value.includes("\0"))
    throw Error("CSV 必须为 UTF-8 文本，且不超过 1 MiB。");
  const [header,...rows]=records(value.replace(/^\uFEFF/u,""));
  if(!header?.length)throw Error("CSV 没有表头。");
  if(!rows.length)throw Error("CSV 没有任务明细。");
  const mismatch=rows.findIndex(row=>row.length!==header.length);
  if(mismatch!==-1)throw Error("第 "+(mismatch+1)+" 条记录的列数与表头不匹配。");
  return {header,rows,template:header.length===6&&header.join(",")===TASK_CSV_HEADER};
}
export function inspectTaskCSVColumns(value:unknown):{headers:string[];template:boolean}{
  const {header,template}=readTaskCSV(value);
  return {headers:header.map(x=>x.trim().slice(0,120)),template};
}

function readMapping(raw:unknown,width:number):TaskCSVMapping{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("请选择标题列并核对字段映射。");
  const m=raw as Record<string,unknown>,mapping:TaskCSVMapping={},used=new Set<number>();
  if(!Object.hasOwn(m,"title"))throw Error("请选择 CSV 中的标题列。");
  for(const [key,value] of Object.entries(m)){
    if(!TASK_CSV_FIELDS.includes(key as TaskCSVField)||typeof value!=="number"||
      !Number.isSafeInteger(value)||value<0||value>=width||used.has(value))
      throw Error("字段映射无效，同一列只能使用一次。");
    mapping[key as TaskCSVField]=value;
    used.add(value);
  }
  return mapping;
}

export function parseTaskCSV(value:unknown,rawMapping?:unknown):TaskCSVRow[]{
  const {header,rows,template}=readTaskCSV(value);
  const mapped=rawMapping!==undefined;
  if(!mapped&&!template)throw Error("CSV 表头不匹配；请选择列映射或使用导出模板。");
  const mapping=mapped?readMapping(rawMapping,header.length):null;
  return rows.map((source,i)=>{
    const valueFor=(name:TaskCSVField,fallback="")=>{
      const index=mapping?.[name];
      return index===undefined?fallback:source[index];
    };
    const [title,description,date,clock,priority,status]=mapping?[
      valueFor("title"),valueFor("description"),valueFor("due_date").trim(),
      valueFor("due_time").trim(),valueFor("priority").trim()||"normal",valueFor("status").trim()||"todo",
    ]:source;
    try{
      const resolved=mapped?(Object.entries(TASK_STATUS_LABELS).find(([,label])=>label===status)?.[0]??status):status;
      if(!Object.hasOwn(TASK_STATUS_LABELS,resolved))throw Error();
      if(clock!==""&&!/^([01]\d|2[0-3]):[0-5]\d$/u.test(clock))throw Error();
      const draft=parseCreateTask({title:template?restore(title):title,description:template?restore(description):description,dueDate:date||null,
        ...(clock?{dueMinute:Number(clock.slice(0,2))*60+Number(clock.slice(3))}:{}),priority});
      if(date){
        const t=new Date(date+"T00:00:00Z");
        if(!Number.isFinite(t.getTime())||t.toISOString().slice(0,10)!==date)throw Error();
      }
      return {...draft,status:resolved as TaskStatus};
    }catch{throw Error("第 "+(i+1)+" 条任务的名称、日期、时刻、优先级或状态无效。");}
  });
}

export function parseTaskCSVPreviewInput(raw:unknown):TaskCSVRow[]{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("无效的 CSV 预览请求。");
  const r=raw as Record<string,unknown>;
  if(!Object.hasOwn(r,"csv")||Object.keys(r).some(k=>k!=="csv"&&k!=="mapping"))
    throw Error("无效的 CSV 预览请求。");
  return parseTaskCSV(r.csv,Object.hasOwn(r,"mapping")?r.mapping??null:undefined);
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
