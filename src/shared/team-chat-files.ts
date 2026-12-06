import type {SharedMessage} from "./cloud-model";
export interface ChatFileMessageDraft {id:string;fileId:string;body:string;}
export interface ChatFileReference {messageId:string;fileId:string;filename:string;bytes:number;sha256:string;}
export type ChatFilesResult={kind:"ready";items:ChatFileReference[]}|{kind:"unavailable"};
export type ChatFileSendResult={kind:"sent";message:SharedMessage}|{kind:"unknown"|"unavailable"};
export const CHAT_FILE_FALLBACK_TEXT="分享了一个小组文件。";
