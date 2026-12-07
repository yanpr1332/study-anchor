import {
  teamFileName,teamFileFolder,teamFileAudience,TEAM_FILE_MAX_BYTES,
  type TeamFileChoice,type TeamFilesResult,type TeamFileItem,
} from "../../shared/team-files";
import type {TeamTaskAttachment,TeamTaskFileOption,TeamTaskAttachmentResult} from "../../shared/team-task-attachments";
import {
  COLLECTION_MIN_ENTRIES,COLLECTION_MAX_ENTRIES,COLLECTION_MAX_ACTIVE,COLLECTION_TITLE_LIMIT,COLLECTION_EXCERPT_LIMIT,
  type CollectionText,type CollectionResult,type TeamKnowledgeCollection,type CollectionEntry,
} from "../../shared/team-knowledge-collections";
import type {ChatFileSendResult,ChatFilesResult,ChatFileReference} from "../../shared/team-chat-files";
import {decodeTeamFile,teamFileDigest} from "../team-file-io";
import {
  knowledgeShareKind,knowledgeShareAudience,TEAM_KNOWLEDGE_TEXT_LIMIT,TEAM_KNOWLEDGE_TITLE_LIMIT,
  type KnowledgeShareText,type TeamKnowledgeResult,type WorkspaceKnowledgeShare,
  type TeamKnowledgeEditResult,type WorkspaceKnowledgeEditing,
} from "../../shared/team-knowledge";
import {
  requireCloudCredentials, requireCloudMessage, requireDisplayName, parseSharedTextDraft, type SharedTextSendResult,
  requireInvite, requireUuid, requireWorkspaceName, parseCloudTask,
  validateCloudProject,
  type CloudSessionStatus, type SharedMember, type SharedMessage,
  type SharedTask, type SharedTaskClaimResult, type SharedTaskReview, parseSharedTaskLeadRequest, type SharedTaskLeadResult,
  type SharedTaskReviewEvent, type SharedTaskReviewResult, type MySharedTaskPreview,
  type SharedTaskComment, type SharedTaskCommentCursor, type SharedTaskCommentResult, type SharedChecklistResult, type SharedChecklistItem, type SharedMilestone, type SharedMilestoneResult, type TeamAvailabilityResult, type TeamAvailabilitySlot, type SharedTaskParticipantsResult, type SharedWorkspace, type CloudProjectConfig, type SharedWorkspaceSnapshot,
} from "../../shared/cloud-model";
import {workspaceCursor} from "../../shared/workspace-history-contract";
import {
  parsePersonalFileList,parsePersonalFilePayload,parsePersonalFileResult,
  requireFileHash,requireFileSize,requireFileVersion,requirePersonalFileName,
  type RemotePersonalFile,type PersonalFilePayload,type PersonalFileApplyResult,
} from "../../shared/personal-file-sync";
import {
  parsePersonalSyncOperation, parsePersonalSyncPullPage, parseSyncOperationResult,
  parsePersonalSyncDeviceInspection, parsePersonalSyncReceiptLookup,
  type PersonalSyncPullPage, type PersonalSyncOperation, type SyncOperationResult,
  type PersonalSyncDeviceInspection, type PersonalSyncReceiptLookup,
} from "../../shared/personal-sync-contract";

type Fetcher=(input:string,init:RequestInit)=>Promise<Response>;
interface AuthPayload{
  access_token?:unknown;refresh_token?:unknown;expires_in?:unknown;
  user?:{id?:unknown;email?:unknown};
}
interface Session{
  accessToken:string;refreshToken:string;expiresAt:number;
  userId:string;email:string;
}
const REQUEST_TIMEOUT_MS=15_000;
const MAX_JSON_BYTES=512_000;

/**
 * A candidate Supabase PoC. ALL cloud data calls use the signed-in user's JWT,
 * never a service-role key. RLS in the SQL migration is authoritative.
 * Credentials and session tokens stay in Electron Main memory, not Renderer.
 */
export class SharedCloudClient {
  private project:CloudProjectConfig|null=null;
  private session:Session|null=null;
  private refreshJob:Promise<void>|null=null;
  /** Revokes authority of every in-flight auth/REST response on account or project change. */
  private authEpoch=0;

  constructor(private readonly fetcher:Fetcher=(url,init)=>fetch(url,init)){}

  configure(input:unknown):CloudSessionStatus {
    const next=validateCloudProject(input);
    this.authEpoch++;
    this.project=next;
    this.session=null;
    this.refreshJob=null;
    return this.status();
  }

  status():CloudSessionStatus {
    return {configured:this.project!==null,authenticated:this.session!==null,
      userId:this.session?.userId??null,email:this.session?.email??null};
  }

  signOut():void {
    // Volatile credentials: no durable tokens, no silent cross-device login.
    this.authEpoch++;
    this.session=null;
    this.refreshJob=null;
  }

  private async call(path:string,method:"GET"|"POST"|"PATCH",
    body?:unknown,headers:Record<string,string>={},useUser=true,
    maxResponseBytes=MAX_JSON_BYTES):Promise<unknown>{
    if(!this.project)throw Error("Configure a Supabase test project first");
    const base=this.project;
    const epoch=this.authEpoch;
    if(useUser) await this.requireSession();
    if(this.authEpoch!==epoch||this.project!==base)
      throw Error("Cloud account or project changed during request");
    const token=useUser ? this.session!.accessToken : base.publishableKey;
    let response:Response;
    try {
      response=await this.fetcher(`${base.projectUrl}/${path}`,{
        method,
        headers:{
          apikey:base.publishableKey,
          Authorization:`Bearer ${token}`,
          Accept:"application/json",
          ...(body===undefined?{}:{"Content-Type":"application/json"}),
          ...headers,
        },
        ...(body===undefined?{}:{body:JSON.stringify(body)}),
        redirect:"error",
        signal:AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    }catch{
      if(this.authEpoch!==epoch||this.project!==base)
        throw Error("Cloud account or project changed during request");
      throw Error("Cloud service is unreachable; check the connection and project URL");
    }
    if(this.authEpoch!==epoch||this.project!==base)
      throw Error("Cloud account or project changed during request");
    if(!response.ok) {
      // Never forward remote error bodies: they may contain private account details.
      if(response.status===401 || response.status===403)
        throw Error("Cloud authorization failed or server-side workspace access was denied");
      throw Error(`Cloud request rejected (HTTP ${response.status})`);
    }
    if(response.status===204)return null;
    const text=await response.text();
    if(this.authEpoch!==epoch||this.project!==base)
      throw Error("Cloud account or project changed during request");
    if(text.length>maxResponseBytes)throw Error("Cloud response exceeds safety limit");
    if(!text)return null;
    try{return JSON.parse(text);}catch{throw Error("Cloud returned malformed JSON");}
  }

  private acceptAuth(input:unknown):void {
    const p=input as AuthPayload|null;
    if(!p || typeof p.access_token!=="string" || typeof p.refresh_token!=="string" ||
       typeof p.expires_in!=="number" || !Number.isFinite(p.expires_in) ||
       !p.user || typeof p.user.id!=="string" ||
       typeof p.user.email!=="string")throw Error("Cloud login response missing a valid session");
    this.session={
      accessToken:p.access_token,refreshToken:p.refresh_token,
      expiresAt:Date.now()+Math.max(60,p.expires_in)*1000,
      userId:requireUuid(p.user.id),email:p.user.email,
    };
  }

  async signUp(input:unknown):Promise<{emailVerificationRequired:true}> {
    const credentials=requireCloudCredentials(input);
    const epoch=++this.authEpoch;
    this.session=null;
    this.refreshJob=null;
    const result=await this.call("auth/v1/signup","POST",credentials,{},false);
    if(epoch!==this.authEpoch)throw Error("Cloud signup cancelled by account change");
    // An account can require email confirmation. Do not assume signup logs in.
    if(result && typeof result==="object" && "access_token" in result &&
       (result as AuthPayload).access_token){
      this.acceptAuth(result);
    }
    return {emailVerificationRequired:true};
  }

  async login(input:unknown):Promise<CloudSessionStatus> {
    const credentials=requireCloudCredentials(input);
    const epoch=++this.authEpoch;
    this.session=null;
    this.refreshJob=null;
    const data=await this.call("auth/v1/token?grant_type=password","POST",credentials,{},false);
    if(epoch!==this.authEpoch)throw Error("Cloud login cancelled by account change");
    this.acceptAuth(data);
    return this.status();
  }

  private async requireSession():Promise<void> {
    if(!this.session)throw Error("Log in to the cloud workspace first");
    if(Date.now()<this.session.expiresAt-60_000)return;
    if(this.refreshJob)return this.refreshJob;
    const oldSession=this.session,epoch=this.authEpoch;
    const refreshToken=oldSession.refreshToken;
    const job=(async()=>{
      const updated=await this.call("auth/v1/token?grant_type=refresh_token","POST",
        {refresh_token:refreshToken},{},false);
      if(this.authEpoch!==epoch||this.session!==oldSession)
        throw Error("Cloud account changed during session refresh");
      // A rotated refresh token must never silently switch to a different
      // account. In that case fail closed and require an explicit new login.
      const subject=(updated as AuthPayload|null)?.user?.id;
      if(typeof subject!=="string"||requireUuid(subject)!==oldSession.userId)
        throw Error("Cloud refresh identity does not match the signed-in user");
      this.acceptAuth(updated);
    })().catch(()=>{
      // Failure of an OLD refresh must never sign out a new account/project.
      if(this.authEpoch===epoch && this.session===oldSession){
        this.authEpoch++;
        this.session=null;
      }
      throw Error("Cloud session expired or account changed; log in again");
    }).finally(()=>{if(this.refreshJob===job)this.refreshJob=null;});
    this.refreshJob=job;
    return job;
  }

  private userId():string {
    if(!this.session)throw Error("Log in to the cloud workspace first");
    return this.session.userId;
  }

  /** Authenticated identity is exposed only to trusted Main-process services. */
  currentUserId():string {
    return this.userId();
  }
  /** Validated public project origin, used only to partition local team cache. */
  currentProjectUrl():string{
    if(!this.project)throw Error("Configure a Supabase test project first");
    return this.project.projectUrl;
  }

  async registerPersonalSyncDevice(deviceIdInput:unknown,labelInput:unknown):Promise<{
    ownerId:string;deviceId:string;createdAt:string;lastSeenAt:string;
  }> {
    const ownerId=this.userId(),deviceId=requireUuid(deviceIdInput);
    const deviceLabel=requireDisplayName(labelInput);
    const result=await this.rpc("ate_personal_sync_register_device",{
      p_device_id:deviceId,p_device_label:deviceLabel,
    });
    if(!result||typeof result!=="object"||Array.isArray(result))
      throw Error("Cloud returned an invalid device registration");
    const row=result as Record<string,unknown>;
    if(Object.keys(row).sort().join(",")!=="createdAt,deviceId,lastSeenAt,ownerId"||
      row.ownerId!==ownerId||row.deviceId!==deviceId||
      typeof row.createdAt!=="string"||typeof row.lastSeenAt!=="string"||
      !Number.isFinite(Date.parse(row.createdAt))||!Number.isFinite(Date.parse(row.lastSeenAt)))
      throw Error("Cloud returned an invalid device registration");
    return {ownerId,deviceId,createdAt:row.createdAt,lastSeenAt:row.lastSeenAt};
  }

  async applyPersonalSyncOperation(input:unknown):Promise<SyncOperationResult> {
    const operation:PersonalSyncOperation=parsePersonalSyncOperation(input);
    const ownerId=this.userId();
    if(operation.actorId!==ownerId||operation.ownerId!==ownerId)
      throw Error("Personal sync operation belongs to another cloud account");
    return parseSyncOperationResult(await this.rpc("ate_personal_sync_apply",{
      p_operation:operation,
    }));
  }

  async pullPersonalSyncChanges(deviceIdInput:unknown,cursorInput:unknown,limit=200):Promise<PersonalSyncPullPage> {
    const deviceId=requireUuid(deviceIdInput);
    if(typeof cursorInput!=="string"||!/^(0|[1-9][0-9]{0,18})$/.test(cursorInput)||
      BigInt(cursorInput)>9223372036854775807n||
      !Number.isSafeInteger(limit)||limit<1||limit>500)
      throw Error("Invalid personal sync pull request");
    this.userId();
    return parsePersonalSyncPullPage(await this.rpc("ate_personal_sync_pull",{
      p_device_id:deviceId,p_cursor:cursorInput,p_limit:limit,
    }));
  }

  async revokePersonalSyncDevice(deviceIdInput:unknown):Promise<boolean> {
    const deviceId=requireUuid(deviceIdInput);
    this.userId();
    const result=await this.rpc("ate_personal_sync_revoke_device",{p_device_id:deviceId});
    if(typeof result!=="boolean")throw Error("Cloud returned an invalid device revocation result");
    return result;
  }

  /** Optional ALPHA-SYNC-002H read-only endpoints. No device registration or mutations. */
  async inspectPersonalSyncDevice(deviceIdInput:unknown):Promise<PersonalSyncDeviceInspection>{
    const deviceId=requireUuid(deviceIdInput);
    this.userId();
    return parsePersonalSyncDeviceInspection(await this.rpc("ate_personal_sync_inspect_device",{
      p_device_id:deviceId,
    }));
  }

  /** Exact saved idempotency receipt, never a guess based on an entity ID. */
  async lookupPersonalSyncReceipt(input:unknown):Promise<PersonalSyncReceiptLookup>{
    const operation=parsePersonalSyncOperation(input);
    const ownerId=this.userId();
    if(operation.ownerId!==ownerId||operation.actorId!==ownerId)
      throw Error("Personal sync receipt request belongs to another cloud account");
    return parsePersonalSyncReceiptLookup(await this.rpc("ate_personal_sync_lookup_receipt",{
      p_operation:operation,
    }));
  }

  private async getArray<T>(path:string):Promise<T[]>{
    const output=await this.call(path,"GET");
    if(!Array.isArray(output))throw Error("Cloud returned an unexpected list");
    return output as T[];
  }
  private async rpc(name:string,body:object):Promise<unknown>{
    return this.call(`rest/v1/rpc/${name}`,"POST",body);
  }

  /** Bounded, opt-in file sync RPCs. Only the logged-in user's JWT is used.
   * File bytes remain Main-only; Renderer receives metadata and local receipt. */
  async listPersonalFiles():Promise<RemotePersonalFile[]>{
    return parsePersonalFileList(await this.rpc("ate_file_list",{}));
  }

  async readPersonalFile(rawFileId:unknown):Promise<PersonalFilePayload>{
    const fileId=requireUuid(rawFileId);
    const result=await this.call("rest/v1/rpc/ate_file_get","POST",
      {p_file_id:fileId},{},true,2_000_000);
    const payload=parsePersonalFilePayload(result);
    if(payload.fileId!==fileId)throw Error("Cloud returned a different personal file ID");
    return payload;
  }

  async applyPersonalFile(input:{
    fileId:string;baseVersion:number;filename:string;
    sha256:string;byteLength:number;base64:string;
  }):Promise<PersonalFileApplyResult>{
    const fileId=requireUuid(input.fileId);
    const baseVersion=requireFileVersion(input.baseVersion,true);
    const filename=requirePersonalFileName(input.filename);
    const sha256=requireFileHash(input.sha256);
    const byteLength=requireFileSize(input.byteLength);
    if(typeof input.base64!=="string"||input.base64.length>1_400_000)
      throw Error("Invalid file upload bytes");
    const result=await this.rpc("ate_file_apply",{
      p_file_id:fileId,p_base_version:baseVersion,
      p_filename:filename,p_sha256:sha256,p_byte_length:byteLength,
      p_base64:input.base64,p_delete:false,
    });
    return parsePersonalFileResult(result);
  }

  async deletePersonalFile(rawId:unknown,rawVersion:unknown):Promise<PersonalFileApplyResult>{
    const fileId=requireUuid(rawId),baseVersion=requireFileVersion(rawVersion);
    return parsePersonalFileResult(await this.rpc("ate_file_apply",{
      p_file_id:fileId,p_base_version:baseVersion,
      p_filename:null,p_sha256:null,p_byte_length:null,p_base64:null,p_delete:true,
    }));
  }

  async listWorkspaces():Promise<SharedWorkspace[]>{
    return this.getArray<SharedWorkspace>(
      "rest/v1/ate_workspaces?select=id,name,created_at&order=created_at.desc");
  }

  async createWorkspace(name:unknown,displayName:unknown):Promise<string>{
    const id=await this.rpc("ate_create_workspace",{
      p_name:requireWorkspaceName(name),p_display_name:requireDisplayName(displayName),
    });
    return requireUuid(id);
  }

  async createInvite(workspaceId:unknown):Promise<string>{
    const token=await this.rpc("ate_create_invite",{p_workspace:requireUuid(workspaceId)});
    return requireInvite(token);
  }

  /** The service derives the departing member solely from the user JWT. */
  async leaveWorkspace(workspaceId:unknown):Promise<boolean>{
    const result=await this.rpc("ate_leave_workspace",{p_workspace:requireUuid(workspaceId)});
    if(typeof result!=="boolean")throw Error("未能确认是否已退出小组。可用相同操作重试。");
    return result;
  }

  /** Owner-only RPC; server determines authority from user JWT and invalidates invites. */
  async revokeWorkspaceMember(workspaceId:unknown,userId:unknown):Promise<{revoked:true}>{
    const result=await this.rpc("ate_revoke_workspace_member",{
      p_workspace:requireUuid(workspaceId),p_user:requireUuid(userId),
    });
    if(result!==true)throw Error("Server did not confirm member revocation");
    return {revoked:true};
  }

  async joinWorkspace(token:unknown,displayName:unknown):Promise<string>{
    const id=await this.rpc("ate_join_workspace",{
      p_token:requireInvite(token),p_display_name:requireDisplayName(displayName),
    });
    return requireUuid(id);
  }

  /** Authenticated, scoped journal pull. Never creates or edits cloud rows. */
  /** Pinned, read-only checkpoint page. Always uses the signed-in user JWT
   * through the same protected RPC transport as normal history pulls. */
  async pullWorkspaceCheckpoint(workspaceInput:unknown,checkpointInput:unknown,
    afterInput:unknown,limit=100):Promise<unknown>{
    const workspace=requireUuid(workspaceInput);
    const checkpoint=workspaceCursor(checkpointInput);
    const after=workspaceCursor(afterInput);
    if(checkpoint==="0"||!Number.isInteger(limit)||limit<1||limit>100)
      throw Error("Invalid team checkpoint page request");
    return this.rpc("ate_workspace_history_snapshot",{
      p_workspace_id:workspace,p_checkpoint_cursor:checkpoint,
      p_after:after,p_limit:limit,
    });
  }

  async pullWorkspaceHistory(workspaceInput:unknown,cursorInput:unknown,limit=100):Promise<unknown>{
    const workspace=requireUuid(workspaceInput);
    const cursor=workspaceCursor(cursorInput);
    if(!Number.isInteger(limit)||limit<1||limit>100)throw Error("Invalid team history page limit");
    return this.rpc("ate_workspace_history_pull",{
      p_workspace_id:workspace,p_after:cursor,p_limit:limit,
    });
  }

  async listMembers(workspaceId:unknown):Promise<SharedMember[]>{
    const id=requireUuid(workspaceId);
    return this.getArray<SharedMember>(`rest/v1/ate_workspace_members?workspace_id=eq.${id}&select=workspace_id,user_id,role,display_name,joined_at&order=joined_at.asc`);
  }

  /** Main-only credentials; no user secret ever reaches Renderer. */
  async realtimeCredentials():Promise<{url:string;accessToken:string;userId:string;expiresAt:number}>{
    if(!this.project)throw Error("Configure a Supabase test project first");
    const epoch=this.authEpoch,project=this.project;
    await this.requireSession();
    if(this.authEpoch!==epoch||this.project!==project||!this.session)
      throw Error("Cloud account or project changed during realtime authorization");
    const session=this.session;
    const host=new URL(project.projectUrl);
    if(host.protocol!=="https:"||!/^[a-z0-9-]+\.supabase\.co$/i.test(host.hostname))
      throw Error("Realtime project host is not allowlisted");
    return {url:"wss://"+host.hostname+"/realtime/v1/websocket?apikey="+
      encodeURIComponent(project.publishableKey)+"&vsn=1.0.0",
      accessToken:session.accessToken,userId:session.userId,expiresAt:session.expiresAt};
  }

  /** A full RLS-checked catch-up. No cached shared row is trusted after revoke. */
  async workspaceSnapshot(input:unknown):Promise<SharedWorkspaceSnapshot>{
    const workspaceId=requireUuid(input),ownerId=this.currentUserId();
    const members=await this.listMembers(workspaceId);
    if(this.currentUserId()!==ownerId)throw Error("Cloud account changed during workspace refresh");
    if(!members.some(m=>m.user_id===ownerId))
      throw Error("Workspace membership revoked or access denied");
    const [messages,tasks]=await Promise.all([
      this.listMessages(workspaceId),this.listTasks(workspaceId),
    ]);
    if(this.currentUserId()!==ownerId)throw Error("Cloud account changed during workspace refresh");
    return {workspaceId,members,messages,tasks};
  }

  async listMessages(workspaceId:unknown):Promise<SharedMessage[]>{
    const id=requireUuid(workspaceId);
    return this.getArray<SharedMessage>(`rest/v1/ate_workspace_messages?workspace_id=eq.${id}&select=id,workspace_id,author_id,body,created_at&order=created_at.desc&limit=100`);
  }

  async sendChatFile(workspaceInput:unknown,input:unknown):Promise<ChatFileSendResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),actor=this.currentUserId().toLowerCase(),epoch=this.authEpoch;
    if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).sort().join(",")!=="body,fileId,id")
      throw Error("Invalid chat attachment draft");
    const r=input as Record<string,unknown>,id=requireUuid(r.id).toLowerCase(),
      file=requireUuid(r.fileId).toLowerCase(),body=requireCloudMessage(r.body);
    try{
      const row=await this.rpc("ate_send_workspace_file_message",{p_workspace:workspace,p_message:id,p_body:body,p_file:file}) as
        {accountId?:unknown;fileId?:unknown;message?:Partial<SharedMessage>}|null;
      const m=row?.message;
      if(row?.accountId!==actor||row.fileId!==file||m?.id!==id||m.workspace_id!==workspace||
        m.author_id!==actor||m.body!==body||typeof m.created_at!=="string"||!Number.isFinite(Date.parse(m.created_at)))
        return {kind:"unknown"};
      return {kind:"sent",message:{id,workspace_id:workspace,author_id:actor,body,created_at:m.created_at}};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message))throw e;
      return {kind:"unknown"};
    }
  }

  async chatFiles(workspaceInput:unknown,input:unknown):Promise<ChatFilesResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),actor=this.currentUserId().toLowerCase();
    if(!Array.isArray(input)||input.length<1||input.length>100)throw Error("Invalid chat attachment scope");
    const ids=new Set(input.map(x=>requireUuid(x).toLowerCase()));
    try{
      const row=await this.rpc("ate_workspace_message_files",{p_workspace:workspace,p_messages:[...ids],p_download:null}) as
        Record<string,unknown>|null;
      if(!row||row.workspaceId!==workspace||row.accountId!==actor||!Array.isArray(row.items)||row.items.length>ids.size)
        throw Error("Invalid chat attachment response");
      const items:ChatFileReference[]=row.items.map((x:unknown)=>{
        if(!x||typeof x!=="object"||Array.isArray(x))throw Error("Invalid chat attachment");
        const v=x as Record<string,unknown>,messageId=requireUuid(v.messageId).toLowerCase();
        if(!ids.has(messageId)||typeof v.bytes!=="number"||!Number.isInteger(v.bytes)||v.bytes<1||v.bytes>TEAM_FILE_MAX_BYTES||
          typeof v.sha256!=="string"||!/^[0-9a-f]{64}$/.test(v.sha256))throw Error("Invalid chat attachment");
        return {messageId,fileId:requireUuid(v.fileId).toLowerCase(),filename:teamFileName(v.filename),bytes:v.bytes,sha256:v.sha256};
      });
      if(new Set(items.map(x=>x.messageId)).size!==items.length)throw Error("Duplicate chat attachment");
      return {kind:"ready",items};
    }catch(e){
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      throw e;
    }
  }

  async downloadChatFile(workspaceInput:unknown,messageInput:unknown,fileInput:unknown,nameInput:unknown,
    digest:unknown):Promise<Buffer>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),message=requireUuid(messageInput).toLowerCase(),
      file=requireUuid(fileInput).toLowerCase(),filename=teamFileName(nameInput),actor=this.currentUserId().toLowerCase();
    if(typeof digest!=="string"||!/^[0-9a-f]{64}$/.test(digest))throw Error("无效的文件指纹。");
    const row=await this.rpc("ate_workspace_message_files",{p_workspace:workspace,p_messages:null,p_download:message}) as
      Record<string,unknown>|null;
    if(!row||row.workspaceId!==workspace||row.accountId!==actor||row.id!==file||row.messageId!==message||
      row.filename!==filename||row.sha256!==digest||typeof row.bytes!=="number")
      throw Error("聊天附件已变化，请刷新。");
    return decodeTeamFile(row.base64,row.bytes,digest);
  }

  async sendMessage(workspaceInput:unknown,input:unknown):Promise<SharedTextSendResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase();
    const {id,body}=parseSharedTextDraft(input),actor=this.currentUserId().toLowerCase(),epoch=this.authEpoch;
    try{
      const receipt=await this.rpc("ate_send_workspace_text_message",{
        p_workspace:workspace,p_message:id,p_body:body,
      }) as {accountId?:unknown;message?:Partial<SharedMessage>}|null;
      const msg=receipt?.message;
      if(receipt?.accountId!==actor||msg?.id!==id||msg.workspace_id!==workspace||
        msg.author_id!==actor||msg.body!==body||typeof msg.created_at!=="string"||
        !Number.isFinite(Date.parse(msg.created_at)))return {kind:"unknown"};
      return {kind:"sent",message:{id,workspace_id:workspace,author_id:actor,body,created_at:msg.created_at}};
    }catch(error){
      if(this.authEpoch!==epoch)throw error;
      if(error instanceof Error&&error.message==="Cloud request rejected (HTTP 404)")
        return {kind:"unavailable"}; // Do not fall back to a duplicate-prone write.
      if(error instanceof Error&&/authorization failed|Log in to the cloud/.test(error.message))
        throw error;
      return {kind:"unknown"};
    }
  }

  async listTasks(workspaceId:unknown):Promise<SharedTask[]>{
    const id=requireUuid(workspaceId);
    return this.getArray<SharedTask>(`rest/v1/ate_workspace_tasks?workspace_id=eq.${id}&select=*&order=created_at.desc&limit=100`);
  }

  /** Authenticated, RLS-filtered task summaries for one explicitly chosen group.
   * Do not use the team cache, participant list, chat, files or broad select. */
  async aiAssignedTaskScope(workspaceInput:unknown){
    const workspace=requireUuid(workspaceInput).toLowerCase();
    const user=requireUuid(this.currentUserId()).toLowerCase(),epoch=this.authEpoch;
    const isCurrent=()=>epoch===this.authEpoch&&this.session?.userId.toLowerCase()===user;
    const read=async(ids?:readonly string[])=>{
      if(!isCurrent())throw Error("小组会话已变化。");
      const selected=ids?.map(id=>requireUuid(id).toLowerCase());
      if(selected&&(!selected.length||selected.length>6||new Set(selected).size!==selected.length))
        throw Error("无效的小组任务范围。");
      const limit=selected?.length??30;
      const query=new URLSearchParams({workspace_id:"eq."+workspace,assigned_to:"eq."+user,
        select:"id,workspace_id,assigned_to,title,due_date,completed",order:"completed.asc,due_date.asc.nullslast,id.asc",
        limit:String(limit),...(selected?{id:"in.("+selected.join(",")+")"}:{})});
      const rows=await this.getArray<Pick<SharedTask,"id"|"workspace_id"|"assigned_to"|"title"|"due_date"|"completed">>(
        "rest/v1/ate_workspace_tasks?"+query);
      if(!isCurrent()||rows.length>limit||(selected&&rows.length!==limit))
        throw Error("小组访问权或任务范围已变化。");
      const seen=new Set<string>();
      return rows.map(row=>{
        const id=requireUuid(row?.id).toLowerCase();
        if(seen.has(id)||row.workspace_id!==workspace||row.assigned_to!==user||
          typeof row.completed!=="boolean"||(selected&&!selected.includes(id)))throw Error("小组任务范围不匹配。");
        seen.add(id);
        const task=parseCloudTask({title:row.title,dueDate:row.due_date});
        return {id,title:task.title,dueDate:task.dueDate??null,completed:row.completed};
      });
    };
    const rows=await read();
    return {rows,read,isCurrent};
  }

  async createTask(workspaceId:unknown,input:unknown):Promise<SharedTask>{
    const id=requireUuid(workspaceId);
    const task=parseCloudTask(input);
    if(task.reviewRequired){
      let created:unknown;
      try{
        created=await this.call("rest/v1/rpc/ate_create_review_task","POST",{
          p_workspace:id,p_title:task.title,p_due:task.dueDate,p_assignee:task.assignedTo,
        });
      }catch(e){
        if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")
          throw Error("此测试项目尚未启用小组任务验收，未改为普通任务。");
        throw e;
      }
      try{
        const taskId=requireUuid(created);
        const rows=await this.getArray<SharedTask>(
          `rest/v1/ate_workspace_tasks?workspace_id=eq.${id}&id=eq.${taskId}&select=*`);
        if(rows.length!==1||rows[0].id!==taskId||rows[0].workspace_id!==id)
          throw Error("Unexpected created task row");
        return rows[0];
      }catch{throw Error("未能核对新验收任务；请刷新小组，不要重复创建。");}
    }
    const created=await this.call("rest/v1/ate_workspace_tasks","POST",{
      workspace_id:id,created_by:this.userId(),title:task.title,
      due_date:task.dueDate,assigned_to:task.assignedTo,completed:false,
    },{Prefer:"return=representation"});
    if(!Array.isArray(created) || created.length!==1)
      throw Error("Cloud did not confirm the shared task");
    return created[0] as SharedTask;
  }

  async reassignTaskLead(workspaceInput:unknown,input:unknown):Promise<SharedTaskLeadResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),request=parseSharedTaskLeadRequest(input),epoch=this.authEpoch;
    try{
      const result=await this.rpc("ate_reassign_workspace_task",{
        p_workspace:workspace,p_task:request.taskId,p_expected_assignee:request.expectedAssignee,
        p_expected_updated:request.expectedUpdated,p_expected_revision:request.expectedRevision,p_assignee:request.assignee,
      }) as {workspaceId?:unknown;taskId?:unknown;outcome?:unknown;assignedTo?:unknown}|null;
      if(result?.workspaceId!==workspace||result.taskId!==request.taskId)return {status:"unknown"};
      if(result.outcome==="locked"||result.outcome==="stale")return {status:result.outcome};
      if(result.outcome==="updated"&&result.assignedTo===request.assignee)return {status:"updated"};
      return {status:"unknown"};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {status:"unavailable"};
      if(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message))throw e;
      return {status:"unknown"};
    }
  }

  async claimTask(workspaceId:unknown,taskId:unknown):Promise<SharedTaskClaimResult>{
    const workspace=requireUuid(workspaceId).toLowerCase(),id=requireUuid(taskId).toLowerCase();
    // Identity comes from the active signed-in session, never a renderer-supplied assignee.
    const user=requireUuid(this.userId()).toLowerCase(),epoch=this.authEpoch;
    let response:unknown;
    try{
      response=await this.call(
        `rest/v1/ate_workspace_tasks?id=eq.${id}&workspace_id=eq.${workspace}&assigned_to=is.null&completed=eq.false&select=id,workspace_id,assigned_to,completed`,
        "PATCH",{assigned_to:user},{Prefer:"return=representation"});
    }catch(error){
      if(this.authEpoch!==epoch)throw error;
      // Authorization rejection is definite; network/ambiguous outcomes are
      // not. Never repeat a write or fall back to an unguarded PATCH.
      if(error instanceof Error&&/authorization failed|Log in to the cloud/.test(error.message))throw error;
      return {status:"unknown"};
    }
    if(!Array.isArray(response))return {status:"unknown"};
    if(response.length===0)return {status:"unavailable"};
    const row=response[0] as {id?:unknown;workspace_id?:unknown;assigned_to?:unknown;completed?:unknown}|null;
    if(response.length===1&&row?.id===id&&row.workspace_id===workspace&&row.assigned_to===user&&row.completed===false)
      return {status:"claimed"};
    return {status:"unknown"};
  }

  /** Keep a composite IPC read pinned to the same Main session. */
  async withinTaskSession<T>(read:(check:()=>void)=>Promise<T>):Promise<T>{
    const epoch=this.authEpoch;
    const check=()=>{
      if(epoch!==this.authEpoch)throw Error("Cloud account or project changed during request");
    };
    const result=await read(check);
    check();
    return result;
  }

  /** One bounded read of review states; expected workspace belongs to each task. */
  private async taskReviewIndex(expected:Map<string,string>,workspace?:string):Promise<Map<string,SharedTaskReview>>{
    const byId=new Map<string,SharedTaskReview>();
    if(expected.size===0)return byId;
    const inWorkspace=workspace?`workspace_id=eq.${workspace}&`:"";
    let rows:SharedTaskReview[];
    try{
      rows=await this.getArray<SharedTaskReview>(
        `rest/v1/ate_workspace_task_reviews?${inWorkspace}task_id=in.(${[...expected.keys()].join(",")})&select=*`);
    }catch(e){
      // The only compatibility fallback is an absent table in an older test project.
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return byId;
      throw e;
    }
    for(const row of rows){
      if(!row||expected.get(row.task_id)!==row.workspace_id||!expected.has(row.task_id)||byId.has(row.task_id)||
        !["ready","submitted","returned","approved"].includes(row.state)||
        !Number.isSafeInteger(row.revision)||row.revision<0)throw Error("Malformed task review status");
      requireUuid(row.reviewer_id);
      const {task_id,workspace_id,reviewer_id,state,revision}=row;
      byId.set(task_id,{task_id,workspace_id,reviewer_id,state,revision});
    }
    return byId;
  }

  /** Add fresh review status without changing the legacy on-disk journal shape. */
  async withTaskReviews(workspaceId:unknown,tasks:SharedTask[]):Promise<SharedTask[]>{
    const workspace=requireUuid(workspaceId).toLowerCase();
    if(tasks.length>100||tasks.some(row=>row.workspace_id!==workspace))
      throw Error("Review lookup received an invalid task page");
    const byId=await this.taskReviewIndex(new Map(tasks.map(row=>[requireUuid(row.id),workspace])),workspace);
    return tasks.map(task=>{
      const review=byId.get(task.id);
      // A durable task snapshot can briefly lag a newer review status.
      return review?{...task,completed:review.state==="approved",review}:task;
    });
  }

  async withTaskMetadata(workspaceInput:unknown,tasks:SharedTask[]):Promise<SharedTask[]>{
    const workspace=requireUuid(workspaceInput).toLowerCase();
    return this.withinTaskSession(async check=>{
      const reviewed=await this.withTaskReviews(workspace,tasks);
      check();
      if(!reviewed.length)return reviewed;
      const ids=new Set(reviewed.map(task=>requireUuid(task.id)));
      let rows:unknown[];
      try{
        rows=await this.getArray<unknown>(
          `rest/v1/ate_workspace_task_participants?workspace_id=eq.${workspace}&task_id=in.(${[...ids].join(",")})&select=task_id,workspace_id,user_id&limit=${ids.size*4+1}`);
      }catch(e){
        if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return reviewed;
        throw e;
      }
      if(rows.length>ids.size*4)throw Error("Unexpected number of task participants");
      const grouped=new Map<string,string[]>();
      for(const raw of rows){
        if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Malformed task participant");
        const row=raw as Record<string,unknown>,task=requireUuid(row.task_id),user=requireUuid(row.user_id);
        if(row.workspace_id!==workspace||!ids.has(task))throw Error("Malformed task participant scope");
        const users=grouped.get(task)??[];
        if(users.includes(user)||users.length===4)throw Error("Malformed task participant list");
        users.push(user);grouped.set(task,users);
      }
      return reviewed.map(task=>({...task,participantIds:(grouped.get(task.id)??[]).filter(id=>id!==task.assigned_to).sort()}));
    });
  }

  async replaceTaskParticipants(workspaceInput:unknown,taskInput:unknown,expectedInput:unknown,
    participantsInput:unknown):Promise<SharedTaskParticipantsResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),task=requireUuid(taskInput).toLowerCase();
    const ids=(value:unknown):string[]=>{
      if(!Array.isArray(value)||value.length>4)throw Error("Invalid task participant list");
      const normalized=value.map(x=>requireUuid(x).toLowerCase()).sort();
      if(new Set(normalized).size!==normalized.length)throw Error("Duplicate task participants");
      return normalized;
    };
    const expected=ids(expectedInput),participants=ids(participantsInput),epoch=this.authEpoch;
    try{
      const raw=await this.call("rest/v1/rpc/ate_replace_task_participants","POST",{
        p_workspace:workspace,p_task:task,p_expected:expected,p_participants:participants,
      });
      if(!raw||typeof raw!=="object"||Array.isArray(raw))return {kind:"unknown"};
      const row=raw as Record<string,unknown>;
      if(row.workspaceId!==workspace||row.taskId!==task||ids(row.participantIds).join(",")!==participants.join(","))
        return {kind:"unknown"};
      return {kind:"ready",participantIds:participants};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message))throw e;
      return {kind:"unknown"};
    }
  }

  /** Current assignee comes only from Main's session; no local records or team chat are read. */
  async mySharedTasks():Promise<MySharedTaskPreview>{
    const limit=20;
    type Row=Pick<SharedTask,"id"|"workspace_id"|"title"|"due_date"|"assigned_to"|"completed">&
      {ate_workspaces:Pick<SharedWorkspace,"id"|"name">;role?:"primary"|"participant"};
    return this.withinTaskSession(async check=>{
      const self=requireUuid(this.currentUserId()).toLowerCase();
      let rows:Row[],rosterAvailable=true;
      try{
        const raw=await this.call("rest/v1/rpc/ate_my_workspace_tasks_v2","POST",{});
        if(!Array.isArray(raw))throw Error("Malformed personal shared task response");
        rows=raw as Row[];
      }catch(e){
        if(!(e instanceof Error)||e.message!=="Cloud request rejected (HTTP 404)")throw e;
        check();rosterAvailable=false;
        rows=await this.getArray<Row>(
          `rest/v1/ate_workspace_tasks?assigned_to=eq.${self}&select=id,workspace_id,title,due_date,assigned_to,completed,ate_workspaces!inner(id,name)&order=completed.asc,due_date.asc.nullslast,id.asc&limit=${limit+1}`);
      }
      check();
      if(rows.length>limit+1)throw Error("Unexpected personal shared task page size");
      const selected=rows.slice(0,limit);
      const expected=new Map<string,string>();
      for(const row of rows){
        if(!row||(rosterAvailable?!(row.role==="primary"&&row.assigned_to===self||
          row.role==="participant"&&row.assigned_to!==self):row.assigned_to!==self)||
          row.ate_workspaces?.id!==row.workspace_id||
          typeof row.completed!=="boolean"||(row.due_date!==null&&typeof row.due_date!=="string")||
          expected.has(row.id))throw Error("Malformed personal shared task reference");
        expected.set(requireUuid(row.id),requireUuid(row.workspace_id));
        requireWorkspaceName(row.ate_workspaces.name);
        parseCloudTask({title:row.title,dueDate:row.due_date});
      }
      const reviews=await this.taskReviewIndex(new Map(selected.map(row=>[row.id,row.workspace_id])));
      return {accountId:self,hasMore:rows.length>limit,items:selected.map(row=>{
        const review=reviews.get(row.id);
        return {id:row.id,workspaceId:row.workspace_id,workspaceName:row.ate_workspaces.name,
          title:row.title,dueDate:row.due_date,completed:review?review.state==="approved":row.completed,
          reviewState:review?.state??null,...(rosterAvailable?{role:row.role}:{})};
      })};
    });
  }

  async taskReview(workspaceId:unknown,taskId:unknown,request:unknown):Promise<SharedTaskReviewResult>{
    const workspace=requireUuid(workspaceId),task=requireUuid(taskId);
    if(!request||typeof request!=="object"||Array.isArray(request))throw Error("Invalid review request");
    const v=request as Record<string,unknown>;
    if(v.kind==="history"){
      if(Object.keys(v).some(k=>!["kind","before"].includes(k))||
        (v.before!==undefined&&(!Number.isSafeInteger(v.before)||Number(v.before)<1||Number(v.before)>2_147_483_647)))
        throw Error("Invalid review history cursor");
      const before=v.before===undefined?"":`&revision=lt.${v.before}`;
      const rows=await this.getArray<SharedTaskReviewEvent>(
        `rest/v1/ate_workspace_task_review_events?workspace_id=eq.${workspace}&task_id=eq.${task}${before}&select=*&order=revision.desc&limit=20`);
      if(rows.length>20||rows.some((row,i)=>!row||row.workspace_id!==workspace||row.task_id!==task||
        !Number.isSafeInteger(row.revision)||row.revision<1||(v.before!==undefined&&row.revision>=Number(v.before))||
        (i>0&&rows[i-1].revision<=row.revision)||!["submit","approve","return"].includes(row.action)||
        typeof row.note!=="string"||row.note.length<1||[...row.note].length>1000||!Number.isFinite(Date.parse(row.created_at))))
        throw Error("Malformed review history");
      return {kind:"history",events:rows.map(({task_id,workspace_id,revision,action,actor_id,note,created_at})=>
        ({task_id,workspace_id,revision,action,actor_id:requireUuid(actor_id),note,created_at}))};
    }
    if(v.kind!=="transition"||Object.keys(v).some(k=>!["kind","action","revision","note"].includes(k))||
      typeof v.action!=="string"||!["submit","approve","return"].includes(v.action)||
      !Number.isSafeInteger(v.revision)||Number(v.revision)<0||Number(v.revision)>=2_147_483_647||
      typeof v.note!=="string"||[...v.note.trim()].length<1||[...v.note.trim()].length>1000)
      throw Error("Invalid task review action or note");
    const next=await this.call("rest/v1/rpc/ate_transition_task_review","POST",{
      p_workspace:workspace,p_task:task,p_action:v.action,p_revision:v.revision,p_note:v.note.trim(),
    });
    if(next!==Number(v.revision)+1)throw Error("未能核对验收结果；请先刷新，不要直接重试。");
    return {kind:"transition",revision:Number(next)};
  }

  async taskComments(workspaceId:unknown,taskId:unknown,input:unknown):Promise<SharedTaskCommentResult>{
    const workspace=requireUuid(workspaceId).toLowerCase(),task=requireUuid(taskId).toLowerCase();
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid task comment request");
    const request=input as Record<string,unknown>;
    // Validate cursor timestamps without rounding microseconds; PostgREST sees the exact key.
    const timestamp=(value:unknown):string=>{
      if(typeof value!=="string"||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||
        !Number.isFinite(Date.parse(value)))throw Error("Invalid comment timestamp");
      return value;
    };
    const parse=(value:unknown):SharedTaskComment=>{
      if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Malformed task comment");
      const row=value as Record<string,unknown>;
      if(row.workspace_id!==workspace||row.task_id!==task||typeof row.body!=="string"||
        !row.body.trim()||[...row.body].length>2000)throw Error("Malformed task comment");
      return {id:requireUuid(row.id),workspace_id:workspace,task_id:task,author_id:requireUuid(row.author_id),
        body:row.body,created_at:timestamp(row.created_at)};
    };
    if(request.kind==="list"){
      if(Object.keys(request).some(key=>!["kind","before"].includes(key)))throw Error("Unexpected comment list field");
      const limit=20;
      let query=`rest/v1/ate_workspace_task_comments?workspace_id=eq.${workspace}&task_id=eq.${task}&select=*&order=created_at.desc,id.desc&limit=${limit+1}`;
      if(request.before!==undefined){
        if(!request.before||typeof request.before!=="object"||Array.isArray(request.before))
          throw Error("Invalid comment cursor");
        const before=request.before as Record<string,unknown>;
        if(Object.keys(before).some(key=>!["id","createdAt"].includes(key)))throw Error("Invalid comment cursor");
        const id=requireUuid(before.id),date=encodeURIComponent(timestamp(before.createdAt));
        query+=`&or=(created_at.lt.${date},and(created_at.eq.${date},id.lt.${id}))`;
      }
      let raw:unknown[];
      try{raw=await this.getArray<unknown>(query);}
      catch(e){
        if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
        throw e;
      }
      if(raw.length>limit+1)throw Error("Unexpected number of comments");
      const comments=raw.slice(0,limit).map(parse);
      if(new Set(comments.map(x=>x.id)).size!==comments.length)throw Error("Duplicate task comments");
      const last=comments.at(-1);
      const next:SharedTaskCommentCursor|null=raw.length>limit&&last?{id:last.id,createdAt:last.created_at}:null;
      return {kind:"list",comments,next};
    }
    if(request.kind!=="post"||Object.keys(request).some(key=>!["kind","id","body"].includes(key)))
      throw Error("Invalid task comment action");
    const id=requireUuid(request.id).toLowerCase(),body=requireCloudMessage(request.body),actor=this.userId();
    const epoch=this.authEpoch;
    try{
      const received=parse(await this.call("rest/v1/rpc/ate_add_task_comment","POST",{
        p_workspace:workspace,p_task:task,p_comment:id,p_body:body,
      }));
      if(received.id!==id||received.author_id!==actor||received.body!==body)return {kind:"unknown"};
      return {kind:"posted",comment:received};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message))throw e;
      return {kind:"unknown"};
    }
  }

  async taskAttachments(workspaceInput:unknown,taskInput:unknown,input:unknown):Promise<TeamTaskAttachmentResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),task=requireUuid(taskInput).toLowerCase();
    const user=this.currentUserId().toLowerCase(),epoch=this.authEpoch;
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid task attachment request");
    const x=input as Record<string,unknown>,kind=x.kind;
    const keys=Object.keys(x).sort().join(",");
    let id:string|null=null,file:string|null=null;
    if((kind==="list"||kind==="options")&&keys==="kind"){ /* read */ }
    else if(kind==="attach"&&keys==="fileId,id,kind"){
      id=requireUuid(x.id).toLowerCase();file=requireUuid(x.fileId).toLowerCase();
    }else if(kind==="detach"&&keys==="id,kind"){id=requireUuid(x.id).toLowerCase();}
    else throw Error("Invalid task attachment request");
    try{
      const raw=await this.rpc("ate_task_attachments",{p_workspace:workspace,p_task:task,p_action:kind,p_id:id,p_file:file});
      const row=raw as Record<string,unknown>|null;
      if(!row||row.accountId!==user||row.workspaceId!==workspace||row.taskId!==task||row.changedId!==id||
        typeof row.editable!=="boolean"||!Array.isArray(row.items)||row.items.length>10||
        !Array.isArray(row.options)||row.options.length>50||(kind!=="options"&&row.options.length)||
        (kind==="options"&&!row.editable))throw Error("Malformed task attachment scope");
      const items:TeamTaskAttachment[]=row.items.map((v:unknown)=>{
        if(!v||typeof v!=="object"||Array.isArray(v))throw Error("Malformed attachment");
        const r=v as Record<string,unknown>;
        if(typeof r.bytes!=="number"||!Number.isSafeInteger(r.bytes)||r.bytes<1||r.bytes>TEAM_FILE_MAX_BYTES||
          typeof r.sha256!=="string"||!/^[0-9a-f]{64}$/.test(r.sha256))throw Error("Malformed attachment");
        return {id:requireUuid(r.id),fileId:requireUuid(r.fileId),filename:teamFileName(r.filename),bytes:r.bytes,sha256:r.sha256};
      });
      const options:TeamTaskFileOption[]=row.options.map((v:unknown)=>{
        if(!v||typeof v!=="object"||Array.isArray(v))throw Error("Malformed attachment candidate");
        const r=v as Record<string,unknown>;
        return {fileId:requireUuid(r.fileId),filename:teamFileName(r.filename),folder:teamFileFolder(r.folder)};
      });
      if(new Set(items.map(x=>x.id)).size!==items.length||
        new Set([...items,...options].map(x=>x.fileId)).size!==items.length+options.length)throw Error("Duplicate task attachment");
      if((kind==="attach"&&!items.some(a=>a.id===id&&a.fileId===file))||
        (kind==="detach"&&items.some(a=>a.id===id)))return {kind:"unknown"};
      return {kind:"ready",editable:row.editable,items,options};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(kind==="list"||kind==="options"||e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message))throw e;
      return {kind:"unknown"};
    }
  }

  async downloadTaskAttachment(workspaceInput:unknown,taskInput:unknown,linkInput:unknown,
    fileInput:unknown,nameInput:unknown,digest:unknown):Promise<Buffer>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),task=requireUuid(taskInput).toLowerCase();
    const link=requireUuid(linkInput).toLowerCase(),file=requireUuid(fileInput).toLowerCase(),name=teamFileName(nameInput);
    const user=this.currentUserId().toLowerCase();
    if(typeof digest!=="string"||!/^[0-9a-f]{64}$/.test(digest))throw Error("无效的附件指纹。");
    const r=await this.rpc("ate_task_attachments",{p_workspace:workspace,p_task:task,p_action:"download",
      p_id:link,p_file:null}) as Record<string,unknown>|null;
    if(!r||r.accountId!==user||r.workspaceId!==workspace||r.taskId!==task||r.linkId!==link||
      r.id!==file||r.filename!==name||r.sha256!==digest||typeof r.bytes!=="number")
      throw Error("任务附件已变化，请刷新后再试。");
    return decodeTeamFile(r.base64,r.bytes,digest);
  }

  async teamFiles(workspaceInput:unknown,action:"list"|"upload"|"withdraw",idInput?:unknown,
    staged?:{choice:TeamFileChoice;content:Uint8Array}):Promise<TeamFilesResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),user=this.currentUserId().toLowerCase();
    const id=action==="list"?null:requireUuid(idInput).toLowerCase();
    const choice=staged?.choice,content=staged?.content;
    if((action==="upload")!==Boolean(staged)||choice&&
      (choice.id!==id||!content||content.length!==choice.bytes||choice.bytes<1||choice.bytes>TEAM_FILE_MAX_BYTES))
      throw Error("Invalid team file upload");
    const digest=content?teamFileDigest(content):null;
    const epoch=this.authEpoch;
    try{
      const response=await this.rpc("ate_workspace_file",{
        p_workspace:workspace,p_action:action,p_id:id,p_audience:choice?teamFileAudience(choice.audience):null,
        p_folder:choice?teamFileFolder(choice.folder):null,p_filename:choice?teamFileName(choice.filename):null,
        p_contents:content?Buffer.from(content).toString("base64"):null,p_digest:digest,
      });
      const row=response as Record<string,unknown>|null;
      if(!row||row.workspaceId!==workspace||row.accountId!==user||row.changedId!==id||
        !Array.isArray(row.items)||row.items.length>50)throw Error("Unexpected workspace file response");
      const items:TeamFileItem[]=row.items.map((entry:unknown)=>{
        if(!entry||typeof entry!=="object"||Array.isArray(entry))throw Error("Unexpected team file");
        const e=entry as Record<string,unknown>;
        if(typeof e.bytes!=="number"||!Number.isSafeInteger(e.bytes)||e.bytes<1||e.bytes>TEAM_FILE_MAX_BYTES||
           typeof e.sha256!=="string"||!/^[a-f0-9]{64}$/.test(e.sha256)||typeof e.mayWithdraw!=="boolean"||
           typeof e.createdAt!=="string"||!Number.isFinite(Date.parse(e.createdAt)))throw Error("Malformed team file metadata");
        return {id:requireUuid(e.id).toLowerCase(),uploaderId:e.uploaderId===null?null:requireUuid(e.uploaderId),
          filename:teamFileName(e.filename),folder:teamFileFolder(e.folder),audience:teamFileAudience(e.audience),
          bytes:e.bytes,sha256:e.sha256,createdAt:e.createdAt,mayWithdraw:e.mayWithdraw};
      });
      if(new Set(items.map(e=>e.id)).size!==items.length)throw Error("Duplicate team file");
      const written=items.find(x=>x.id===id);
      if(choice&&(!written||written.uploaderId!==user||written.sha256!==digest||written.bytes!==choice.bytes||
        written.filename!==choice.filename||written.folder!==choice.folder||written.audience!==choice.audience))
        return {kind:"unknown"};
      if(action==="withdraw"&&written)return {kind:"unknown"};
      return {kind:"ready",items};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(action==="upload"&&e instanceof Error&&e.message==="Cloud request rejected (HTTP 409)")return {kind:"full"};
      if(action==="list"||(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message)))throw e;
      return {kind:"unknown"};
    }
  }

  async downloadTeamFile(workspaceInput:unknown,idInput:unknown,filenameInput:unknown,digest:unknown):Promise<Buffer>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),id=requireUuid(idInput).toLowerCase();
    const user=this.currentUserId().toLowerCase(),name=teamFileName(filenameInput);
    if(typeof digest!=="string"||!/^[a-f0-9]{64}$/.test(digest))throw Error("无效的文件指纹。");
    const response=await this.rpc("ate_workspace_file",{
      p_workspace:workspace,p_action:"download",p_id:id,p_audience:null,p_folder:null,p_filename:null,
      p_contents:null,p_digest:null,
    }) as Record<string,unknown>|null;
    if(!response||response.workspaceId!==workspace||response.accountId!==user||response.id!==id||
      response.filename!==name||typeof response.bytes!=="number"||response.sha256!==digest)
      throw Error("文件已变化，请刷新后重试。");
    return decodeTeamFile(response.base64,response.bytes,response.sha256);
  }

  async knowledgeCollections(workspaceInput:unknown,action:"list"|"share"|"withdraw",idInput?:unknown,
    collection?:CollectionText):Promise<CollectionResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),self=requireUuid(this.currentUserId()).toLowerCase();
    const id=action==="list"?null:requireUuid(idInput).toLowerCase(),epoch=this.authEpoch;
    if((action==="share")!==Boolean(collection))throw Error("Invalid knowledge collection action");
    const readText=(x:unknown,limit:number):string=>{
      if(typeof x!=="string"||!x.trim()||x.length>limit*2||Array.from(x).length>limit)
        throw Error("Malformed knowledge collection text");
      return x;
    };
    try{
      const raw=await this.rpc("ate_knowledge_collection",{p_workspace:workspace,p_action:action,p_id:id,
        p_audience:collection?.audience??null,p_title:collection?.title??null,p_entries:collection?.entries??null});
      const row=raw as Record<string,unknown>|null;
      if(!row||row.workspaceId!==workspace||row.accountId!==self||row.changedId!==id||
        !Array.isArray(row.items)||row.items.length>COLLECTION_MAX_ACTIVE)throw Error("Malformed collection scope");
      const items:TeamKnowledgeCollection[]=row.items.map((item:unknown)=>{
        if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Malformed collection");
        const x=item as Record<string,unknown>;
        if(typeof x.createdAt!=="string"||!Number.isFinite(Date.parse(x.createdAt))||
          !Array.isArray(x.entries)||x.entries.length<COLLECTION_MIN_ENTRIES||x.entries.length>COLLECTION_MAX_ENTRIES)
          throw Error("Malformed collection entries");
        const entries:CollectionEntry[]=x.entries.map((v:unknown)=>{
          if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).sort().join(",")!=="excerpt,sourceKind,title")
            throw Error("Invalid collection entry");
          const e=v as Record<string,unknown>;
          return {sourceKind:knowledgeShareKind(e.sourceKind),title:readText(e.title,TEAM_KNOWLEDGE_TITLE_LIMIT),
            excerpt:readText(e.excerpt,COLLECTION_EXCERPT_LIMIT)};
        });
        return {id:requireUuid(x.id).toLowerCase(),authorId:requireUuid(x.authorId).toLowerCase(),
          audience:knowledgeShareAudience(x.audience),title:readText(x.title,COLLECTION_TITLE_LIMIT),
          createdAt:x.createdAt,entries};
      });
      if(new Set(items.map(x=>x.id)).size!==items.length)throw Error("Duplicate knowledge collection");
      const saved=items.find(x=>x.id===id);
      if((action==="share"&&(!collection||saved?.authorId!==self||saved.audience!==collection.audience||
        saved.title!==collection.title||JSON.stringify(saved.entries)!==JSON.stringify(collection.entries)))||
        (action==="withdraw"&&saved))return {kind:"unknown"};
      return {kind:"ready",accountId:self,items};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(action==="share"&&e instanceof Error&&e.message==="Cloud request rejected (HTTP 409)")return {kind:"full"};
      if(action==="list"||e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message))throw e;
      return {kind:"unknown"};
    }
  }

  async teamKnowledgeEdit(workspaceInput:unknown,input:unknown):Promise<TeamKnowledgeEditResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),self=requireUuid(this.currentUserId()).toLowerCase();
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid knowledge edit request");
    const x=input as Record<string,unknown>,keys=Object.keys(x).sort().join(","),kind=x.kind;
    const epoch=this.authEpoch;
    const readText=(value:unknown,limit:number)=>{
      if(typeof value!=="string"||!value.trim()||value.length>2*limit||Array.from(value).length>limit||value.includes("\\u0000"))
        throw Error("无效的标题或正文内容。");
      return value;
    };
    let id:string|null=null,revision:number|null=null,editable:boolean|null=null,title:string|null=null,excerpt:string|null=null;
    if(kind==="list"&&keys==="kind"){/* list */}
    else if((kind==="edit"&&keys==="excerpt,id,kind,revision,title")||
      (kind==="set-access"&&keys==="editable,id,kind,revision")){
      id=requireUuid(x.id).toLowerCase();
      if(typeof x.revision!=="number"||!Number.isInteger(x.revision)||x.revision<0||x.revision>=2147483647)
        throw Error("Invalid knowledge revision");
      revision=x.revision;
      if(kind==="edit"){
        title=readText(x.title,TEAM_KNOWLEDGE_TITLE_LIMIT);
        excerpt=readText(x.excerpt,TEAM_KNOWLEDGE_TEXT_LIMIT);
      }else{
        if(typeof x.editable!=="boolean")throw Error("Invalid knowledge edit setting");
        editable=x.editable;
      }
    }else throw Error("Invalid knowledge edit action");
    try{
      const raw=await this.rpc("ate_workspace_knowledge_edit",{
        p_workspace:workspace,p_action:kind==="set-access"?"set_access":kind,p_id:id,p_revision:revision,
        p_editable:editable,p_title:title,p_excerpt:excerpt,
      });
      const row=raw as Record<string,unknown>|null;
      if(!row||row.workspaceId!==workspace||row.accountId!==self||row.changedId!==id||!Array.isArray(row.items)||
        row.items.length>40||(row.status!=="ready"&&(row.status!=="conflict"||kind==="list")))
        throw Error("Invalid knowledge editing scope");
      const items:WorkspaceKnowledgeEditing[]=row.items.map((r:unknown)=>{
        if(!r||typeof r!=="object"||Array.isArray(r))throw Error("Invalid knowledge edit entry");
        const v=r as Record<string,unknown>,authorId=requireUuid(v.authorId).toLowerCase();
        if(typeof v.revision!=="number"||!Number.isInteger(v.revision)||v.revision<0||v.revision>2147483647||
          typeof v.createdAt!=="string"||!Number.isFinite(Date.parse(v.createdAt))||
          typeof v.audienceCanEdit!=="boolean"||v.mayEdit!==v.audienceCanEdit||v.mayManageAccess!==(authorId===self))
          throw Error("Invalid knowledge edit capabilities");
        return {id:requireUuid(v.id).toLowerCase(),authorId,sourceKind:knowledgeShareKind(v.sourceKind),
          audience:knowledgeShareAudience(v.audience),title:readText(v.title,TEAM_KNOWLEDGE_TITLE_LIMIT),
          excerpt:readText(v.excerpt,TEAM_KNOWLEDGE_TEXT_LIMIT),createdAt:v.createdAt,revision:v.revision,
          audienceCanEdit:v.audienceCanEdit,mayEdit:v.audienceCanEdit,mayManageAccess:authorId===self};
      });
      if(new Set(items.map(v=>v.id)).size!==items.length)throw Error("Duplicate knowledge edit entry");
      const updated=items.find(v=>v.id===id);
      if(revision!==null&&(!updated||(row.status==="ready"&&(updated.revision!==revision+1||
        (kind==="edit"&&(!updated.mayEdit||updated.title!==title||updated.excerpt!==excerpt))||
        (kind==="set-access"&&(!updated.mayManageAccess||updated.audienceCanEdit!==editable))))||
        (row.status==="conflict"&&updated.revision===revision)))return {kind:"unknown"};
      return {kind:row.status,accountId:self,items};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(kind==="list"||e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message))throw e;
      return {kind:"unknown"};
    }
  }

  async teamKnowledge(workspaceInput:unknown,kind:"list"|"share"|"withdraw",idInput?:string,
    payload?:KnowledgeShareText):Promise<TeamKnowledgeResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),self=requireUuid(this.currentUserId()).toLowerCase();
    const id=kind==="list"?null:requireUuid(idInput).toLowerCase();
    const epoch=this.authEpoch;
    const validateText=(value:unknown,limit:number):string=>{
      if(typeof value!=="string"||!value.trim()||Array.from(value).length>limit)throw Error("Invalid knowledge share text");
      return value;
    };
    try{
      const raw=await this.call("rest/v1/rpc/ate_workspace_knowledge_share","POST",{
        p_workspace:workspace,p_action:kind,p_id:id,p_source_kind:payload?.sourceKind??null,
        p_audience:payload?.audience??null,p_title:payload?.title??null,p_excerpt:payload?.excerpt??null,
      });
      if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Malformed knowledge sharing response");
      const row=raw as Record<string,unknown>;
      if(row.workspaceId!==workspace||row.accountId!==self||row.changedId!==id||
        !Array.isArray(row.items)||row.items.length>40)throw Error("Malformed knowledge sharing scope");
      const items:WorkspaceKnowledgeShare[]=row.items.map((item:unknown)=>{
        if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Malformed knowledge share");
        const x=item as Record<string,unknown>;
        if(typeof x.createdAt!=="string"||!Number.isFinite(Date.parse(x.createdAt)))
          throw Error("Malformed knowledge share timestamp");
        return {id:requireUuid(x.id).toLowerCase(),authorId:requireUuid(x.authorId).toLowerCase(),
          sourceKind:knowledgeShareKind(x.sourceKind),audience:knowledgeShareAudience(x.audience),
          title:validateText(x.title,TEAM_KNOWLEDGE_TITLE_LIMIT),excerpt:validateText(x.excerpt,TEAM_KNOWLEDGE_TEXT_LIMIT),
          createdAt:x.createdAt};
      });
      if(new Set(items.map(x=>x.id)).size!==items.length)throw Error("Duplicate knowledge share ID");
      const changed=items.find(x=>x.id===id);
      if((kind==="share"&&(!payload||changed?.authorId!==self||changed.title!==payload.title||
        changed.excerpt!==payload.excerpt||changed.sourceKind!==payload.sourceKind||changed.audience!==payload.audience))||
        (kind==="withdraw"&&changed))return {kind:"unknown"};
      return {kind:"ready",accountId:self,items};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(kind==="list"||(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message)))throw e;
      return {kind:"unknown"};
    }
  }

  async teamAvailability(workspaceInput:unknown,fromInput:unknown,untilInput:unknown,input:unknown):
    Promise<TeamAvailabilityResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),self=requireUuid(this.currentUserId()).toLowerCase();
    const instant=(value:unknown):string=>{
      if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||
        !Number.isFinite(Date.parse(value)))throw Error("Invalid availability time");
      return new Date(value).toISOString();
    };
    const from=instant(fromInput),until=instant(untilInput),windowMs=Date.parse(until)-Date.parse(from);
    if(windowMs<6*86400000||windowMs>8*86400000)throw Error("Invalid availability window");
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid availability request");
    const v=input as Record<string,unknown>,kind=v.kind,keys=Object.keys(v);
    let id:string|null=null,start:string|null=null,end:string|null=null;
    if(kind==="list"&&keys.length===1){
      // Read-only branch. No calendar entries are supplied or read.
    }else if(kind==="share"&&keys.every(k=>["kind","id","startsAt","endsAt"].includes(k))){
      id=requireUuid(v.id).toLowerCase();start=instant(v.startsAt);end=instant(v.endsAt);
      if(start<from||end>until||end<=start||Date.parse(end)-Date.parse(start)>8*3600000)
        throw Error("Invalid availability slot");
    }else if(kind==="withdraw"&&keys.every(k=>["kind","id"].includes(k))){
      id=requireUuid(v.id).toLowerCase();
    }else throw Error("Invalid availability action");
    const epoch=this.authEpoch;
    try{
      const raw=await this.call("rest/v1/rpc/ate_team_availability_window","POST",{
        p_workspace:workspace,p_from:from,p_until:until,p_action:kind,p_id:id,p_start:start,p_end:end,
      });
      if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Malformed availability response");
      const row=raw as Record<string,unknown>;
      if(row.workspaceId!==workspace||row.accountId!==self||instant(row.from)!==from||instant(row.until)!==until||
        row.changedId!==id||!Array.isArray(row.items)||row.items.length>100)throw Error("Malformed availability response");
      const items:TeamAvailabilitySlot[]=row.items.map((item:unknown)=>{
        if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Malformed availability slot");
        const x=item as Record<string,unknown>,startsAt=instant(x.startsAt),endsAt=instant(x.endsAt);
        if(startsAt>=until||endsAt<=from||endsAt<=startsAt||Date.parse(endsAt)-Date.parse(startsAt)>8*3600000)
          throw Error("Malformed availability slot");
        return {id:requireUuid(x.id),userId:requireUuid(x.userId),startsAt,endsAt};
      });
      if(new Set(items.map(x=>x.id)).size!==items.length)throw Error("Duplicate availability slots");
      const changed=items.find(item=>item.id===id);
      if((kind==="share"&&(changed?.userId!==self||changed.startsAt!==start||changed.endsAt!==end))||
        (kind==="withdraw"&&changed))return {kind:"unknown"};
      return {kind:"ready",accountId:self,items};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(kind==="list"||(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message)))throw e;
      return {kind:"unknown"};
    }
  }

  async milestoneWeek(workspaceInput:unknown,weekInput:unknown,input:unknown):Promise<SharedMilestoneResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase();
    const requireDay=(value:unknown):string=>{
      if(typeof value!=="string")throw Error("Invalid milestone date");
      return parseCloudTask({title:"Milestone",dueDate:value}).dueDate!;
    };
    const week=requireDay(weekInput),monday=new Date(week+"T00:00:00Z");
    if(monday.getUTCDay()!==1||week<"1900-01-01"||week>"9999-12-20")throw Error("Invalid milestone week");
    const last=new Date(monday.getTime()+6*86400000).toISOString().slice(0,10);
    const inWeek=(value:unknown):string=>{
      const day=requireDay(value);
      if(day<week||day>last)throw Error("Milestone must be in the displayed week");
      return day;
    };
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid milestone request");
    const v=input as Record<string,unknown>,kind=v.kind,keys=Object.keys(v);
    let id:string|null=null,title:string|null=null,due:string|null=null,completed:boolean|null=null,revision:number|null=null;
    if(kind==="list"&&keys.length===1){
      // Fixed read-only branch of the RPC.
    }else if(kind==="add"&&keys.every(k=>["kind","id","title","dueDate"].includes(k))){
      id=requireUuid(v.id).toLowerCase();title=requireWorkspaceName(v.title);due=inWeek(v.dueDate);
    }else if(kind==="set"&&keys.every(k=>["kind","id","completed","revision"].includes(k))){
      id=requireUuid(v.id).toLowerCase();
      if(typeof v.completed!=="boolean"||!Number.isSafeInteger(v.revision)||Number(v.revision)<0||
        Number(v.revision)>=2_147_483_647)throw Error("Invalid milestone state or revision");
      completed=v.completed;revision=Number(v.revision);
    }else throw Error("Invalid milestone action");
    const epoch=this.authEpoch;
    try{
      const raw=await this.call("rest/v1/rpc/ate_workspace_milestone_week","POST",{
        p_workspace:workspace,p_week:week,p_action:kind,p_id:id,p_title:title,p_due:due,
        p_completed:completed,p_revision:revision,
      });
      if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Malformed milestone week");
      const row=raw as Record<string,unknown>;
      if(row.workspaceId!==workspace||row.weekStart!==week||typeof row.editable!=="boolean"||
        !Array.isArray(row.items)||row.items.length>50)throw Error("Malformed milestone week");
      const items:SharedMilestone[]=row.items.map((item:unknown)=>{
        if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Malformed milestone item");
        const x=item as Record<string,unknown>;
        if(typeof x.completed!=="boolean"||!Number.isSafeInteger(x.revision)||Number(x.revision)<0||
          Number(x.revision)>2_147_483_647)throw Error("Malformed milestone item");
        return {id:requireUuid(x.id),title:requireWorkspaceName(x.title),dueDate:inWeek(x.dueDate),
          completed:x.completed,revision:Number(x.revision)};
      });
      if(new Set(items.map(x=>x.id)).size!==items.length)throw Error("Duplicate milestones");
      const changed=items.find(item=>item.id===id);
      if((kind==="add"&&(changed?.title!==title||changed?.dueDate!==due))||
        (kind==="set"&&(changed?.completed!==completed||changed?.revision!==Number(revision)+1)))
        return {kind:"unknown"};
      return {kind:"ready",editable:row.editable,items};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(kind==="list"||(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message)))throw e;
      return {kind:"unknown"};
    }
  }

  async taskChecklist(workspaceInput:unknown,taskInput:unknown,input:unknown):Promise<SharedChecklistResult>{
    const workspace=requireUuid(workspaceInput).toLowerCase(),task=requireUuid(taskInput).toLowerCase();
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid task checklist request");
    const v=input as Record<string,unknown>,kind=v.kind;
    let id:string|null=null,title:string|null=null,done:boolean|null=null,revision:number|null=null;
    const keys=Object.keys(v);
    if(kind==="list"&&keys.length===1){
      // Read-only RPC branch needs no caller-controlled IDs beyond the task.
    }else if(kind==="add"&&keys.every(k=>["kind","id","title"].includes(k))){
      id=requireUuid(v.id).toLowerCase();title=requireWorkspaceName(v.title);
    }else if((kind==="set"||kind==="remove")&&keys.every(k=>
      (kind==="set"?["kind","id","done","revision"]:["kind","id","revision"]).includes(k))){
      id=requireUuid(v.id).toLowerCase();
      if(!Number.isSafeInteger(v.revision)||Number(v.revision)<0||Number(v.revision)>=2_147_483_647)
        throw Error("Invalid checklist revision");
      revision=Number(v.revision);
      if(kind==="set"){
        if(typeof v.done!=="boolean")throw Error("Invalid checklist state");
        done=v.done;
      }
    }else throw Error("Invalid task checklist action");
    const epoch=this.authEpoch;
    try{
      const raw=await this.call("rest/v1/rpc/ate_task_checklist","POST",{
        p_workspace:workspace,p_task:task,p_action:kind,p_item:id,p_title:title,p_done:done,p_revision:revision,
      });
      if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Malformed task checklist");
      const row=raw as Record<string,unknown>;
      if(row.workspaceId!==workspace||row.taskId!==task||typeof row.editable!=="boolean"||
        !Array.isArray(row.items)||row.items.length>30)throw Error("Malformed task checklist");
      const items:SharedChecklistItem[]=row.items.map((item:unknown)=>{
        if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Malformed checklist item");
        const x=item as Record<string,unknown>;
        if(typeof x.done!=="boolean"||!Number.isSafeInteger(x.revision)||Number(x.revision)<0||
          Number(x.revision)>2_147_483_647)throw Error("Malformed checklist item");
        return {id:requireUuid(x.id),title:requireWorkspaceName(x.title),done:x.done,revision:Number(x.revision)};
      });
      if(new Set(items.map(x=>x.id)).size!==items.length)throw Error("Duplicate checklist entries");
      const affected=items.find(item=>item.id===id);
      if((kind==="add"&&affected?.title!==title)||
        (kind==="set"&&(affected?.done!==done||affected?.revision!==Number(revision)+1))||
        (kind==="remove"&&affected))return {kind:"unknown"};
      return {kind:"ready",editable:row.editable,items};
    }catch(e){
      if(this.authEpoch!==epoch)throw e;
      if(e instanceof Error&&e.message==="Cloud request rejected (HTTP 404)")return {kind:"unavailable"};
      if(kind==="list"||(e instanceof Error&&/authorization failed|Log in to the cloud/.test(e.message)))throw e;
      return {kind:"unknown"};
    }
  }

  async markTask(workspaceId:unknown,taskId:unknown,completed:unknown):Promise<SharedTask>{
    const workspace=requireUuid(workspaceId),id=requireUuid(taskId);
    if(typeof completed!=="boolean")throw Error("Invalid shared task completion flag");
    const updated=await this.call(
      `rest/v1/ate_workspace_tasks?id=eq.${id}&workspace_id=eq.${workspace}`,
      "PATCH",{completed},{Prefer:"return=representation"});
    if(!Array.isArray(updated) || updated.length!==1)
      throw Error("Shared task not found or permission denied");
    return updated[0] as SharedTask;
  }
}
