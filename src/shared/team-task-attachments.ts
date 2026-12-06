export interface TeamTaskAttachment {id:string;fileId:string;filename:string;bytes:number;sha256:string;}
export interface TeamTaskFileOption {fileId:string;filename:string;folder:string|null;}
export type TeamTaskAttachmentRequest={kind:"list"|"options"}|{kind:"attach";id:string;fileId:string}|
  {kind:"detach";id:string};
export type TeamTaskAttachmentResult={kind:"ready";editable:boolean;items:TeamTaskAttachment[];options:TeamTaskFileOption[]}|
  {kind:"unavailable"|"unknown"};
