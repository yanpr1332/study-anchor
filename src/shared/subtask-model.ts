import {parseTaskId} from "./local-model";

export const MAX_TASK_SUBTASKS=50;
export const MAX_SUBTASK_TITLE=120;
export interface LocalSubtask {
  id:string;
  title:string;
  completed:boolean;
  revision:number;
}
type ExistingSubtask={taskId:string;id:string;revision:number};
export type SubtaskMutation=
  | {action:"create";taskId:string;title:string}
  | ({action:"rename";title:string}&ExistingSubtask)
  | ({action:"complete";completed:boolean}&ExistingSubtask)
  | ({action:"remove"}&ExistingSubtask);

function title(input:unknown):string{
  if(typeof input!=="string"||input.length>MAX_SUBTASK_TITLE||!input.trim()||
    /[\u0000-\u001f\u007f]/u.test(input))throw Error("子任务名称须为 1–120 个字符，且不能换行。");
  return input.trim();
}

export function parseSubtaskMutation(input:unknown):SubtaskMutation{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("无效的子任务修改。");
  const data=input as Record<string,unknown>;
  const keys=Object.keys(data).sort().join(",");
  const taskId=parseTaskId(data.taskId);
  if(data.action==="create"&&keys==="action,taskId,title")return {action:"create",taskId,title:title(data.title)};
  if(typeof data.revision!=="number"||!Number.isSafeInteger(data.revision)||data.revision<1)
    throw Error("无效的子任务版本。");
  const id=parseTaskId(data.id),revision=data.revision;
  const existing={taskId,id,revision};
  if(data.action==="rename"&&keys==="action,id,revision,taskId,title")
    return {...existing,action:"rename",title:title(data.title)};
  if(data.action==="complete"&&keys==="action,completed,id,revision,taskId"&&typeof data.completed==="boolean")
    return {...existing,action:"complete",completed:data.completed};
  if(data.action==="remove"&&keys==="action,id,revision,taskId")return {...existing,action:"remove"};
  throw Error("无效的子任务修改。");
}
