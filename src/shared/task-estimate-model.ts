import {parseTaskId} from "./local-model";

export const TASK_ESTIMATE_STEP=15;
export const MAX_TASK_ESTIMATE_MINUTES=480;

export interface TaskEstimateUpdate {
  taskId:string;
  minutes:number|null;
  expectedMinutes:number|null;
}

function parseMinutes(raw:unknown):number|null{
  if(raw===null)return null;
  if(typeof raw!=="number"||!Number.isInteger(raw)||raw<TASK_ESTIMATE_STEP||
    raw>MAX_TASK_ESTIMATE_MINUTES||raw%TASK_ESTIMATE_STEP!==0){
    throw Error("预计耗时须为 15 到 480 分钟，且为 15 的倍数。");
  }
  return raw;
}

export function parseTaskEstimateUpdate(raw:unknown):TaskEstimateUpdate{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("无效的预计耗时请求。");
  const data=raw as Record<string,unknown>;
  if(Object.keys(data).sort().join(",")!=="expectedMinutes,minutes,taskId")
    throw Error("无效的预计耗时请求。");
  return {taskId:parseTaskId(data.taskId),minutes:parseMinutes(data.minutes),
    expectedMinutes:parseMinutes(data.expectedMinutes)};
}
