export type KnowledgeShareKind="document"|"node";
export type KnowledgeShareAudience="all"|"owner"|"member";
export interface KnowledgeShareSelection {
  sourceKind:KnowledgeShareKind;
  sourceId:string;
  audience:KnowledgeShareAudience;
}
export interface KnowledgeShareText {
  sourceKind:KnowledgeShareKind;
  audience:KnowledgeShareAudience;
  title:string;
  excerpt:string;
}
export interface KnowledgeSharePreview extends KnowledgeShareText {digest:string;truncated:boolean;}
export interface WorkspaceKnowledgeShare extends KnowledgeShareText {
  id:string;
  authorId:string;
  createdAt:string;
}
export type TeamKnowledgeRequest={kind:"list"}|{kind:"withdraw";id:string}|
  ({kind:"share";id:string;digest:string}&KnowledgeShareSelection);
export type TeamKnowledgeResult={kind:"ready";accountId:string;items:WorkspaceKnowledgeShare[]}|
  {kind:"unknown"|"unavailable"};
export const TEAM_KNOWLEDGE_TITLE_LIMIT=180;
export const TEAM_KNOWLEDGE_TEXT_LIMIT=8000;
export function knowledgeShareKind(value:unknown):KnowledgeShareKind{
  if(value==="document"||value==="node")return value;
  throw Error("Invalid knowledge share source type");
}
export function knowledgeShareAudience(value:unknown):KnowledgeShareAudience{
  if(value==="all"||value==="owner"||value==="member")return value;
  throw Error("Invalid knowledge share audience");
}

export interface WorkspaceKnowledgeEditing extends WorkspaceKnowledgeShare {
  revision:number;
  audienceCanEdit:boolean;
  mayEdit:boolean;
  mayManageAccess:boolean;
}
export type TeamKnowledgeEditRequest={kind:"list"}|
  {kind:"set-access";id:string;revision:number;editable:boolean}|
  {kind:"edit";id:string;revision:number;title:string;excerpt:string};
export type TeamKnowledgeEditResult={kind:"ready"|"conflict";accountId:string;items:WorkspaceKnowledgeEditing[]}|
  {kind:"unavailable"|"unknown"};
