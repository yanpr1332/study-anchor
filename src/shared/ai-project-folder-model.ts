export type AIProjectLocalSource = "folder"|"folder-scoped"|"git";
export interface AIProjectFolderFile {id:string;name:string;bytes:number}
export interface AIProjectFolderView {
  source?:AIProjectLocalSource;label:string;expiresAt:string;files:AIProjectFolderFile[];
  directories?:string[];
}
export interface AIProjectFolderExcerpt {name:string;text:string;truncated:boolean}
export interface AIProjectFolderBridge {
  status(projectId:string):Promise<AIProjectFolderView|null>;
  choose(projectId:string,source?:AIProjectLocalSource):Promise<AIProjectFolderView|null>;
  read(projectId:string,fileId:string):Promise<AIProjectFolderExcerpt>;
  revoke(projectId:string):Promise<void>;
}

import type {AIAnswer,AIPreview} from "./ai-model";
export const AI_FOLDER_MAX_SELECTED_CHARS=2_000;
export const AI_FOLDER_MAX_QUESTION_CHARS=500;
export interface AIFolderQuestionInput {
  projectId:string;fileId:string;start:number;end:number;question:string;allowSendOnce:true;
}
export interface AIFolderQuestionAnswer {
  status:"answered"|"insufficient_evidence";
  answer:string;
  source:{name:string;start:number;end:number;quote:string}|null;
  providerModel:string;
  usage:AIAnswer["usage"];
}
export interface AIFolderQuestionBridge {
  prepare(input:AIFolderQuestionInput):Promise<AIPreview>;
  confirm(projectId:string,approvalId:string):Promise<AIFolderQuestionAnswer|null>;
  cancel(projectId:string):Promise<void>;
}
