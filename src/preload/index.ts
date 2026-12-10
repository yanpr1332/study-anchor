import type {MailAIEditRequest} from "../shared/mail-ai-edit";
import type { CanvasManagedOpenResult } from "../shared/canvas-pairing-model";
import type {JAccountTimetableBridge} from "../shared/jaccount-timetable";
import type {MailReplyPrepareInput,MailReplySourceChoice,MailReplySourcePreview,MailReplySuggestion} from "../shared/mail-ai-reply";
import type {AIProjectFolderBridge,AIFolderQuestionBridge} from "../shared/ai-project-folder-model";
import type {NotionBridge} from "../shared/notion-import-model";
import type {GoogleCalendarBridge} from "../shared/google-calendar-model";
import type {ChatFileMessageDraft,ChatFilesResult,ChatFileSendResult} from "../shared/team-chat-files";
import type {CollectionPreview,CollectionSelection,CollectionRequest,CollectionResult} from "../shared/team-knowledge-collections";
import type {TeamTaskAttachmentResult,TeamTaskAttachmentRequest} from "../shared/team-task-attachments";
import type {TeamFileAudience,TeamFileChoice,TeamFilesResult} from "../shared/team-files";
import type {TeamKnowledgeEditRequest,TeamKnowledgeEditResult,KnowledgeSharePreview,KnowledgeShareSelection,TeamKnowledgeRequest,TeamKnowledgeResult} from "../shared/team-knowledge";
import type {ReviewMistake,ReviewMistakeSave} from "../shared/review-mistake-model";
import type {AIReviewSelection,AIReviewDraft,AIReviewSave} from "../shared/knowledge-ai-card";
import type {AIGraphSource,AIGraphDraft,AIGraphSave} from "../shared/knowledge-ai-graph";
import type {AIGraphEdgePair,AIGraphEdgeDraft,AIGraphEdgeSave} from "../shared/knowledge-ai-graph-edge";
import type {TaskCSVImportResult,TaskCSVExportResult,TaskCSVPreview,TaskCSVPreviewInput} from "../shared/task-csv";
import type {GoalApplyInput,GoalDraft,GoalInput} from "../shared/ai-goal-model";
import type {ReviewTaskConfirm,ReviewTaskResult} from "../shared/review-task-model";
import type {MailCalendarAcceptance,MailCalendarRequest} from "../shared/mail-calendar-candidate";
import type {TaskDependency,TaskDependencyMutation} from "../shared/task-dependency-model";
import type {TaskStatusUpdate} from "../shared/local-model";
import type {TaskAttachment,TaskAttachmentRef} from "../shared/task-attachment-model";
import type {TaskEstimateUpdate} from "../shared/task-estimate-model";
import type {LocalSubtask,SubtaskMutation} from "../shared/subtask-model";
import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNELS } from "../shared/ipc-channels";
import type {
  CreateTaskInput, FocusCompletionInput, FocusSession, FocusSummary, FocusInsights, FocusReward, FocusRewardOverview, FocusRewardCreateInput,
  FocusRewardEditInput, FocusRewardRedeemInput, FocusRewardRedemption, FocusGuardStartInput, FocusGuardStatus, FocusTitleUpdate,
  LocalTask, UpdateTaskInput,
} from "../shared/local-model";

import type { CanvasAssignment, CanvasConnectionStatus, CanvasCourse, CanvasPersonalTokenInput, CanvasImportResult, CanvasSyncResult, CanvasAutoSyncSummary, CanvasCourseSetting } from "../shared/canvas-model";

import type {
  CampusMailConnectInput, MailAttachment, MailSendRequest, MailRecord, MailSendPreview, MailSyncState, MailFolderChoice, MailFolderHeader, MailInboxAIStatus, MailIncomingAttachment,
  MailDraftSaveInput, MailSavedDraft, MailConfirmResult, MailSubmission, MailReconcileChoice,
} from "../shared/mail-model";
import type {MailAISelection,MailAIApply,MailAIReview} from "../shared/mail-ai";
import type {MailTriageMutation,MailTriageNote,MailTriageSource} from "../shared/mail-triage-note";
import type {MailFolderAIResult} from "../shared/mail-folder-ai";
import type {RecoveryPreview,RecoveryResult,RecoveryConfirmation,RecoveryTaskPreview,RecoveryTaskSelection} from "../shared/recovery-model";
import type { MailCandidate, MailCandidateChoice, MailCandidateChoiceResult } from "../shared/mail-candidates";

import type {WorkspaceHistoryItems,WorkspaceHistoryMarker} from "../shared/workspace-history-contract";
import type {
  PersonalFilesOverview,StagedPersonalFile,
} from "../shared/personal-file-sync";
import type {
  CloudCredentials, CloudProjectConfig, CloudSessionStatus,
  SharedWorkspace, SharedMember, SharedMessage, SharedTextDraft, SharedTextSendResult, SharedTask, SharedTaskInput, SharedTaskClaimResult, SharedTaskLeadRequest, SharedTaskLeadResult, SharedTaskReviewRequest, SharedTaskReviewResult, MySharedTaskPreview, SharedTaskCommentRequest, SharedTaskCommentResult, SharedChecklistRequest, SharedChecklistResult, SharedMilestoneRequest, SharedMilestoneResult, TeamAvailabilityRequest, TeamAvailabilityResult, SharedTaskParticipantsResult,
  SharedWorkspaceSnapshot, WorkspaceLiveUpdate,
} from "../shared/cloud-model";
import type {
  PersonalSyncCandidate, PersonalSyncConflictRecord, PersonalSyncRunResult,
  PersonalSyncResolutionRequest, PersonalSyncLegacyReview, PersonalSyncLegacyAdoptionRequest,
  PersonalSyncDeviceReplacementReview, PersonalSyncDeviceReplacementRequest,
  PersonalSyncRecoveryHealth, PersonalSyncReceiptReconcileResult,
  PersonalSyncReceiptReview, PersonalSyncReceiptConfirmation,
} from "../shared/personal-sync-contract";

import type {
  KnowledgeNeuralRuntimeStatus,
  KnowledgeDocument, KnowledgeSnapshot, KnowledgeSearchMode, KnowledgeSearchReport,
  KnowledgeBatchImportResult, KnowledgeSourceAuditEntry,
  KnowledgeFolderPreview, KnowledgeFolderSelection,
  KnowledgeSourceRelinkRequest, KnowledgeSourceRelinkResult,
  KnowledgeSourceRefreshRequest, KnowledgeSourceRefreshResult,
  KnowledgeReviewCard, ReviewCardInput, ReviewCardEditInput, ReviewCardRebindInput, ReviewScheduleInput,
  ReviewCardEvidenceHistory, ReviewRating, ReviewProgress, BackupResult, KnowledgePassage, KnowledgeEmbeddingStatus, KnowledgeEvaluationReport, KnowledgeEvidenceExportResult, KnowledgeEvidenceCatalogPage, KnowledgeLocalLabels, KnowledgeLabelsSaveResult,
} from "../shared/knowledge-model";

import type {
  KnowledgeGraphSnapshot, GraphNode, GraphEdge, GraphNodeInput, GraphNodeEdit, GraphEdgeInput, GraphEdgeEdit, GraphMergeInput, GraphMergeConfirm, GraphMergePreview, GraphLinkSuggestion, GraphLinkConfirm,
} from "../shared/knowledge-graph-model";

import type {CalendarDisplayEvent} from "../shared/canvas-calendar-model";
import type { DeletedFixedEventBatch,FixedEvent,CreateFixedEventInput,EditFixedEventInput,EditFixedSeriesInput,ICSPreview,ICSImportResult,ICSExportResult } from "../shared/fixed-calendar-model";
import type {
  PlanningSettings, PlanProposal, PlanBlock, AppliedPlanBatch, ApplyPlanRequest,
  ManualBlockInput, CommittedBlockEditInput,
} from "../shared/planning-model";

import type {
  AIConnectInput, AIStatus, AIPreview, AIAnswer,
} from "../shared/ai-model";

import type { AIPlanPrepareInput, AIPlanAccepted } from "../shared/ai-plan-model";
import type {AIProjectKnowledgePrepareInput,AIProjectKnowledgeAccepted} from "../shared/ai-project-knowledge-model";
import type {
  AIProject,AIProjectCreateInput,AIProjectRenameInput,
  AIProjectSourceGrant,AIProjectSourceGrantInput,AIProjectSourceRevokeInput,
  AIProjectActionGrant,AIProjectActionGrantInput,AIProjectAuditEvent,
} from "../shared/ai-project-model";

import type {ContextPrepareInput,ContextAccepted,ContextSource,ContextTaskCreateInput} from "../shared/ai-project-context-model";

import type {GlobalSearchResult} from "../shared/global-search-model";
import type {LocalNoteEdit,QuickCaptureInput,QuickCaptureResult} from "../shared/quick-capture-model";

import type {DesktopReminderStatus,NoticeFeed} from "../shared/notification-center-model";

import type {DesktopTrayCommand,DesktopTrayStatus} from "../shared/desktop-tray-model";

const desktopApi = Object.freeze({
  tray:Object.freeze({
    status:()=>ipcRenderer.invoke(IPC_CHANNELS.appTrayStatus) as Promise<DesktopTrayStatus>,
    setEnabled:(enabled:boolean)=>ipcRenderer.invoke(IPC_CHANNELS.appTraySetEnabled,enabled) as Promise<DesktopTrayStatus>,
    takeIntent:()=>ipcRenderer.invoke(IPC_CHANNELS.appTrayTakeIntent) as Promise<DesktopTrayCommand|null>,
    onIntentAvailable:(listener:()=>void)=>{
      const handler=()=>listener();
      ipcRenderer.on(IPC_CHANNELS.appTrayIntentAvailable,handler);
      return ()=>ipcRenderer.removeListener(IPC_CHANNELS.appTrayIntentAvailable,handler);
    },
  }),
  notifications: () => ipcRenderer.invoke(IPC_CHANNELS.appNotifications) as Promise<NoticeFeed>,
  setDesktopReminderQuiet:(quiet:boolean)=>ipcRenderer.invoke(IPC_CHANNELS.appDesktopReminderSetQuiet,quiet) as Promise<DesktopReminderStatus>,
  setPersonalDesktopReminder:(enabled:boolean)=>ipcRenderer.invoke(IPC_CHANNELS.appPersonalDesktopReminderSetEnabled,enabled) as Promise<DesktopReminderStatus>,
  setDesktopReminder:(enabled:boolean)=>ipcRenderer.invoke(IPC_CHANNELS.appDesktopReminderSetEnabled,enabled) as Promise<DesktopReminderStatus>,
  quickCapture: (input:QuickCaptureInput) => ipcRenderer.invoke(IPC_CHANNELS.appQuickCapture,input) as Promise<QuickCaptureResult>,
  searchLocal: (query:string) => ipcRenderer.invoke(IPC_CHANNELS.appSearch,query) as Promise<GlobalSearchResult>,
  ping: () => ipcRenderer.invoke(IPC_CHANNELS.appPing) as Promise<{ ok: true }>,
  getVersion: () => ipcRenderer.invoke(IPC_CHANNELS.appGetVersion) as Promise<string>,
  tasks: Object.freeze({
    previewCSV:(input:TaskCSVPreviewInput)=>ipcRenderer.invoke(IPC_CHANNELS.tasksPreviewCSV,input) as Promise<TaskCSVPreview>,
    importCSV:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.tasksImportCSV,id) as Promise<TaskCSVImportResult>,
    cancelCSV:()=>ipcRenderer.invoke(IPC_CHANNELS.tasksCancelCSV) as Promise<void>,
    exportCSV:()=>ipcRenderer.invoke(IPC_CHANNELS.tasksExportCSV) as Promise<TaskCSVExportResult>,
    setStatus:(input:TaskStatusUpdate)=>
      ipcRenderer.invoke(IPC_CHANNELS.tasksStatus,input) as Promise<LocalTask>,
    dependencies:(taskId:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.taskDependenciesList,taskId) as Promise<TaskDependency[]>,
    mutateDependency:(input:TaskDependencyMutation)=>
      ipcRenderer.invoke(IPC_CHANNELS.taskDependenciesMutate,input) as Promise<TaskDependency[]>,
    attachments:(taskId:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.taskAttachmentsList,taskId) as Promise<TaskAttachment[]>,
    pickAttachment:(taskId:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.taskAttachmentsPick,taskId) as Promise<TaskAttachment[]|null>,
    exportAttachment:(ref:TaskAttachmentRef)=>
      ipcRenderer.invoke(IPC_CHANNELS.taskAttachmentsExport,ref) as Promise<boolean>,
    removeAttachment:(ref:TaskAttachmentRef)=>
      ipcRenderer.invoke(IPC_CHANNELS.taskAttachmentsRemove,ref) as Promise<TaskAttachment[]>,
    estimate:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.taskEstimateRead,id) as Promise<number|null>,
    updateEstimate:(input:TaskEstimateUpdate)=>
      ipcRenderer.invoke(IPC_CHANNELS.taskEstimateUpdate,input) as Promise<number|null>,
    subtasks:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.taskSubtasksList,id) as Promise<LocalSubtask[]>,
    mutateSubtask:(input:SubtaskMutation)=>
      ipcRenderer.invoke(IPC_CHANNELS.taskSubtasksMutate,input) as Promise<LocalSubtask[]>,
    list: () => ipcRenderer.invoke(IPC_CHANNELS.tasksList) as Promise<LocalTask[]>,
    create: (input: CreateTaskInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.tasksCreate, input) as Promise<LocalTask>,
    update: (input: UpdateTaskInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.tasksUpdate, input) as Promise<LocalTask>,
    remove: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.tasksRemove, id) as Promise<boolean>,
    visibility: (id: string, visible: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.tasksVisibility, { id, visible }) as Promise<boolean>,
  }),
  mail: Object.freeze({
    status: () => ipcRenderer.invoke(IPC_CHANNELS.mailStatus) as Promise<MailSyncState>,
    inboxAIStatus: () => ipcRenderer.invoke(IPC_CHANNELS.mailInboxAIStatus) as Promise<MailInboxAIStatus | null>,
    setInboxAI: (input: MailInboxAIStatus) => ipcRenderer.invoke(IPC_CHANNELS.mailInboxAISet, input) as Promise<MailInboxAIStatus>,
    readTriage:(source:MailTriageSource)=>ipcRenderer.invoke(IPC_CHANNELS.mailTriageRead,source) as Promise<MailTriageNote|null>,
    writeTriage:(input:MailTriageMutation)=>ipcRenderer.invoke(IPC_CHANNELS.mailTriageWrite,input) as Promise<MailTriageNote|null>,
    connect: (input: CampusMailConnectInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailConnect, input) as Promise<MailSyncState>,
    list: () => ipcRenderer.invoke(IPC_CHANNELS.mailList) as Promise<MailRecord[]>,
    folders: () => ipcRenderer.invoke(IPC_CHANNELS.mailFolders) as Promise<MailFolderChoice[]>,
    previewFolder: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.mailFolderPreview, id) as Promise<MailFolderHeader[]>,
    folderAIPrepare:(ids:string[])=>ipcRenderer.invoke(IPC_CHANNELS.mailFolderAIPrepare,ids) as Promise<AIPreview>,
    folderAIConfirm:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.mailFolderAIConfirm,id) as Promise<MailFolderAIResult>,
    folderAICancel:(clear=false)=>ipcRenderer.invoke(IPC_CHANNELS.mailFolderAICancel,clear) as Promise<void>,
    readBody: (record: MailRecord) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailReadBody, record) as Promise<string>,
    saveIncomingAttachment: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailSaveIncomingAttachment,id) as Promise<boolean>,
    previewIncomingAttachments: (record: MailRecord) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailPreviewIncomingAttachments, record) as Promise<MailIncomingAttachment[] | null>,
    deriveDraft: (mode:"reply-all"|"forward",record:MailRecord) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailDeriveDraft,mode,record) as Promise<import("../shared/mail-model").MailDraft|null>,
    savedDrafts: () => ipcRenderer.invoke(IPC_CHANNELS.mailSavedDrafts) as Promise<MailSavedDraft[]>,
    saveDraft: (draft: MailDraftSaveInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailSaveDraft, draft) as Promise<MailSavedDraft>,
    deleteDraft: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.mailDeleteDraft, id) as Promise<{deleted:true}>,
    confirmCalendarCandidate:(input:MailCalendarRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.mailCalendarConfirm,input) as Promise<MailCalendarAcceptance>,
    candidates: () => ipcRenderer.invoke(IPC_CHANNELS.mailCandidates) as Promise<MailCandidate[]>,
    replyAI: Object.freeze({
      load: (source: MailReplySourceChoice) =>
        ipcRenderer.invoke(IPC_CHANNELS.mailReplyLoad,source) as Promise<MailReplySourcePreview|null>,
      prepare: (request: MailReplyPrepareInput) =>
        ipcRenderer.invoke(IPC_CHANNELS.mailReplyPrepare,request) as Promise<AIPreview>,
      confirm: (id: string) =>
        ipcRenderer.invoke(IPC_CHANNELS.mailReplyConfirm,id) as Promise<MailReplySuggestion|null>,
      cancel: () => ipcRenderer.invoke(IPC_CHANNELS.mailReplyCancel) as Promise<void>,
    }),
    editAI: Object.freeze({
      prepare:(request:MailAIEditRequest)=>ipcRenderer.invoke(IPC_CHANNELS.mailEditPrepare,request) as Promise<AIPreview>,
      confirm:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.mailEditConfirm,id) as Promise<MailReplySuggestion|null>,
      cancel:()=>ipcRenderer.invoke(IPC_CHANNELS.mailEditCancel) as Promise<void>,
    }),
    aiPrepare: (selection:MailAISelection) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailAIPrepare,selection) as Promise<AIPreview>,
    aiConfirm: (approvalId:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailAIConfirm,approvalId) as Promise<MailAIReview>,
    aiApply: (input:MailAIApply) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailAIApply,input) as Promise<MailCandidateChoiceResult>,
    aiCancel: () =>
      ipcRenderer.invoke(IPC_CHANNELS.mailAICancel) as Promise<{canceled:true}>,
    reviewCandidate: (choice: MailCandidateChoice) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailReviewCandidate, choice) as Promise<MailCandidateChoiceResult>,
    syncNow: () => ipcRenderer.invoke(IPC_CHANNELS.mailSyncNow) as Promise<MailSyncState>,
    disconnect: () =>
      ipcRenderer.invoke(IPC_CHANNELS.mailDisconnect) as Promise<{disconnected:true}>,
    pickAttachment: () =>
      ipcRenderer.invoke(IPC_CHANNELS.mailPickAttachment) as Promise<MailAttachment[]>,
    removeAttachment: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailRemoveAttachment, id) as Promise<MailAttachment[]>,
    cancelCompose: (keepAttachments: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailCancelCompose, keepAttachments) as Promise<void>,
    prepareSend: (draft: MailSendRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailPrepareSend, draft) as Promise<MailSendPreview>,
    confirmSend: (confirmationId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailConfirmSend, confirmationId) as Promise<MailConfirmResult>,
    submissions: () => ipcRenderer.invoke(IPC_CHANNELS.mailSubmissions) as Promise<MailSubmission[]>,
    reconcileSubmission: (id:string,choice:MailReconcileChoice) =>
      ipcRenderer.invoke(IPC_CHANNELS.mailSubmissionReconcile,id,choice) as Promise<boolean>,
    onSyncUpdated: (listener: () => void) => {
      const handler = () => listener();
      ipcRenderer.on(IPC_CHANNELS.mailSyncUpdated, handler);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.mailSyncUpdated, handler);
    },
  }),
  cloud: Object.freeze({
    status: () => ipcRenderer.invoke(IPC_CHANNELS.cloudStatus) as Promise<CloudSessionStatus>,
    configure: (input: CloudProjectConfig) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudConfigure, input) as Promise<CloudSessionStatus>,
    login: (input: CloudCredentials) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudLogin, input) as Promise<CloudSessionStatus>,
    signup: (input: CloudCredentials) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudSignup, input) as Promise<{emailVerificationRequired:true}>,
    logout: () => ipcRenderer.invoke(IPC_CHANNELS.cloudLogout) as Promise<CloudSessionStatus>,
    clearTeamHistory: (confirmation:"ERASE_CURRENT_TEAM_CACHE") =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudClearTeamHistory,confirmation) as Promise<{workspaces:number;checkpointed:boolean}>,
    workspaces: () => ipcRenderer.invoke(IPC_CHANNELS.cloudWorkspaces) as Promise<SharedWorkspace[]>,
    createWorkspace: (name: string, displayName: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudCreateWorkspace, name, displayName) as Promise<string>,
    leaveWorkspace: (workspaceId:string,confirmation:"LEAVE_WORKSPACE") =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudLeaveWorkspace,workspaceId,confirmation) as Promise<{left:boolean;cacheCleared:boolean}>,
    revokeMember: (workspaceId:string,userId:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudRevokeMember, workspaceId, userId) as Promise<{revoked:true}>,
    createInvite: (workspaceId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudCreateInvite, workspaceId) as Promise<string>,
    joinWorkspace: (token: string, displayName: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudJoinWorkspace, token, displayName) as Promise<string>,
    members: (workspaceId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudMembers, workspaceId) as Promise<SharedMember[]>,
    messages: (workspaceId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudMessages, workspaceId) as Promise<SharedMessage[]>,
    workspaceHistoryOlder:(workspaceId:string,kind:"message"|"task",
      before:WorkspaceHistoryMarker|null) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudWorkspaceHistoryOlder,workspaceId,kind,before) as Promise<WorkspaceHistoryItems<SharedMessage|SharedTask>>,
    workspaceSnapshot: (workspaceId:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudWorkspaceSnapshot,workspaceId) as Promise<SharedWorkspaceSnapshot>,
    watchWorkspace: (workspaceId:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudWatchWorkspace,workspaceId) as Promise<WorkspaceLiveUpdate>,
    stopWorkspaceWatch: (workspaceId:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudStopWorkspaceWatch,workspaceId) as Promise<{stopped:true}>,
    onWorkspaceLiveUpdated:(listener:(state:WorkspaceLiveUpdate)=>void)=>{
      const handler=(_event:Electron.IpcRendererEvent,payload:WorkspaceLiveUpdate)=>listener(payload);
      ipcRenderer.on(IPC_CHANNELS.cloudWorkspaceLiveUpdated,handler);
      return ()=>ipcRenderer.removeListener(IPC_CHANNELS.cloudWorkspaceLiveUpdated,handler);
    },
    sendMessage: (workspaceId: string, draft:SharedTextDraft) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudSendMessage,workspaceId,draft) as Promise<SharedTextSendResult>,
    tasks: (workspaceId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTasks, workspaceId) as Promise<SharedTask[]>,
    createTask: (workspaceId: string, input: SharedTaskInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudCreateTask, workspaceId, input) as Promise<SharedTask>,
    reassignTaskLead:(workspace:string,input:SharedTaskLeadRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudReassignTaskLead,workspace,input) as Promise<SharedTaskLeadResult>,
    claimTask:(workspaceId:string,taskId:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudClaimTask,workspaceId,taskId) as Promise<SharedTaskClaimResult>,
    mySharedTasks:()=>ipcRenderer.invoke(IPC_CHANNELS.cloudMySharedTasks) as Promise<MySharedTaskPreview>,
    taskAttachments:(workspace:string,task:string,input:TeamTaskAttachmentRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTaskAttachments,workspace,task,input) as Promise<TeamTaskAttachmentResult>,
    chatFileSend:(workspace:string,input:ChatFileMessageDraft)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudChatFileSend,workspace,input) as Promise<ChatFileSendResult>,
    chatFiles:(workspace:string,ids:string[])=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudChatFiles,workspace,ids) as Promise<ChatFilesResult>,
    chatFileSave:(workspace:string,message:string,file:string,name:string,digest:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudChatFileSave,workspace,message,file,name,digest) as Promise<boolean>,
    taskAttachmentSave:(workspace:string,task:string,link:string,file:string,name:string,digest:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTaskAttachmentSave,workspace,task,link,file,name,digest) as Promise<boolean>,
    teamFiles:(workspace:string)=>ipcRenderer.invoke(IPC_CHANNELS.cloudTeamFiles,workspace) as Promise<TeamFilesResult>,
    teamFilePick:(workspace:string,folder:string|null,audience:TeamFileAudience)=>ipcRenderer.invoke(IPC_CHANNELS.cloudTeamFilePick,workspace,folder,audience) as Promise<TeamFileChoice|null>,
    teamFileConfirm:(workspace:string,id:string)=>ipcRenderer.invoke(IPC_CHANNELS.cloudTeamFileConfirm,workspace,id) as Promise<TeamFilesResult>,
    teamFileCancel:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.cloudTeamFileCancel,id) as Promise<void>,
    teamFileSave:(workspace:string,id:string,filename:string,digest:string)=>ipcRenderer.invoke(IPC_CHANNELS.cloudTeamFileSave,workspace,id,filename,digest) as Promise<boolean>,
    teamFileWithdraw:(workspace:string,id:string)=>ipcRenderer.invoke(IPC_CHANNELS.cloudTeamFileWithdraw,workspace,id) as Promise<TeamFilesResult>,
    knowledgeCollectionPreview:(workspace:string,input:CollectionSelection)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudCollectionPreview,workspace,input) as Promise<CollectionPreview>,
    knowledgeCollections:(workspace:string,input:CollectionRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudKnowledgeCollections,workspace,input) as Promise<CollectionResult>,
    teamKnowledgeEdit:(workspaceId:string,input:TeamKnowledgeEditRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTeamKnowledgeEdit,workspaceId,input) as Promise<TeamKnowledgeEditResult>,
    teamKnowledgePreview:(workspaceId:string,input:KnowledgeShareSelection)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudKnowledgePreview,workspaceId,input) as Promise<KnowledgeSharePreview>,
    teamKnowledge:(workspaceId:string,input:TeamKnowledgeRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTeamKnowledge,workspaceId,input) as Promise<TeamKnowledgeResult>,
    teamAvailability:(workspaceId:string,from:string,until:string,request:TeamAvailabilityRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTeamAvailability,workspaceId,from,until,request) as Promise<TeamAvailabilityResult>,
    milestoneWeek:(workspaceId:string,week:string,request:SharedMilestoneRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudMilestoneWeek,workspaceId,week,request) as Promise<SharedMilestoneResult>,
    taskParticipants:(workspaceId:string,taskId:string,expected:string[],participants:string[])=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTaskParticipants,workspaceId,taskId,expected,participants) as Promise<SharedTaskParticipantsResult>,
    taskChecklist:(workspaceId:string,taskId:string,request:SharedChecklistRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTaskChecklist,workspaceId,taskId,request) as Promise<SharedChecklistResult>,
    taskComments:(workspaceId:string,taskId:string,request:SharedTaskCommentRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTaskComments,workspaceId,taskId,request) as Promise<SharedTaskCommentResult>,
    taskReview:(workspaceId:string,taskId:string,request:SharedTaskReviewRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.cloudTaskReview,workspaceId,taskId,request) as Promise<SharedTaskReviewResult>,
    markTask: (workspaceId: string, taskId: string, completed: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudMarkTask, workspaceId, taskId, completed) as Promise<SharedTask>,
    filesOverview:() =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileOverview) as Promise<PersonalFilesOverview>,
    stageFiles:() =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileStage,null) as Promise<StagedPersonalFile[]|null>,
    stageFile:(replace:{fileId:string;version:number}) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileStage,replace) as Promise<StagedPersonalFile|null>,
    recoverLocalFile:(fileId:string,mode:"copy"|"rebase"|"finish",reviewedVersion?:number) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileRecoverLocal,fileId,mode,reviewedVersion) as Promise<void>,
    uploadFile:(fileId:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileUpload,fileId) as Promise<{status:"uploaded"|"conflict"|"cancelled";version:number|null}>,
    stopLocalFile:(fileId:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileStopLocal,fileId) as Promise<{stopped:true}>,
    downloadFile:(fileId:string,version:number) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileDownload,fileId,version) as Promise<{path:string;bytes:number}>,
    linkLocalFile:(fileId:string,version:number) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileLinkLocal,fileId,version) as Promise<{linked:true}|null>,
    revealLocalFile:(fileId:string,version:number) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileRevealLocal,fileId,version) as Promise<{revealed:true}>,
    unlinkLocalFile:(fileId:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileUnlinkLocal,fileId) as Promise<{unlinked:boolean}>,
    deleteRemoteFile:(fileId:string,version:number) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudFileDelete,fileId,version) as Promise<{status:"deleted"|"conflict"|"cancelled";version:number|null}>,
    syncPersonalNow: () =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudPersonalSyncNow) as Promise<PersonalSyncRunResult>,
    personalSyncCandidates: () =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudPersonalSyncCandidates) as Promise<PersonalSyncCandidate[]>,
    setPersonalTaskSync: (id:string,enabled:boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudSetPersonalTaskSync,{id,enabled}) as Promise<{saved:true}>,
    setManualEventSync: (id:string,enabled:boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudSetManualEventSync,{id,enabled}) as Promise<{saved:true}>,
    reviewPersonalSyncDeviceReplacement: () =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudReviewPersonalSyncDeviceReplacement) as Promise<PersonalSyncDeviceReplacementReview>,
    confirmPersonalSyncDeviceReplacement: (input:PersonalSyncDeviceReplacementRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudConfirmPersonalSyncDeviceReplacement,input) as Promise<{replaced:true}>,
    inspectPersonalSyncRecovery: () =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudInspectPersonalSyncRecovery) as Promise<PersonalSyncRecoveryHealth>,
    reviewPersonalSyncReceipts: () =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudReviewPersonalSyncReceipts) as Promise<PersonalSyncReceiptReview>,
    discardPersonalSyncReceiptReview: () =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudDiscardPersonalSyncReceiptReview) as Promise<{cancelled:true}>,
    reconcilePersonalSyncReceipts: (input:PersonalSyncReceiptConfirmation) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudReconcilePersonalSyncReceipts,input) as Promise<PersonalSyncReceiptReconcileResult>,
    personalSyncConflicts: () =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudPersonalSyncConflicts) as Promise<PersonalSyncConflictRecord[]>,
    personalSyncLegacyReview:() =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudPersonalSyncLegacyReview) as Promise<PersonalSyncLegacyReview>,
    adoptPersonalSyncLegacy:(input:PersonalSyncLegacyAdoptionRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudAdoptPersonalSyncLegacy,input) as Promise<{saved:true}>,
    resolvePersonalSyncConflict:(input:PersonalSyncResolutionRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.cloudResolvePersonalSyncConflict,input) as Promise<{resolved:true;choice:"keep-local"|"use-remote"}>,
  }),
  notionImport:Object.freeze<NotionBridge>({
    status:()=>ipcRenderer.invoke(IPC_CHANNELS.notionImportStatus),
    connect:token=>ipcRenderer.invoke(IPC_CHANNELS.notionImportConnect,token),
    disconnect:()=>ipcRenderer.invoke(IPC_CHANNELS.notionImportDisconnect),
    columns:id=>ipcRenderer.invoke(IPC_CHANNELS.notionImportColumns,id),
    preview:input=>ipcRenderer.invoke(IPC_CHANNELS.notionImportPreview,input),
    commit:(id,rows)=>ipcRenderer.invoke(IPC_CHANNELS.notionImportCommit,id,rows),
    cancel:()=>ipcRenderer.invoke(IPC_CHANNELS.notionImportCancel),
  }),
  jAccountTimetable:Object.freeze<JAccountTimetableBridge>({
    status:()=>ipcRenderer.invoke(IPC_CHANNELS.jAccountTimetableStatus),
    read:term=>ipcRenderer.invoke(IPC_CHANNELS.jAccountTimetableRead,term),
    cancel:()=>ipcRenderer.invoke(IPC_CHANNELS.jAccountTimetableCancel),
  }),
  googleCalendar:Object.freeze<GoogleCalendarBridge>({
    status:()=>ipcRenderer.invoke(IPC_CHANNELS.googleCalendarStatus),
    connect:()=>ipcRenderer.invoke(IPC_CHANNELS.googleCalendarConnect),
    sync:()=>ipcRenderer.invoke(IPC_CHANNELS.googleCalendarSync),
    cancel:()=>ipcRenderer.invoke(IPC_CHANNELS.googleCalendarCancel),
    disconnect:()=>ipcRenderer.invoke(IPC_CHANNELS.googleCalendarDisconnect),
  }),
  outlookCalendar:Object.freeze<GoogleCalendarBridge>({
    status:()=>ipcRenderer.invoke(IPC_CHANNELS.outlookCalendarStatus),
    connect:()=>ipcRenderer.invoke(IPC_CHANNELS.outlookCalendarConnect),
    sync:()=>ipcRenderer.invoke(IPC_CHANNELS.outlookCalendarSync),
    cancel:()=>ipcRenderer.invoke(IPC_CHANNELS.outlookCalendarCancel),
    disconnect:()=>ipcRenderer.invoke(IPC_CHANNELS.outlookCalendarDisconnect),
  }),
  canvas: Object.freeze({
    status: () => ipcRenderer.invoke(IPC_CHANNELS.canvasStatus) as Promise<CanvasConnectionStatus>,
    openManaged: () => ipcRenderer.invoke(IPC_CHANNELS.canvasManagedOpen) as Promise<CanvasManagedOpenResult>,
    verifyManaged: () => ipcRenderer.invoke(IPC_CHANNELS.canvasManagedVerify) as Promise<{ status: CanvasConnectionStatus; courses: CanvasCourse[]; needsSchoolApproval?: true }>,
    connect: (input: CanvasPersonalTokenInput) => ipcRenderer.invoke(IPC_CHANNELS.canvasConnect, input) as Promise<{ status: CanvasConnectionStatus; courses: CanvasCourse[] }>,
    courses: () => ipcRenderer.invoke(IPC_CHANNELS.canvasCourses) as Promise<CanvasCourse[]>,
    assignments: (courseId: number) => ipcRenderer.invoke(IPC_CHANNELS.canvasAssignments, courseId) as Promise<CanvasAssignment[]>,
    disconnect: () => ipcRenderer.invoke(IPC_CHANNELS.canvasDisconnect) as Promise<{ disconnected: true }>,
    syncNow: () => ipcRenderer.invoke(IPC_CHANNELS.canvasSyncNow) as Promise<CanvasAutoSyncSummary>,
    syncStatus: () => ipcRenderer.invoke(IPC_CHANNELS.canvasSyncStatus) as Promise<CanvasAutoSyncSummary>,
    courseSettings: () => ipcRenderer.invoke(IPC_CHANNELS.canvasCourseSettings) as Promise<CanvasCourseSetting[]>,
    setCourseEnabled: (courseId: number, enabled: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.canvasSetCourseEnabled, {courseId, enabled}) as Promise<{saved: true}>,
    onSyncUpdated: (listener: () => void) => {
      const handler = () => listener();
      ipcRenderer.on(IPC_CHANNELS.canvasSyncUpdated, handler);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.canvasSyncUpdated, handler);
    },
    imported: (courseId: number) => ipcRenderer.invoke(IPC_CHANNELS.canvasImported, courseId) as Promise<number[]>,
    importAssignment: (courseId: number, assignmentId: number) => ipcRenderer.invoke(IPC_CHANNELS.canvasImportAssignment, courseId, assignmentId) as Promise<CanvasImportResult>,
    syncCourse: (courseId: number) => ipcRenderer.invoke(IPC_CHANNELS.canvasSyncCourse, courseId) as Promise<CanvasSyncResult>,
  }),
  ai: Object.freeze({
    status: () => ipcRenderer.invoke(IPC_CHANNELS.aiStatus) as Promise<AIStatus>,
    connect: (settings: AIConnectInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.aiConnect,settings) as Promise<AIStatus>,
    disconnect: () => ipcRenderer.invoke(IPC_CHANNELS.aiDisconnect) as Promise<AIStatus>,
    prepare: (prompt: string) => ipcRenderer.invoke(IPC_CHANNELS.aiPrepare,prompt) as Promise<AIPreview>,
    confirm: (approvalId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.aiConfirm,approvalId) as Promise<AIAnswer>,
    cancel: () => ipcRenderer.invoke(IPC_CHANNELS.aiCancel) as Promise<AIStatus>,
    graphEdge:Object.freeze({
      prepare:(input:AIGraphEdgePair)=>ipcRenderer.invoke(IPC_CHANNELS.aiGraphEdgePrepare,input) as Promise<AIPreview>,
      confirm:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.aiGraphEdgeConfirm,id) as Promise<AIGraphEdgeDraft>,
      save:(input:AIGraphEdgeSave)=>ipcRenderer.invoke(IPC_CHANNELS.aiGraphEdgeSave,input) as Promise<GraphEdge>,
      cancel:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.aiGraphEdgeCancel,id) as Promise<{cancelled:true}>,
    }),
    graphDraft:Object.freeze({
      prepare:(input:AIGraphSource)=>ipcRenderer.invoke(IPC_CHANNELS.aiGraphDraftPrepare,input) as Promise<AIPreview>,
      confirm:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.aiGraphDraftConfirm,id) as Promise<AIGraphDraft>,
      save:(input:AIGraphSave)=>ipcRenderer.invoke(IPC_CHANNELS.aiGraphDraftSave,input) as Promise<GraphNode>,
      cancel:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.aiGraphDraftCancel,id) as Promise<{cancelled:true}>,
    }),
    reviewCard:Object.freeze({
      prepare:(input:AIReviewSelection)=>ipcRenderer.invoke(IPC_CHANNELS.aiReviewCardPrepare,input) as Promise<AIPreview>,
      confirm:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.aiReviewCardConfirm,id) as Promise<AIReviewDraft>,
      save:(input:AIReviewSave)=>ipcRenderer.invoke(IPC_CHANNELS.aiReviewCardSave,input) as Promise<KnowledgeReviewCard>,
      cancel:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.aiReviewCardCancel,id) as Promise<{cancelled:true}>,
    }),
    goal:{
      prepare:(input:GoalInput)=>ipcRenderer.invoke(IPC_CHANNELS.aiGoalPrepare,input) as Promise<AIPreview>,
      confirm:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.aiGoalConfirm,id) as Promise<GoalDraft>,
      apply:(input:GoalApplyInput)=>ipcRenderer.invoke(IPC_CHANNELS.aiGoalApply,input) as Promise<LocalTask[]>,
      cancel:()=>ipcRenderer.invoke(IPC_CHANNELS.aiGoalCancel) as Promise<{cancelled:true}>,
    },
    planPrepare: (selection: AIPlanPrepareInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.aiPlanPrepare,selection) as Promise<AIPreview>,
    planConfirm: (approvalId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.aiPlanConfirm,approvalId) as Promise<AIPlanAccepted>,
    planCancel:()=>ipcRenderer.invoke(IPC_CHANNELS.aiPlanCancel) as Promise<{cancelled:true}>,
    knowledge:Object.freeze({
      prepare:(input:AIProjectKnowledgePrepareInput)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectKnowledgePrepare,input) as Promise<AIPreview>,
      confirm:(approvalId:string)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectKnowledgeConfirm,approvalId) as Promise<AIProjectKnowledgeAccepted>,
      cancel:()=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectKnowledgeCancel) as Promise<{cancelled:true}>,
    }),
    context:Object.freeze({
      catalog:(includeCalendar=false,team:string|null=null)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectContextCatalog,includeCalendar,team) as Promise<ContextSource[]>,
      prepare:(input:ContextPrepareInput)=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectContextPrepare,input) as Promise<AIPreview>,
      confirm:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectContextConfirm,id) as Promise<ContextAccepted>,
      createTask:(input:ContextTaskCreateInput)=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectContextCreateTask,input) as Promise<LocalTask|null>,
      cancel:()=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectContextCancel) as Promise<{cancelled:true}>,
    }),
    folders:Object.freeze<AIProjectFolderBridge>({
      status:id=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectFolderStatus,id),
      choose:(id,source)=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectFolderChoose,id,source),
      read:(id,file)=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectFolderRead,id,file),
      revoke:id=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectFolderRevoke,id),
    }),
    folderQuestion:Object.freeze<AIFolderQuestionBridge>({
      prepare:input=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectFolderQuestionPrepare,input),
      confirm:(id,approval)=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectFolderQuestionConfirm,id,approval),
      cancel:id=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectFolderQuestionCancel,id),
    }),
    projects:Object.freeze({
      list:()=>ipcRenderer.invoke(IPC_CHANNELS.aiProjectsList) as Promise<AIProject[]>,
      create:(input:AIProjectCreateInput)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectCreate,input) as Promise<AIProject>,
      rename:(input:AIProjectRenameInput)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectRename,input) as Promise<AIProject>,
      archive:(id:string)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectArchive,id) as Promise<AIProject>,
      sourceGrants:(id:string)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectSourceGrants,id) as Promise<AIProjectSourceGrant[]>,
      setSourceGrant:(input:AIProjectSourceGrantInput)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectSetSourceGrant,input) as Promise<AIProjectSourceGrant>,
      revokeSourceGrant:(input:AIProjectSourceRevokeInput)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectRevokeSourceGrant,input) as Promise<{revoked:boolean}>,
      actionGrants:(id:string)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectActionGrants,id) as Promise<AIProjectActionGrant[]>,
      setActionGrant:(input:AIProjectActionGrantInput)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectSetActionGrant,input) as Promise<AIProjectActionGrant>,
      audit:(id:string)=>
        ipcRenderer.invoke(IPC_CHANNELS.aiProjectAudit,id) as Promise<AIProjectAuditEvent[]>,
    }),
  }),
  calendar: Object.freeze({
    list:()=>ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarList) as Promise<CalendarDisplayEvent[]>,
    setCanvasVisibility:(input:{id:string;visible:boolean})=>
      ipcRenderer.invoke(IPC_CHANNELS.canvasCalendarVisibility,input) as Promise<boolean>,
    create:(input:CreateFixedEventInput)=>
      ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarCreate,input) as Promise<FixedEvent[]>,
    remove:(id:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarDelete,id) as Promise<boolean>,
    edit:(input:EditFixedEventInput)=>
      ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarEdit,input) as Promise<FixedEvent>,
    removeSeries:(id:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarDeleteSeries,id) as Promise<number>,
    editSeries:(input:EditFixedSeriesInput)=>
      ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarEditSeries,input) as Promise<FixedEvent[]>,
    setReminders:(input:{id:string;minutes:number[]})=>
      ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarReminders,input) as Promise<void>,
    listDeleted:()=>ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarDeletedList) as Promise<DeletedFixedEventBatch[]>,
    restoreDeleted:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarDeletedRestore,id) as Promise<number>,
    discardDeleted:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarDeletedDiscard,id) as Promise<boolean>,
    previewICS:()=>ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarPreviewICS) as Promise<ICSPreview|null>,
    confirmICS:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarConfirmICS,id) as Promise<ICSImportResult>,
    cancelICS:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarCancelICS,id) as Promise<{canceled:boolean}>,
    exportICS:(includeDetails=false)=>ipcRenderer.invoke(IPC_CHANNELS.fixedCalendarExportICS,includeDetails) as Promise<ICSExportResult>,
  }),
  planning: Object.freeze({
    generate: (settings: PlanningSettings) =>
      ipcRenderer.invoke(IPC_CHANNELS.planningGenerate,settings) as Promise<PlanProposal>,
    proposals: () => ipcRenderer.invoke(IPC_CHANNELS.planningProposals) as Promise<PlanProposal[]>,
    blocks: () => ipcRenderer.invoke(IPC_CHANNELS.planningBlocks) as Promise<PlanBlock[]>,
    batches: () => ipcRenderer.invoke(IPC_CHANNELS.planningBatches) as Promise<AppliedPlanBatch[]>,
    apply: (selection: ApplyPlanRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.planningApply,selection) as Promise<AppliedPlanBatch>,
    undo: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.planningUndo,id) as Promise<boolean>,
    manualCreate: (input: ManualBlockInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.planningManualCreate,input) as Promise<PlanBlock>,
    editBlock: (input: CommittedBlockEditInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.planningBlockUpdate,input) as Promise<PlanBlock>,
    removeBlock: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.planningBlockRemove,id) as Promise<boolean>,
  }),
  knowledge: Object.freeze({
    graph: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraph) as Promise<KnowledgeGraphSnapshot>,
    createNode: (input:GraphNodeInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphCreateNode,input) as Promise<GraphNode>,
    editNode: (input:GraphNodeEdit) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphEditNode,input) as Promise<GraphNode>,
    previewGraphLinks:(id:string)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphLinkPreview,id) as Promise<GraphLinkSuggestion[]>,
    confirmGraphLink:(input:GraphLinkConfirm)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphLinkConfirm,input) as Promise<GraphEdge>,
    previewGraphMerge:(input:GraphMergeInput)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphMergePreview,input) as Promise<GraphMergePreview>,
    confirmGraphMerge:(input:GraphMergeConfirm)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphMergeConfirm,input) as Promise<GraphNode>,
    deleteNode: (id:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphDeleteNode,id) as Promise<boolean>,
    createEdge: (input:GraphEdgeInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphCreateEdge,input) as Promise<GraphEdge>,
    editEdge: (input:GraphEdgeEdit) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphEditEdge,input) as Promise<GraphEdge>,
    deleteEdge: (id:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeGraphDeleteEdge,id) as Promise<boolean>,
    documents: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeDocuments) as Promise<KnowledgeDocument[]>,
    editLocalNote:(input:LocalNoteEdit)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeEditLocalNote,input) as Promise<{document:KnowledgeDocument;changed:boolean}>,
    exportTranscript:(input:import("../shared/timed-transcript").TranscriptCorrection)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeExportTranscript,input) as Promise<{saved:boolean}>,
    transcribeRecording:(language:import("../shared/local-transcription-model").AsrLanguage)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeTranscribeWav,language) as Promise<import("../shared/local-transcription-model").AsrResult>,
    cancelTranscription:()=>ipcRenderer.invoke(IPC_CHANNELS.knowledgeCancelTranscription) as Promise<boolean>,
    ocrImage:(language:import("../shared/local-ocr-model").OcrLanguage,kind?:"image"|"pdf")=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeOcrImage,language,kind) as Promise<{document:KnowledgeDocument;changed:boolean}|null>,
    cancelOcr:()=>ipcRenderer.invoke(IPC_CHANNELS.knowledgeCancelOcr) as Promise<boolean>,
    previewOcrImage:(source:string|{id:string;pageNumber:number})=>ipcRenderer.invoke(IPC_CHANNELS.knowledgePreviewOcrImage,source) as Promise<string|null>,
    exportText:(input:{id:string;expectedRevision:number})=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeExportText,input) as Promise<{saved:boolean}>,
    get: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.knowledgeGet,id) as Promise<KnowledgeSnapshot>,
    passage: (id: string, ordinal: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgePassage,id,ordinal) as Promise<KnowledgePassage>,
    importWebExcerpt:(input:import("../shared/web-excerpt").WebExcerptInput)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeImportWebExcerpt,input) as Promise<{document:KnowledgeDocument;changed:boolean}>,
    importFile: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeImport) as Promise<{document:KnowledgeDocument;changed:boolean}|null>,
    importBatch: () =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeBatchImport) as Promise<KnowledgeBatchImportResult|null>,
    previewFolder:()=>ipcRenderer.invoke(IPC_CHANNELS.knowledgeFolderPreview) as Promise<KnowledgeFolderPreview|null>,
    confirmFolder:(input:KnowledgeFolderSelection)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeFolderConfirm,input) as Promise<KnowledgeBatchImportResult>,
    cancelFolder:()=>ipcRenderer.invoke(IPC_CHANNELS.knowledgeFolderCancel) as Promise<void>,
    relinkSource:(input:KnowledgeSourceRelinkRequest)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeRelinkSource,input) as Promise<KnowledgeSourceRelinkResult>,
    auditSources: (ids:string[]) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeAuditSources,ids) as Promise<KnowledgeSourceAuditEntry[]>,
    refreshSources: (consent:boolean,items:KnowledgeSourceRefreshRequest[]) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeRefreshSources,consent,items) as
        Promise<KnowledgeSourceRefreshResult>,
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.knowledgeDelete,id) as Promise<boolean>,
    search: (query:string, mode:KnowledgeSearchMode="auto") =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeSearch,query,mode) as Promise<KnowledgeSearchReport>,
    checkNeuralRuntime:()=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeNeuralRuntimeCheck) as Promise<KnowledgeNeuralRuntimeStatus>,
    embeddingStatus: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeEmbeddingStatus) as Promise<KnowledgeEmbeddingStatus>,
    importOfflineModel: (acknowledged:boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeImportOfflineModel,acknowledged) as
        Promise<KnowledgeEmbeddingStatus|null>,
    importNeuralModel: (accepted:boolean,kind:"e5"|"bge") =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeImportNeuralModel,accepted,kind) as
        Promise<KnowledgeEmbeddingStatus|null>,
    startOfflineIndex: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeStartOfflineIndex) as Promise<KnowledgeEmbeddingStatus>,
    cancelOfflineIndex: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeCancelOfflineIndex) as Promise<KnowledgeEmbeddingStatus>,
    removeOfflineModel: (confirmation:"REMOVE_LOCAL_MODEL_AND_VECTORS") =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeRemoveOfflineModel,confirmation) as
        Promise<KnowledgeEmbeddingStatus>,
    evaluateOfflineModel: (consent:boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeEvaluateOfflineModel,consent) as
        Promise<KnowledgeEvaluationReport|null>,
    exportEvidenceCatalog: (consent:boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeExportEvidenceCatalog,consent) as
        Promise<KnowledgeEvidenceExportResult|null>,
    evidencePage: (offset:number) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeEvidencePage,offset) as
        Promise<KnowledgeEvidenceCatalogPage>,
    saveEvaluationLabels: (consent:boolean,labels:KnowledgeLocalLabels) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeSaveEvaluationLabels,consent,labels) as
        Promise<KnowledgeLabelsSaveResult|null>,
    cards: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeCards) as Promise<KnowledgeReviewCard[]>,
    createCard: (input: ReviewCardInput) => ipcRenderer.invoke(IPC_CHANNELS.knowledgeCreateCard,input) as Promise<KnowledgeReviewCard>,
    editCard: (input:ReviewCardEditInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeEditCard,input) as Promise<KnowledgeReviewCard>,
    rebindCard: (input:ReviewCardRebindInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeRebindCard,input) as Promise<KnowledgeReviewCard>,
    cardEvidenceHistory: (id:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeCardEvidenceHistory,id) as Promise<ReviewCardEvidenceHistory[]>,
    removeCard: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.knowledgeRemoveCard,id) as Promise<boolean>,
    reviewCard: (id: string, rating: ReviewRating, expectedUpdatedAt:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeReviewCard,id,rating,expectedUpdatedAt) as Promise<KnowledgeReviewCard>,
    rescheduleCard:(input:ReviewScheduleInput)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeRescheduleCard,input) as Promise<KnowledgeReviewCard>,
    reviewMistakes:()=>ipcRenderer.invoke(IPC_CHANNELS.knowledgeMistakes) as Promise<ReviewMistake[]>,
    saveReviewMistake:(input:ReviewMistakeSave)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeMistakeSave,input) as Promise<ReviewMistake>,
    removeReviewMistake:(id:string)=>ipcRenderer.invoke(IPC_CHANNELS.knowledgeMistakeRemove,id) as Promise<boolean>,
    confirmReviewTask:(input:ReviewTaskConfirm)=>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeReviewTask,input) as Promise<ReviewTaskResult>,
    progress: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeReviewProgress) as Promise<ReviewProgress>,
  }),
  backup: Object.freeze({
    create: (includeOriginals?:boolean) => ipcRenderer.invoke(IPC_CHANNELS.backupCreate,includeOriginals) as Promise<BackupResult|null>,
    inspect: () => ipcRenderer.invoke(IPC_CHANNELS.backupInspect) as Promise<RecoveryPreview|null>,
    restore: (input:RecoveryConfirmation) =>
      ipcRenderer.invoke(IPC_CHANNELS.backupRestore,input) as Promise<RecoveryResult|null>,
    previewTasks: (reviewId:string) => ipcRenderer.invoke(IPC_CHANNELS.backupTaskPreview,reviewId) as Promise<RecoveryTaskPreview>,
    recoverTasks: (input:RecoveryTaskSelection) =>
      ipcRenderer.invoke(IPC_CHANNELS.backupTaskRecover,input) as Promise<{created:number;skipped:number}|null>,
    cancel: () => ipcRenderer.invoke(IPC_CHANNELS.backupCancel) as Promise<{canceled:true}>,
  }),
  focus: Object.freeze({
    list: () => ipcRenderer.invoke(IPC_CHANNELS.focusList) as Promise<FocusSession[]>,
    exportCSV: () => ipcRenderer.invoke(IPC_CHANNELS.focusExportCSV) as Promise<import("../shared/focus-export").FocusExportResult>,
    finish: (input: FocusCompletionInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.focusFinish, input) as Promise<FocusSession>,
    rename: (input: FocusTitleUpdate) =>
      ipcRenderer.invoke(IPC_CHANNELS.focusRename, input) as Promise<FocusSession>,
    summary: () => ipcRenderer.invoke(IPC_CHANNELS.focusSummary) as Promise<FocusSummary>,
    insights: (timeZone:string) =>
      ipcRenderer.invoke(IPC_CHANNELS.focusInsights,timeZone) as Promise<FocusInsights>,
    guardStart: (input:FocusGuardStartInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.focusGuardStart,input) as Promise<FocusGuardStatus>,
    guardStatus: () =>
      ipcRenderer.invoke(IPC_CHANNELS.focusGuardStatus) as Promise<FocusGuardStatus>,
    guardStop: () =>
      ipcRenderer.invoke(IPC_CHANNELS.focusGuardStop) as Promise<FocusGuardStatus>,
    rewards: () => ipcRenderer.invoke(IPC_CHANNELS.focusRewards) as Promise<FocusRewardOverview>,
    createReward: (input:FocusRewardCreateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.focusRewardCreate,input) as Promise<FocusReward>,
    editReward: (input:FocusRewardEditInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.focusRewardEdit,input) as Promise<FocusReward>,
    redeemReward: (input:FocusRewardRedeemInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.focusRewardRedeem,input) as Promise<FocusRewardRedemption>,

  }),
});

contextBridge.exposeInMainWorld("desktop", desktopApi);
