import {parseTaskId} from "./local-model";

export const MAX_TASK_DEPENDENCIES=12;
export const TASK_DEPENDENCY_ERRORS={
  unavailable:"任务已隐藏或不存在。",
  cycle:"这会形成循环依赖。请选择其他任务。",
  duplicate:"已添加此依赖。",
  full:"一个任务最多有 12 个前置任务。",
  missing:"这条依赖已经移除，请重新载入。",
} as const;

export interface TaskDependency {
  id:string;
  prerequisiteId:string;
  title:string|null;
  state:"ready"|"unfinished"|"hidden"|"missing";
}

export type TaskDependencyMutation=
  | {action:"add";taskId:string;prerequisiteId:string}
  | {action:"remove";taskId:string;id:string};

export function parseTaskDependencyMutation(raw:unknown):TaskDependencyMutation{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid task dependency");
  const data=raw as Record<string,unknown>,keys=Object.keys(data).sort().join(",");
  const taskId=parseTaskId(data.taskId);
  if(data.action==="add"&&keys==="action,prerequisiteId,taskId")
    return {action:data.action,taskId,prerequisiteId:parseTaskId(data.prerequisiteId)};
  if(data.action==="remove"&&keys==="action,id,taskId")
    return {action:data.action,taskId,id:parseTaskId(data.id)};
  throw Error("Invalid task dependency");
}
