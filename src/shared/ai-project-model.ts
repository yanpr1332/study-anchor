export const AI_PROJECT_SOURCE_TYPES=["task","knowledge-document","canvas-assignment","mail-header","mail-body","manual-calendar-event"] as const;
export type AIProjectSourceType=(typeof AI_PROJECT_SOURCE_TYPES)[number];
export function isAIProjectSourceType(value:unknown):value is AIProjectSourceType{
  return AI_PROJECT_SOURCE_TYPES.some(type=>type===value);
}
export type AIProjectAction=
  "planning.propose"|"knowledge.answer"|"context.analyze"|"task.write"|"calendar.write"|"mail.send"|"file.write"|"external.tool";
export type AIProjectGrantLifetime="session";
export type AIProjectDestination="local"|"configured-model";
export type AIProjectAuditKind=
  "project.created"|"project.renamed"|"project.archived"|
  "source.grant.updated"|"source.grant.revoked"|
  "action.grant.updated"|"source.access"|"action.access"|"context.once";
export interface AIProject{
  id:string;name:string;purpose:string;createdAt:string;updatedAt:string;
  archivedAt:string|null;
}
export interface AIProjectSourceGrant{
  lifetime?:AIProjectGrantLifetime;
  projectId:string;sourceType:AIProjectSourceType;sourceId:string;
  canReadLocal:boolean;canSendRemote:boolean;expiresAt:string|null;
  createdAt:string;updatedAt:string;revokedAt:string|null;
}
export interface AIProjectActionGrant{
  lifetime?:AIProjectGrantLifetime;
  projectId:string;action:AIProjectAction;enabled:boolean;
  expiresAt:string|null;updatedAt:string;available:boolean;
}
export interface AIProjectAuditEvent{
  id:string;projectId:string;kind:AIProjectAuditKind;
  sourceType:AIProjectSourceType|null;sourceId:string|null;
  action:AIProjectAction|null;destination:AIProjectDestination|null;
  result:"recorded"|"allowed"|"denied";occurredAt:string;
}
export interface AIProjectCreateInput{name:string;purpose:string;}
export interface AIProjectRenameInput{id:string;name:string;purpose:string;}
export interface AIProjectSourceGrantInput{
  lifetime?:AIProjectGrantLifetime;
  projectId:string;sourceType:AIProjectSourceType;sourceId:string;
  canReadLocal:boolean;canSendRemote:boolean;expiresAt:string|null;
}
export interface AIProjectSourceRevokeInput{
  projectId:string;sourceType:AIProjectSourceType;sourceId:string;
}
export interface AIProjectActionGrantInput{
  lifetime?:AIProjectGrantLifetime;
  projectId:string;action:AIProjectAction;enabled:boolean;expiresAt:string|null;
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTIONS:readonly AIProjectAction[]=[
  "planning.propose","knowledge.answer","context.analyze","task.write","calendar.write","mail.send","file.write","external.tool",
];
function record(raw:unknown):Record<string,unknown>{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid AI project request");
  return raw as Record<string,unknown>;
}
function exact(x:Record<string,unknown>,keys:string[]):void{
  if(Object.keys(x).sort().join(",")!==[...keys].sort().join(","))
    throw Error("Unexpected AI project request fields");
}
function uuid(value:unknown,label:string):string{
  if(typeof value!=="string"||!UUID.test(value))throw Error("Invalid "+label);
  return value.toLowerCase();
}
function text(value:unknown,label:string,max:number,required:boolean):string{
  if(typeof value!=="string"||value.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
    throw Error("Invalid "+label);
  const normalized=value.trim();
  if(required&&!normalized)throw Error("Invalid "+label);
  return normalized;
}
function expiry(value:unknown):string|null{
  if(value===null)return null;
  if(typeof value!=="string"||value.length>32)throw Error("Invalid permission expiry");
  const date=new Date(value);
  if(!Number.isFinite(date.getTime())||date.toISOString()!==value)
    throw Error("Permission expiry must be a canonical UTC ISO timestamp");
  return value;
}
function grantLifetime(x:Record<string,unknown>):{lifetime?:AIProjectGrantLifetime}{
  if(!Object.hasOwn(x,"lifetime"))return {};
  if(x.lifetime!=="session"||x.expiresAt!==null||x.enabled===false)
    throw Error("Session permission must be enabled with no persistent expiration");
  return {lifetime:"session"};
}
export function parseAIProjectId(raw:unknown):string{return uuid(raw,"project ID");}
export function parseAIProjectCreate(raw:unknown):AIProjectCreateInput{
  const x=record(raw);exact(x,["name","purpose"]);
  return {name:text(x.name,"project name",80,true),purpose:text(x.purpose,"project purpose",300,false)};
}
export function parseAIProjectRename(raw:unknown):AIProjectRenameInput{
  const x=record(raw);exact(x,["id","name","purpose"]);
  return {id:uuid(x.id,"project ID"),name:text(x.name,"project name",80,true),
    purpose:text(x.purpose,"project purpose",300,false)};
}
export function parseAIProjectSourceGrant(raw:unknown):AIProjectSourceGrantInput{
  const x=record(raw);exact(x,["projectId","sourceType","sourceId","canReadLocal","canSendRemote","expiresAt",...(Object.hasOwn(x,"lifetime")?["lifetime"]:[])]);
  if(!isAIProjectSourceType(x.sourceType)||
    typeof x.canReadLocal!=="boolean"||typeof x.canSendRemote!=="boolean"||
    (!x.canReadLocal&&x.canSendRemote))
    throw Error("Invalid AI project source permissions");
  if(!x.canReadLocal&&!x.canSendRemote)throw Error("Revoke a source grant instead of saving an empty grant");
  const sourceType=x.sourceType;
  return {projectId:uuid(x.projectId,"project ID"),sourceType,
    sourceId:uuid(x.sourceId,"source ID"),
    canReadLocal:x.canReadLocal,canSendRemote:x.canSendRemote,expiresAt:expiry(x.expiresAt),...grantLifetime(x)};
}
export function parseAIProjectSourceRevoke(raw:unknown):AIProjectSourceRevokeInput{
  const x=record(raw);exact(x,["projectId","sourceType","sourceId"]);
  if(!isAIProjectSourceType(x.sourceType))
    throw Error("Unsupported AI project source");
  const sourceType=x.sourceType;
  return {projectId:uuid(x.projectId,"project ID"),sourceType,
    sourceId:uuid(x.sourceId,"source ID")};
}
export function parseAIProjectActionGrant(raw:unknown):AIProjectActionGrantInput{
  const x=record(raw);exact(x,["projectId","action","enabled","expiresAt",...(Object.hasOwn(x,"lifetime")?["lifetime"]:[])]);
  if(typeof x.action!=="string"||!ACTIONS.includes(x.action as AIProjectAction)||
    typeof x.enabled!=="boolean")throw Error("Invalid AI project action permission");
  return {projectId:uuid(x.projectId,"project ID"),action:x.action as AIProjectAction,
    enabled:x.enabled,expiresAt:expiry(x.expiresAt),...grantLifetime(x)};
}
export const AI_PROJECT_ACTIONS=ACTIONS;
export const AI_PROJECT_IMPLEMENTED_ACTIONS:readonly AIProjectAction[]=["planning.propose","knowledge.answer","context.analyze"];
