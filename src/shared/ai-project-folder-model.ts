export interface AIProjectFolderFile {id:string;name:string;bytes:number}
export interface AIProjectFolderView {label:string;expiresAt:string;files:AIProjectFolderFile[]}
export interface AIProjectFolderExcerpt {name:string;text:string;truncated:boolean}
export interface AIProjectFolderBridge {
  status(projectId:string):Promise<AIProjectFolderView|null>;
  choose(projectId:string):Promise<AIProjectFolderView|null>;
  read(projectId:string,fileId:string):Promise<AIProjectFolderExcerpt>;
  revoke(projectId:string):Promise<void>;
}
