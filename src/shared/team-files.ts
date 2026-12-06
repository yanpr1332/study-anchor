import {validateTaskAttachmentName,taskAttachmentExtension} from "./task-attachment-model";
export const TEAM_FILE_MAX_BYTES=2*1024*1024;
export const TEAM_FILE_EXTENSIONS=["pdf","txt","md","webp","png","jpg","jpeg","docx","pptx","xlsx"] as const;
export type TeamFileAudience="team"|"owner";
export interface TeamFileChoice {id:string;filename:string;bytes:number;folder:string|null;audience:TeamFileAudience;}
export interface TeamFileItem extends TeamFileChoice {
  uploaderId:string|null;sha256:string;createdAt:string;mayWithdraw:boolean;
}
export type TeamFilesResult={kind:"ready";items:TeamFileItem[]}|{kind:"unavailable"|"full"|"unknown"};
export function teamFileName(value:unknown):string{
  if(typeof value!=="string"||value.length>120||
    !TEAM_FILE_EXTENSIONS.some(ext=>ext===taskAttachmentExtension(value)))
    throw Error("不支持此小组文件类型或文件名。");
  validateTaskAttachmentName(value);
  return value;
}
export function teamFileAudience(value:unknown):TeamFileAudience{
  if(value==="team"||value==="owner")return value;
  throw Error("请选择共享范围。");
}
export function teamFileFolder(value:unknown):string|null{
  if(value===null)return null;
  if(typeof value!=="string"||value.length>60||!value||value!==value.trim()||
    value==="."||value===".."||/[\x00-\x1f\x7f\/\\]/.test(value))throw Error("无效的分组目录名称。");
  return value;
}
