export type NotionColumn={id:string;name:string;type:"title"|"rich_text"|"date"};
export type NotionMapping={title:string;description?:string;dueDate?:string};
export type NotionTaskDraft={id:string;title:string;description:string;dueDate:string|null};
export type NotionPreview=
  | {kind:"note";id:string;title:string;text:string;skippedBlocks:number}
  | {kind:"tasks";id:string;title:string;rows:NotionTaskDraft[];skippedRows:number};
export type NotionCommitResult={created:number;skipped:number};
export interface NotionBridge {
  status():Promise<{connected:boolean}>;
  connect(token:string):Promise<{connected:boolean}>;
  disconnect():Promise<{connected:boolean}>;
  columns(sourceId:string):Promise<NotionColumn[]>;
  preview(input:{kind:"note";sourceId:string}|{kind:"tasks";sourceId:string;mapping:NotionMapping}):Promise<NotionPreview>;
  commit(id:string,rows?:string[]):Promise<NotionCommitResult>;
  cancel():Promise<void>;
}
