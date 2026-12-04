import {parseTaskId} from "./local-model";

export const TASK_ATTACHMENT_EXTENSIONS=["pdf","png","jpg","jpeg","webp","txt","md","docx","xlsx","pptx"] as const;
export const MAX_TASK_ATTACHMENT_BYTES=10*1024*1024;
export const MAX_TASK_ATTACHMENTS=10;
export const MAX_PROFILE_ATTACHMENT_BYTES=128*1024*1024;
export const MAX_PROFILE_ATTACHMENTS=1000;

export const TASK_ATTACHMENT_ERRORS={
  file:"请选择支持的普通文件（1 字节至 10 MiB），不支持符号链接。",
  changed:"所选文件在读取时发生变化，请重新选择。",
  full:"附件已达上限：每个任务 10 份，每个资料库 1000 份、合计 128 MiB。",
  task:"这个任务已隐藏或不存在。",
  missing:"附件已删除或不属于此任务。",
  extension:"副本必须保留附件原来的扩展名。",
  exists:"保存位置已有同名文件，请换一个名称。",
} as const;

export interface TaskAttachment {
  id:string;
  name:string;
  bytes:number;
  addedAt:string;
}

export interface TaskAttachmentRef {
  taskId:string;
  id:string;
}

export function parseTaskAttachmentRef(raw:unknown):TaskAttachmentRef{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid task attachment");
  const ref=raw as Record<string,unknown>;
  if(Object.keys(ref).sort().join(",")!=="id,taskId")throw Error("Invalid task attachment");
  return {taskId:parseTaskId(ref.taskId),id:parseTaskId(ref.id)};
}

export function taskAttachmentExtension(name:string):string{
  return name.slice(name.lastIndexOf(".")+1).toLowerCase();
}

export function validateTaskAttachmentName(name:string):void{
  if(!name||name.length>160||name.lastIndexOf(".")<1||/^[. ]|[. ]$/.test(name)||
     /[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)||
     /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\s*\./i.test(name)||
     !TASK_ATTACHMENT_EXTENSIONS.some(ext=>ext===taskAttachmentExtension(name)))
    throw Error(TASK_ATTACHMENT_ERRORS.file);
}
