import {parseTaskId,type TaskStatus,type TaskPriority} from "./local-model";
/** Read-only recovery preview: never sends database contents to Renderer. */
export interface RecoveryDatabase {
  name: "tasks"|"mail"|"knowledge"|"planning"|"calendar";
  bytes:number;
  userVersion:number;
  sha256Verified:boolean;
}
export interface RecoveryPreview {
  reviewId:string;
  expiresAt:string;
  createdAt:string;
  databases:RecoveryDatabase[];
  legacyManifest:boolean;
  originals?:Array<{name:string;bytes:number}>;
  /** Honest list of missing DBs and intentionally excluded data. */
  missing:string[];
}
export interface RecoveryResult {
  directory:string;
  databases:string[];
  /** Restored into an entirely new, not-yet-opened profile, never live userData. */
  isolated:true;
  originals?:number;
}
export interface RecoveryConfirmation {
  reviewId:string;
  confirmation:"RESTORE_TO_NEW_PROFILE";
}
export function parseRecoveryConfirmation(value:unknown):RecoveryConfirmation {
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid recovery request");
  const v=value as Record<string,unknown>;
  if(Object.keys(v).sort().join(",")!=="confirmation,reviewId"||
    v.confirmation!=="RESTORE_TO_NEW_PROFILE"||
    typeof v.reviewId!=="string"||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v.reviewId))
      throw Error("Recovery requires a valid one-time approval");
  return {reviewId:v.reviewId,confirmation:v.confirmation};
}

export const MAX_RECOVERY_TASK_PREVIEW=200;
export const MAX_RECOVERY_TASK_SELECTION=20;
export type RecoveryTaskRow={id:string;title:string;description:string;dueDate:string|null;dueMinute?:number;priority:TaskPriority;status:TaskStatus};
export type RecoveryTaskPreview={rows:RecoveryTaskRow[];truncated:boolean};
export type RecoveryTaskSelection={reviewId:string;ids:string[]};
export function parseRecoveryTaskSelection(raw:unknown):RecoveryTaskSelection{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("无效的任务恢复选择。");
  const v=raw as Record<string,unknown>;
  if(Object.keys(v).sort().join(",")!=="ids,reviewId"||!Array.isArray(v.ids)||
    v.ids.length<1||v.ids.length>MAX_RECOVERY_TASK_SELECTION)throw Error("请选择 1–20 条已预览的个人任务。");
  const ids=v.ids.map(parseTaskId);
  if(new Set(ids).size!==ids.length)throw Error("任务选择不可重复。");
  return {reviewId:parseRecoveryConfirmation({reviewId:v.reviewId,confirmation:"RESTORE_TO_NEW_PROFILE"}).reviewId,ids};
}
