/** Test-project-only Supabase/PostgREST boundary. Never use a service_role key. */
export interface CloudProjectConfig { projectUrl:string; publishableKey:string; }
export interface CloudCredentials { email:string; password:string; }
export interface CloudSessionStatus {
  configured:boolean;
  authenticated:boolean;
  userId:string|null;
  email:string|null;
}
export interface SharedWorkspace { id:string; name:string; created_at:string; }
export interface SharedMember {
  workspace_id:string; user_id:string; role:"owner"|"member";
  display_name:string; joined_at:string;
}
export interface SharedMessage {
  id:string;workspace_id:string;author_id:string;body:string;created_at:string;
}
export interface SharedTask {
  id:string;workspace_id:string;created_by:string;title:string;
  due_date:string|null;assigned_to:string|null;completed:boolean;
  created_at:string;updated_at:string;
  review?:SharedTaskReview;
  participantIds?:string[];
}
/** Main emits *only* a scoped refresh hint, never a Realtime row or JWT. */
export interface WorkspaceLiveUpdate {
  workspaceId:string;
  phase:"connecting"|"live"|"fallback"|"revoked"|"stopped";
  hint:boolean;
}
export interface SharedWorkspaceSnapshot {
  workspaceId:string;
  members:SharedMember[];
  messages:SharedMessage[];
  tasks:SharedTask[];
  /** Optional 003B journal support: missing migration safely falls back to 003A. */
  history?:import("./workspace-history-contract").WorkspaceHistoryStatus;
}

/** Claimed means an exact current-user result row was actually acknowledged. */
export type SharedTaskLeadRequest={
  taskId:string;expectedAssignee:string|null;expectedUpdated:string;expectedRevision:number|null;assignee:string|null;
};
export type SharedTaskLeadResult={status:"updated"|"stale"|"locked"|"unavailable"|"unknown"};

export function parseSharedTaskLeadRequest(input:unknown):SharedTaskLeadRequest{
  if(!input||typeof input!=="object"||Array.isArray(input)||
    Object.keys(input).sort().join(",")!=="assignee,expectedAssignee,expectedRevision,expectedUpdated,taskId")
    throw Error("Invalid task reassignment");
  const r=input as Record<string,unknown>;
  if(typeof r.expectedUpdated!=="string"||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(r.expectedUpdated)||
    !Number.isFinite(Date.parse(r.expectedUpdated)))throw Error("Invalid task snapshot timestamp");
  if(r.expectedRevision!==null&&
    (typeof r.expectedRevision!=="number"||!Number.isInteger(r.expectedRevision)||r.expectedRevision<0||r.expectedRevision>2147483647))
    throw Error("Invalid task review revision");
  const uuid=(v:unknown)=>v===null?null:requireUuid(v).toLowerCase();
  return {taskId:requireUuid(r.taskId).toLowerCase(),assignee:uuid(r.assignee),
    expectedAssignee:uuid(r.expectedAssignee),expectedUpdated:r.expectedUpdated,expectedRevision:r.expectedRevision};
}

export type SharedTaskClaimResult={status:"claimed"|"unavailable"|"unknown"};
export type SharedTaskReviewState="ready"|"submitted"|"returned"|"approved";
/** A current-user reference, never a copied personal task. */
export interface MySharedTaskReference {
  id:string;workspaceId:string;workspaceName:string;title:string;dueDate:string|null;
  completed:boolean;reviewState:SharedTaskReviewState|null;role?:"primary"|"participant";
}
export interface MySharedTaskPreview {accountId:string;items:MySharedTaskReference[];hasMore:boolean;}

export interface SharedTaskReview {
  task_id:string;workspace_id:string;reviewer_id:string;state:SharedTaskReviewState;revision:number;
}
export type SharedTaskReviewAction="submit"|"approve"|"return";
export interface SharedTaskReviewEvent {
  task_id:string;workspace_id:string;revision:number;action:SharedTaskReviewAction;
  actor_id:string;note:string;created_at:string;
}
export type SharedTaskReviewRequest=
  {kind:"history";before?:number}|{kind:"transition";action:SharedTaskReviewAction;revision:number;note:string};
export type SharedTaskReviewResult=
  {kind:"history";events:SharedTaskReviewEvent[]}|{kind:"transition";revision:number};
export interface SharedTaskComment {
  id:string;workspace_id:string;task_id:string;author_id:string;body:string;created_at:string;
}
export interface SharedTaskCommentCursor {id:string;createdAt:string;}
export type SharedTaskCommentRequest=
  {kind:"list";before?:SharedTaskCommentCursor}|{kind:"post";id:string;body:string};
export type SharedTaskCommentResult=
  {kind:"list";comments:SharedTaskComment[];next:SharedTaskCommentCursor|null}|
  {kind:"posted";comment:SharedTaskComment}|{kind:"unavailable"}|{kind:"unknown"};
export interface SharedChecklistItem {id:string;title:string;done:boolean;revision:number;}
export type SharedChecklistRequest={kind:"list"}|{kind:"add";id:string;title:string}|
  {kind:"set";id:string;done:boolean;revision:number}|{kind:"remove";id:string;revision:number};
export type SharedChecklistResult={kind:"ready";editable:boolean;items:SharedChecklistItem[]}|
  {kind:"unavailable"}|{kind:"unknown"};
export interface SharedMilestone {id:string;title:string;dueDate:string;completed:boolean;revision:number;}
export type SharedMilestoneRequest={kind:"list"}|{kind:"add";id:string;title:string;dueDate:string}|
  {kind:"set";id:string;completed:boolean;revision:number};
export type SharedMilestoneResult={kind:"ready";editable:boolean;items:SharedMilestone[]}|
  {kind:"unavailable"}|{kind:"unknown"};
export interface TeamAvailabilitySlot {id:string;userId:string;startsAt:string;endsAt:string;}
export type TeamAvailabilityRequest={kind:"list"}|{kind:"share";id:string;startsAt:string;endsAt:string}|
  {kind:"withdraw";id:string};
export type TeamAvailabilityResult={kind:"ready";accountId:string;items:TeamAvailabilitySlot[]}|
  {kind:"unavailable"}|{kind:"unknown"};
export type SharedTaskParticipantsResult={kind:"ready";participantIds:string[]}|
  {kind:"unavailable"}|{kind:"unknown"};
export function isSharedTaskForUser(task:SharedTask,userId:string|null):boolean{
  return userId!==null&&(task.assigned_to===userId||(task.participantIds?.includes(userId)??false));
}
export interface SharedTaskInput {
  title:string;dueDate?:string|null;assignedTo?:string|null;reviewRequired?:boolean;
}
export const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUuid(input:unknown):string {
  if(typeof input!=="string" || !UUID_RE.test(input)) throw Error("Invalid cloud identifier");
  return input;
}
export function requireDisplayName(input:unknown):string {
  if(typeof input!=="string" || !input.trim() || input.trim().length>60)
    throw Error("Display name must have 1–60 characters");
  return input.trim();
}
export function requireWorkspaceName(input:unknown):string {
  if(typeof input!=="string" || !input.trim() || input.trim().length>120)
    throw Error("Workspace name must have 1–120 characters");
  return input.trim();
}
export function requireCloudMessage(input:unknown):string {
  if(typeof input!=="string" || !input.trim() || input.length>2000)
    throw Error("Message must have 1–2000 characters");
  return input.trim();
}
export type SharedTextDraft = {id:string;body:string};
export type SharedTextSendResult =
  | {kind:"sent";message:SharedMessage}
  | {kind:"unknown"|"unavailable"};

export function parseSharedTextDraft(input:unknown):SharedTextDraft{
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).sort().join(",")!=="body,id")
    throw Error("Invalid text message draft");
  const {id,body}=input as Record<string,unknown>;
  return {id:requireUuid(id).toLowerCase(),body:requireCloudMessage(body)};
}

export function requireInvite(input:unknown):string {
  if(typeof input!=="string" || !/^[0-9a-f]{48}$/.test(input))
    throw Error("Invalid workspace invitation");
  return input;
}
export function requireCloudCredentials(input:unknown):CloudCredentials {
  if(!input || typeof input!=="object" || Array.isArray(input))
    throw Error("Invalid account input");
  const x=input as Record<string,unknown>;
  if(Object.keys(x).some(k=>!["email","password"].includes(k)))
    throw Error("Unexpected account field");
  if(typeof x.email!=="string" || x.email.length>254 ||
     !/^[^\s@<>]+@[^\s@<>]+\.[A-Za-z]{2,63}$/.test(x.email))
    throw Error("Invalid account email");
  if(typeof x.password!=="string" || x.password.length<8 || x.password.length>256)
    throw Error("Password must contain 8–256 characters");
  return {email:x.email.trim().toLowerCase(),password:x.password};
}
export function parseCloudTask(input:unknown):SharedTaskInput {
  if(!input || typeof input!=="object" || Array.isArray(input)) throw Error("Invalid shared task");
  const value=input as Record<string,unknown>;
  if(Object.keys(value).some(key=>!["title","dueDate","assignedTo","reviewRequired"].includes(key)))
    throw Error("Unexpected shared task field");
  const title=requireWorkspaceName(value.title);
  const dueDate=value.dueDate===undefined ? null : value.dueDate;
  if(dueDate!==null &&
     (typeof dueDate!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
      !Number.isFinite(Date.parse(dueDate+"T00:00:00Z")) ||
      new Date(dueDate+"T00:00:00Z").toISOString().slice(0,10)!==dueDate))
    throw Error("Invalid shared due date");
  const assignedTo=value.assignedTo===undefined || value.assignedTo===null
    ? null : requireUuid(value.assignedTo);
  if(value.reviewRequired!==undefined&&typeof value.reviewRequired!=="boolean")
    throw Error("Invalid shared task review option");
  return {title,dueDate:dueDate as string|null,assignedTo,
    ...(value.reviewRequired===true?{reviewRequired:true}:{})};
}

/** Never allow a privileged service key into the desktop client. */
export function validateCloudProject(input:unknown):CloudProjectConfig {
  if(!input || typeof input!=="object" || Array.isArray(input))throw Error("Invalid cloud config");
  const value=input as Record<string,unknown>;
  if(Object.keys(value).some(k=>!["projectUrl","publishableKey"].includes(k)))
    throw Error("Unexpected cloud config field");
  if(typeof value.projectUrl!=="string" || value.projectUrl.length>500)
    throw Error("Cloud project URL is required");
  let url:URL;
  try {url=new URL(value.projectUrl);} catch {throw Error("Invalid cloud project URL");}
  if(url.protocol!=="https:" || !/^[a-z0-9-]+\.supabase\.co$/i.test(url.hostname) ||
     url.username || url.password || url.port || url.pathname!=="/" ||
     url.search || url.hash) throw Error("Only standard public Supabase HTTPS project URLs are accepted");
  if(typeof value.publishableKey!=="string" || value.publishableKey.length>4096 ||
     value.publishableKey.startsWith("sb_secret_"))throw Error("Secret keys are prohibited");
  const key=value.publishableKey;
  if(!/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key)){
    const parts=key.split(".");
    if(parts.length!==3)throw Error("Expected a Supabase publishable or legacy anon key");
    try {
      const payload=JSON.parse(atob(parts[1].replace(/-/g,"+").replace(/_/g,"/")));
      if(payload.role!=="anon")throw Error("Only anon keys are permitted");
    } catch {throw Error("Only anon keys are permitted");}
  }
  return {projectUrl:url.origin,publishableKey:key};
}
