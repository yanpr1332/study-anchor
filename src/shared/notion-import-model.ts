export type NotionColumn={id:string;name:string;type:"title"|"rich_text"|"date"};
export type NotionMapping={title:string;description?:string;dueDate?:string};
export type NotionTaskDraft={id:string;title:string;description:string;dueDate:string|null};
export type NotionTaskFields=Omit<NotionTaskDraft,"id">;
export type NotionTaskPlan=
  | {action:"create"|"unchanged"|"protected"|"removed"}
  | {action:"update";before:NotionTaskFields};
export type NotionNotePlan=
  | {action:"create"|"unchanged"|"protected"|"removed"}
  | {action:"update";before:{title:string;text:string;revision:number}};
export type NotionPreview=
  | {kind:"note";id:string;title:string;text:string;skippedBlocks:number;plan?:NotionNotePlan}
  | {kind:"tasks";id:string;title:string;rows:(NotionTaskDraft&{plan?:NotionTaskPlan})[];skippedRows:number};
export type NotionCommitResult={created:number;skipped:number;updated?:number};
export const NOTION_ACCESS_ERRORS=["credential","source","throttled","network","provider"] as const;
export type NotionAccessError=typeof NOTION_ACCESS_ERRORS[number];
export type NotionConnectionStatus=
  | {connected:false}
  | {connected:true;lastSuccessfulSyncAt:string|null;lastAccessError:NotionAccessError|null};
export interface NotionBridge {
  status():Promise<NotionConnectionStatus>;
  connect(token:string):Promise<{connected:boolean}>;
  disconnect():Promise<{connected:boolean}>;
  columns(sourceId:string):Promise<NotionColumn[]>;
  preview(input:{kind:"note";sourceId:string}|{kind:"tasks";sourceId:string;mapping:NotionMapping}):Promise<NotionPreview>;
  commit(id:string,rows?:string[]):Promise<NotionCommitResult>;
  cancel():Promise<void>;
}
