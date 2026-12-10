import type {MailAIEditRequest} from "../../shared/mail-ai-edit";
import type { CanvasManagedOpenResult } from "../../shared/canvas-pairing-model";
import type {JAccountTimetableBridge} from "../../shared/jaccount-timetable";
import type {MailReplyPrepareInput,MailReplySourceChoice,MailReplySourcePreview,MailReplySuggestion} from "../../shared/mail-ai-reply";
import type {AIProjectFolderBridge,AIFolderQuestionBridge} from "../../shared/ai-project-folder-model";
import type {NotionBridge} from "../../shared/notion-import-model";
import type {GoogleCalendarBridge} from "../../shared/google-calendar-model";
import type {ChatFileMessageDraft,ChatFilesResult,ChatFileSendResult} from "../../shared/team-chat-files";
import type {CollectionPreview,CollectionSelection,CollectionRequest,CollectionResult} from "../../shared/team-knowledge-collections";
import type {TeamTaskAttachmentResult,TeamTaskAttachmentRequest} from "../../shared/team-task-attachments";
import type {TeamFileAudience,TeamFileChoice,TeamFilesResult} from "../../shared/team-files";
import type {TeamKnowledgeEditRequest,TeamKnowledgeEditResult,KnowledgeSharePreview,KnowledgeShareSelection,TeamKnowledgeRequest,TeamKnowledgeResult} from "../../shared/team-knowledge";
import type {ReviewMistake,ReviewMistakeSave} from "../../shared/review-mistake-model";
import type {AIReviewSelection,AIReviewDraft,AIReviewSave} from "../../shared/knowledge-ai-card";
import type {AIGraphSource,AIGraphDraft,AIGraphSave} from "../../shared/knowledge-ai-graph";
import type {AIGraphEdgePair,AIGraphEdgeDraft,AIGraphEdgeSave} from "../../shared/knowledge-ai-graph-edge";
import type {GoalApplyInput,GoalDraft,GoalInput} from "../../shared/ai-goal-model";
import type {MailCalendarAcceptance,MailCalendarRequest} from "../../shared/mail-calendar-candidate";
import type {TaskDependency,TaskDependencyMutation} from "../../shared/task-dependency-model";
import type {TaskStatusUpdate} from "../../shared/local-model";
import type {TaskAttachment,TaskAttachmentRef} from "../../shared/task-attachment-model";
import type {TaskEstimateUpdate} from "../../shared/task-estimate-model";
import type {LocalSubtask,SubtaskMutation} from "../../shared/subtask-model";
/// <reference types="vite/client" />

import type {
  CreateTaskInput, FocusCompletionInput, FocusSession, FocusSummary, FocusInsights, FocusReward, FocusRewardOverview, FocusRewardCreateInput,
  FocusRewardEditInput, FocusRewardRedeemInput, FocusRewardRedemption, FocusGuardStartInput, FocusGuardStatus, FocusTitleUpdate,
  LocalTask, UpdateTaskInput,
} from "../../shared/local-model";

import type { CanvasAssignment, CanvasConnectionStatus, CanvasCourse, CanvasPersonalTokenInput, CanvasImportResult, CanvasSyncResult, CanvasAutoSyncSummary, CanvasCourseSetting } from "../../shared/canvas-model";

import type {
  CampusMailConnectInput, MailAttachment, MailSendRequest, MailRecord, MailSendPreview, MailSyncState, MailFolderChoice, MailFolderHeader, MailInboxAIStatus, MailIncomingAttachment,
  MailDraftSaveInput, MailSavedDraft, MailConfirmResult, MailSubmission, MailReconcileChoice,
} from "../../shared/mail-model";
import type {MailAISelection,MailAIApply,MailAIReview} from "../../shared/mail-ai";
import type {MailTriageMutation,MailTriageNote,MailTriageSource} from "../../shared/mail-triage-note";
import type {MailFolderAIResult} from "../../shared/mail-folder-ai";
import type {RecoveryPreview,RecoveryResult,RecoveryConfirmation,RecoveryTaskPreview,RecoveryTaskSelection} from "../../shared/recovery-model";
import type { MailCandidate, MailCandidateChoice, MailCandidateChoiceResult } from "../../shared/mail-candidates";

import type {WorkspaceHistoryItems,WorkspaceHistoryMarker} from "../../shared/workspace-history-contract";
import type {PersonalFilesOverview,StagedPersonalFile} from "../../shared/personal-file-sync";
import type {
  CloudCredentials, CloudProjectConfig, CloudSessionStatus,
  SharedWorkspace, SharedMember, SharedMessage, SharedTextDraft, SharedTextSendResult, SharedTask, SharedTaskInput, SharedTaskClaimResult, SharedTaskLeadRequest, SharedTaskLeadResult, SharedTaskReviewRequest, SharedTaskReviewResult, MySharedTaskPreview, SharedTaskCommentRequest, SharedTaskCommentResult, SharedChecklistRequest, SharedChecklistResult, SharedMilestoneRequest, SharedMilestoneResult, TeamAvailabilityRequest, TeamAvailabilityResult, SharedTaskParticipantsResult,
  SharedWorkspaceSnapshot, WorkspaceLiveUpdate,
} from "../../shared/cloud-model";
import type {
  PersonalSyncCandidate, PersonalSyncConflictRecord, PersonalSyncRunResult,
  PersonalSyncResolutionRequest, PersonalSyncLegacyReview, PersonalSyncLegacyAdoptionRequest,
  PersonalSyncDeviceReplacementReview, PersonalSyncDeviceReplacementRequest,
  PersonalSyncRecoveryHealth, PersonalSyncReceiptReconcileResult,
  PersonalSyncReceiptReview, PersonalSyncReceiptConfirmation,
} from "../../shared/personal-sync-contract";

import type {
  KnowledgeNeuralRuntimeStatus,
  KnowledgeDocument, KnowledgeSnapshot, KnowledgeSearchMode, KnowledgeSearchReport,
  KnowledgeBatchImportResult, KnowledgeSourceAuditEntry,
  KnowledgeFolderPreview, KnowledgeFolderSelection,
  KnowledgeSourceRelinkRequest, KnowledgeSourceRelinkResult,
  KnowledgeSourceRefreshRequest, KnowledgeSourceRefreshResult,
  KnowledgeReviewCard, ReviewCardInput, ReviewCardEditInput, ReviewCardRebindInput, ReviewScheduleInput,
  ReviewCardEvidenceHistory, ReviewRating, ReviewProgress, BackupResult, KnowledgePassage, KnowledgeEmbeddingStatus, KnowledgeEvaluationReport, KnowledgeEvidenceExportResult, KnowledgeEvidenceCatalogPage, KnowledgeLocalLabels, KnowledgeLabelsSaveResult,
} from "../../shared/knowledge-model";

import type {
  KnowledgeGraphSnapshot, GraphNode, GraphEdge, GraphNodeInput, GraphNodeEdit, GraphEdgeInput, GraphEdgeEdit, GraphMergeInput, GraphMergeConfirm, GraphMergePreview, GraphLinkSuggestion, GraphLinkConfirm,
} from "../../shared/knowledge-graph-model";

import type {CalendarDisplayEvent} from "../../shared/canvas-calendar-model";
import type { DeletedFixedEventBatch,FixedEvent,CreateFixedEventInput,EditFixedEventInput,EditFixedSeriesInput,ICSPreview,ICSImportResult,ICSExportResult } from "../../shared/fixed-calendar-model";
import type {
  PlanningSettings, PlanProposal, PlanBlock, AppliedPlanBatch, ApplyPlanRequest,
  ManualBlockInput, CommittedBlockEditInput,
} from "../../shared/planning-model";

import type {
  AIConnectInput, AIStatus, AIPreview, AIAnswer,
} from "../../shared/ai-model";

import type { AIPlanPrepareInput, AIPlanAccepted } from "../../shared/ai-plan-model";
import type { AIProjectKnowledgePrepareInput,AIProjectKnowledgeAccepted } from "../../shared/ai-project-knowledge-model";
import type {
  AIProject,AIProjectCreateInput,AIProjectRenameInput,
  AIProjectSourceGrant,AIProjectSourceGrantInput,AIProjectSourceRevokeInput,
  AIProjectActionGrant,AIProjectActionGrantInput,AIProjectAuditEvent,
} from "../../shared/ai-project-model";

import type {ContextPrepareInput,ContextAccepted,ContextSource,ContextTaskCreateInput} from "../../shared/ai-project-context-model";

declare global {
  interface Window {
    desktop: {
      ping: () => Promise<{ ok: true }>;
      tray:{
        status:()=>Promise<import("../../shared/desktop-tray-model").DesktopTrayStatus>;
        setEnabled:(enabled:boolean)=>Promise<import("../../shared/desktop-tray-model").DesktopTrayStatus>;
        takeIntent:()=>Promise<import("../../shared/desktop-tray-model").DesktopTrayCommand|null>;
        onIntentAvailable:(listener:()=>void)=>()=>void;
      };
      notifications: () => Promise<import("../../shared/notification-center-model").NoticeFeed>;
      setDesktopReminderQuiet:(quiet:boolean)=>Promise<import("../../shared/notification-center-model").DesktopReminderStatus>;
      setDesktopReminder:(enabled:boolean)=>Promise<import("../../shared/notification-center-model").DesktopReminderStatus>;
      setPersonalDesktopReminder:(enabled:boolean)=>Promise<import("../../shared/notification-center-model").DesktopReminderStatus>;
      quickCapture: (input:import("../../shared/quick-capture-model").QuickCaptureInput) =>
        Promise<import("../../shared/quick-capture-model").QuickCaptureResult>;
      searchLocal: (query:string) => Promise<import("../../shared/global-search-model").GlobalSearchResult>;
      getVersion: () => Promise<string>;
      tasks: {
        previewCSV:(input:import("../../shared/task-csv").TaskCSVPreviewInput)=>Promise<import("../../shared/task-csv").TaskCSVPreview>;
        cancelCSV:()=>Promise<void>;
        importCSV:(id:string)=>Promise<import("../../shared/task-csv").TaskCSVImportResult>;
        exportCSV:()=>Promise<import("../../shared/task-csv").TaskCSVExportResult>;
        setStatus:(input:TaskStatusUpdate)=>Promise<LocalTask>;
        dependencies:(taskId:string)=>Promise<TaskDependency[]>;
        mutateDependency:(input:TaskDependencyMutation)=>Promise<TaskDependency[]>;
        attachments:(taskId:string)=>Promise<TaskAttachment[]>;
        pickAttachment:(taskId:string)=>Promise<TaskAttachment[]|null>;
        exportAttachment:(ref:TaskAttachmentRef)=>Promise<boolean>;
        removeAttachment:(ref:TaskAttachmentRef)=>Promise<TaskAttachment[]>;
        estimate:(id:string)=>Promise<number|null>;
        updateEstimate:(input:TaskEstimateUpdate)=>Promise<number|null>;
        subtasks:(id:string)=>Promise<LocalSubtask[]>;
        mutateSubtask:(input:SubtaskMutation)=>Promise<LocalSubtask[]>;
        list: () => Promise<LocalTask[]>;
        create: (input: CreateTaskInput) => Promise<LocalTask>;
        update: (input: UpdateTaskInput) => Promise<LocalTask>;
        remove: (id: string) => Promise<boolean>;
        visibility: (id: string, visible: boolean) => Promise<boolean>;
      };
      mail: {
        status: () => Promise<MailSyncState>;
        inboxAIStatus: () => Promise<MailInboxAIStatus | null>;
        setInboxAI: (input: MailInboxAIStatus) => Promise<MailInboxAIStatus>;
        readTriage:(source:MailTriageSource)=>Promise<MailTriageNote|null>;
        writeTriage:(input:MailTriageMutation)=>Promise<MailTriageNote|null>;
        connect: (input: CampusMailConnectInput) => Promise<MailSyncState>;
        list: () => Promise<MailRecord[]>;
        folders: () => Promise<MailFolderChoice[]>;
        previewFolder: (id: string) => Promise<MailFolderHeader[]>;
        folderAIPrepare:(ids:string[])=>Promise<AIPreview>;
        folderAIConfirm:(id:string)=>Promise<MailFolderAIResult>;
        folderAICancel:(clear?:boolean)=>Promise<void>;
        readBody: (record: MailRecord) => Promise<string>;
        saveIncomingAttachment: (id: string) => Promise<boolean>;
        previewIncomingAttachments: (record: MailRecord) => Promise<MailIncomingAttachment[] | null>;
        deriveDraft: (mode:"reply-all"|"forward",record:MailRecord) => Promise<import("../../shared/mail-model").MailDraft|null>;
        savedDrafts: () => Promise<MailSavedDraft[]>;
        saveDraft: (draft: MailDraftSaveInput) => Promise<MailSavedDraft>;
        deleteDraft: (id: string) => Promise<{deleted:true}>;
        confirmCalendarCandidate:(input:MailCalendarRequest)=>Promise<MailCalendarAcceptance>;
        candidates: () => Promise<MailCandidate[]>;
        replyAI: {
          load: (source: MailReplySourceChoice) => Promise<MailReplySourcePreview|null>;
          prepare: (request: MailReplyPrepareInput) => Promise<AIPreview>;
          confirm: (id: string) => Promise<MailReplySuggestion|null>;
          cancel: () => Promise<void>;
        };
        editAI: {
          prepare:(request:MailAIEditRequest)=>Promise<AIPreview>;
          confirm:(id:string)=>Promise<MailReplySuggestion|null>;
          cancel:()=>Promise<void>;
        };
        aiPrepare: (selection:MailAISelection) => Promise<AIPreview>;
        aiConfirm: (approvalId:string) => Promise<MailAIReview>;
        aiApply: (input:MailAIApply) => Promise<MailCandidateChoiceResult>;
        aiCancel: () => Promise<{canceled:true}>;
        reviewCandidate: (choice: MailCandidateChoice) => Promise<MailCandidateChoiceResult>;
        syncNow: () => Promise<MailSyncState>;
        disconnect: () => Promise<{disconnected:true}>;
        pickAttachment: () => Promise<MailAttachment[]>;
        removeAttachment: (id: string) => Promise<MailAttachment[]>;
        cancelCompose: (keepAttachments: boolean) => Promise<void>;
        prepareSend: (draft: MailSendRequest) => Promise<MailSendPreview>;
        confirmSend: (confirmationId: string) => Promise<MailConfirmResult>;
        submissions: () => Promise<MailSubmission[]>;
        reconcileSubmission: (id:string,choice:MailReconcileChoice) => Promise<boolean>;
        onSyncUpdated: (listener: () => void) => () => void;
      };
      cloud: {
        status: () => Promise<CloudSessionStatus>;
        configure: (input: CloudProjectConfig) => Promise<CloudSessionStatus>;
        login: (input: CloudCredentials) => Promise<CloudSessionStatus>;
        signup: (input: CloudCredentials) => Promise<{emailVerificationRequired:true}>;
        logout: () => Promise<CloudSessionStatus>;
        clearTeamHistory: (confirmation:"ERASE_CURRENT_TEAM_CACHE") => Promise<{workspaces:number;checkpointed:boolean}>;
        workspaces: () => Promise<SharedWorkspace[]>;
        createWorkspace: (name: string, displayName: string) => Promise<string>;
        createInvite: (workspaceId: string) => Promise<string>;
        leaveWorkspace: (workspaceId:string,confirmation:"LEAVE_WORKSPACE") => Promise<{left:boolean;cacheCleared:boolean}>;
        revokeMember: (workspaceId:string,userId:string) => Promise<{revoked:true}>;
        joinWorkspace: (token: string, displayName: string) => Promise<string>;
        members: (workspaceId: string) => Promise<SharedMember[]>;
        messages: (workspaceId: string) => Promise<SharedMessage[]>;
        sendMessage: (workspaceId: string,draft:SharedTextDraft) => Promise<SharedTextSendResult>;
        workspaceSnapshot: (workspaceId:string) => Promise<SharedWorkspaceSnapshot>;
        workspaceHistoryOlder: (workspaceId:string,kind:"message"|"task",before:WorkspaceHistoryMarker|null) => Promise<WorkspaceHistoryItems<SharedMessage|SharedTask>>;
        watchWorkspace: (workspaceId:string) => Promise<WorkspaceLiveUpdate>;
        stopWorkspaceWatch: (workspaceId:string) => Promise<{stopped:true}>;
        onWorkspaceLiveUpdated: (listener:(state:WorkspaceLiveUpdate)=>void) => () => void;
        tasks: (workspaceId: string) => Promise<SharedTask[]>;
        createTask: (workspaceId: string, input: SharedTaskInput) => Promise<SharedTask>;
        reassignTaskLead:(workspace:string,input:SharedTaskLeadRequest)=>Promise<SharedTaskLeadResult>;
        claimTask:(workspaceId:string,taskId:string)=>Promise<SharedTaskClaimResult>;
        mySharedTasks:()=>Promise<MySharedTaskPreview>;
        taskAttachments:(workspace:string,task:string,input:TeamTaskAttachmentRequest)=>Promise<TeamTaskAttachmentResult>;
        chatFileSend:(workspace:string,input:ChatFileMessageDraft)=>Promise<ChatFileSendResult>;
        chatFiles:(workspace:string,ids:string[])=>Promise<ChatFilesResult>;
        chatFileSave:(workspace:string,message:string,file:string,name:string,digest:string)=>Promise<boolean>;
        taskAttachmentSave:(workspace:string,task:string,link:string,file:string,name:string,digest:string)=>Promise<boolean>;
        teamFiles:(workspace:string)=>Promise<TeamFilesResult>;
        teamFilePick:(workspace:string,folder:string|null,audience:TeamFileAudience)=>Promise<TeamFileChoice|null>;
        teamFileConfirm:(workspace:string,id:string)=>Promise<TeamFilesResult>;
        teamFileCancel:(id:string)=>Promise<void>;
        teamFileSave:(workspace:string,id:string,filename:string,digest:string)=>Promise<boolean>;
        teamFileWithdraw:(workspace:string,id:string)=>Promise<TeamFilesResult>;
        knowledgeCollectionPreview:(workspace:string,input:CollectionSelection)=>Promise<CollectionPreview>;
        knowledgeCollections:(workspace:string,input:CollectionRequest)=>Promise<CollectionResult>;
        teamKnowledgeEdit:(workspaceId:string,input:TeamKnowledgeEditRequest)=>Promise<TeamKnowledgeEditResult>;
        teamKnowledgePreview:(workspaceId:string,input:KnowledgeShareSelection)=>Promise<KnowledgeSharePreview>;
        teamKnowledge:(workspaceId:string,input:TeamKnowledgeRequest)=>Promise<TeamKnowledgeResult>;
        teamAvailability:(workspaceId:string,from:string,until:string,request:TeamAvailabilityRequest)=>Promise<TeamAvailabilityResult>;
        milestoneWeek:(workspaceId:string,week:string,request:SharedMilestoneRequest)=>Promise<SharedMilestoneResult>;
        taskParticipants:(workspaceId:string,taskId:string,expected:string[],participants:string[])=>Promise<SharedTaskParticipantsResult>;
        taskChecklist:(workspaceId:string,taskId:string,request:SharedChecklistRequest)=>Promise<SharedChecklistResult>;
        taskComments:(workspaceId:string,taskId:string,request:SharedTaskCommentRequest)=>Promise<SharedTaskCommentResult>;
        taskReview:(workspaceId:string,taskId:string,request:SharedTaskReviewRequest)=>Promise<SharedTaskReviewResult>;
        markTask: (workspaceId: string, taskId: string, completed: boolean) => Promise<SharedTask>;
        filesOverview:() => Promise<PersonalFilesOverview>;
        stageFiles:() => Promise<StagedPersonalFile[]|null>;
        stageFile:(replace:{fileId:string;version:number}) => Promise<StagedPersonalFile|null>;
        recoverLocalFile:(fileId:string,mode:"copy"|"rebase"|"finish",reviewedVersion?:number) => Promise<void>;
        uploadFile:(fileId:string) => Promise<{status:"uploaded"|"conflict"|"cancelled";version:number|null}>;
        stopLocalFile:(fileId:string) => Promise<{stopped:true}>;
        downloadFile:(fileId:string,version:number) => Promise<{path:string;bytes:number}>;
        linkLocalFile:(fileId:string,version:number) => Promise<{linked:true}|null>;
        revealLocalFile:(fileId:string,version:number) => Promise<{revealed:true}>;
        unlinkLocalFile:(fileId:string) => Promise<{unlinked:boolean}>;
        deleteRemoteFile:(fileId:string,version:number) =>
          Promise<{status:"deleted"|"conflict"|"cancelled";version:number|null}>;
        syncPersonalNow: () => Promise<PersonalSyncRunResult>;
        personalSyncCandidates: () => Promise<PersonalSyncCandidate[]>;
        setPersonalTaskSync: (id:string,enabled:boolean) => Promise<{saved:true}>;
        setManualEventSync: (id:string,enabled:boolean) => Promise<{saved:true}>;
        personalSyncConflicts: () => Promise<PersonalSyncConflictRecord[]>;
        inspectPersonalSyncRecovery: () => Promise<PersonalSyncRecoveryHealth>;
        reviewPersonalSyncReceipts: () => Promise<PersonalSyncReceiptReview>;
        discardPersonalSyncReceiptReview: () => Promise<{cancelled:true}>;
        reconcilePersonalSyncReceipts: (input:PersonalSyncReceiptConfirmation) => Promise<PersonalSyncReceiptReconcileResult>;
        reviewPersonalSyncDeviceReplacement: () => Promise<PersonalSyncDeviceReplacementReview>;
        confirmPersonalSyncDeviceReplacement: (input:PersonalSyncDeviceReplacementRequest) => Promise<{replaced:true}>;
        personalSyncLegacyReview:() => Promise<PersonalSyncLegacyReview>;
        adoptPersonalSyncLegacy:(input:PersonalSyncLegacyAdoptionRequest) => Promise<{saved:true}>;
        resolvePersonalSyncConflict:(input:PersonalSyncResolutionRequest) =>
          Promise<{resolved:true;choice:"keep-local"|"use-remote"}>;
      };
      jAccountTimetable:JAccountTimetableBridge;
      googleCalendar:GoogleCalendarBridge;
      outlookCalendar:GoogleCalendarBridge;
      notionImport:NotionBridge;
      canvas: {
        status: () => Promise<CanvasConnectionStatus>;
        openManaged: () => Promise<CanvasManagedOpenResult>;
        verifyManaged: () => Promise<{ status: CanvasConnectionStatus; courses: CanvasCourse[]; needsSchoolApproval?: true }>;
        connect: (input: CanvasPersonalTokenInput) => Promise<{ status: CanvasConnectionStatus; courses: CanvasCourse[] }>;
        courses: () => Promise<CanvasCourse[]>;
        assignments: (courseId: number) => Promise<CanvasAssignment[]>;
        disconnect: () => Promise<{ disconnected: true }>;
        syncNow: () => Promise<CanvasAutoSyncSummary>;
        syncStatus: () => Promise<CanvasAutoSyncSummary>;
        courseSettings: () => Promise<CanvasCourseSetting[]>;
        setCourseEnabled: (courseId: number, enabled: boolean) => Promise<{ saved: true }>;
        onSyncUpdated: (listener: () => void) => () => void;
        imported: (courseId: number) => Promise<number[]>;
        importAssignment: (courseId: number, assignmentId: number) => Promise<CanvasImportResult>;
        syncCourse: (courseId: number) => Promise<CanvasSyncResult>;
      };
      ai: {
        status: () => Promise<AIStatus>;
        connect: (settings: AIConnectInput) => Promise<AIStatus>;
        disconnect: () => Promise<AIStatus>;
        prepare: (prompt: string) => Promise<AIPreview>;
        confirm: (approvalId: string) => Promise<AIAnswer>;
        cancel: () => Promise<AIStatus>;
        graphEdge:{
          prepare:(input:AIGraphEdgePair)=>Promise<AIPreview>;
          confirm:(id:string)=>Promise<AIGraphEdgeDraft>;
          save:(input:AIGraphEdgeSave)=>Promise<GraphEdge>;
          cancel:(id:string)=>Promise<{cancelled:true}>;
        };
        graphDraft:{
          prepare:(input:AIGraphSource)=>Promise<AIPreview>;
          confirm:(id:string)=>Promise<AIGraphDraft>;
          save:(input:AIGraphSave)=>Promise<GraphNode>;
          cancel:(id:string)=>Promise<{cancelled:true}>;
        };
        reviewCard:{
          prepare:(input:AIReviewSelection)=>Promise<AIPreview>;
          confirm:(id:string)=>Promise<AIReviewDraft>;
          save:(input:AIReviewSave)=>Promise<KnowledgeReviewCard>;
          cancel:(id:string)=>Promise<{cancelled:true}>;
        };
        goal:{
          prepare:(input:GoalInput)=>Promise<AIPreview>;
          confirm:(id:string)=>Promise<GoalDraft>;
          apply:(input:GoalApplyInput)=>Promise<LocalTask[]>;
          cancel:()=>Promise<{cancelled:true}>;
        };
        planPrepare: (selection: AIPlanPrepareInput) => Promise<AIPreview>;
        planConfirm: (approvalId: string) => Promise<AIPlanAccepted>;
        planCancel:()=>Promise<{cancelled:true}>;
        knowledge:{
          prepare:(input:AIProjectKnowledgePrepareInput)=>Promise<AIPreview>;
          confirm:(approvalId:string)=>Promise<AIProjectKnowledgeAccepted>;
          cancel:()=>Promise<{cancelled:true}>;
        };
        context:{
          catalog:(includeCalendar?:boolean,team?:string|null)=>Promise<ContextSource[]>;
          prepare:(input:ContextPrepareInput)=>Promise<AIPreview>;
          confirm:(id:string)=>Promise<ContextAccepted>;
          createTask:(input:ContextTaskCreateInput)=>Promise<LocalTask|null>;
          cancel:()=>Promise<{cancelled:true}>;
        };
        folders:AIProjectFolderBridge;
        folderQuestion:AIFolderQuestionBridge;
        projects:{
          list:()=>Promise<AIProject[]>;
          create:(input:AIProjectCreateInput)=>Promise<AIProject>;
          rename:(input:AIProjectRenameInput)=>Promise<AIProject>;
          archive:(id:string)=>Promise<AIProject>;
          sourceGrants:(id:string)=>Promise<AIProjectSourceGrant[]>;
          setSourceGrant:(input:AIProjectSourceGrantInput)=>Promise<AIProjectSourceGrant>;
          revokeSourceGrant:(input:AIProjectSourceRevokeInput)=>Promise<{revoked:boolean}>;
          actionGrants:(id:string)=>Promise<AIProjectActionGrant[]>;
          setActionGrant:(input:AIProjectActionGrantInput)=>Promise<AIProjectActionGrant>;
          audit:(id:string)=>Promise<AIProjectAuditEvent[]>;
        };
      };
      calendar: {
        list:()=>Promise<CalendarDisplayEvent[]>;
        setCanvasVisibility:(input:{id:string;visible:boolean})=>Promise<boolean>;
        create:(input:CreateFixedEventInput)=>Promise<FixedEvent[]>;
        remove:(id:string)=>Promise<boolean>;
        edit:(input:EditFixedEventInput)=>Promise<FixedEvent>;
        removeSeries:(id:string)=>Promise<number>;
        editSeries:(input:EditFixedSeriesInput)=>Promise<FixedEvent[]>;
        setReminders:(input:{id:string;minutes:number[]})=>Promise<void>;
        listDeleted:()=>Promise<DeletedFixedEventBatch[]>;
        restoreDeleted:(id:string)=>Promise<number>;
        discardDeleted:(id:string)=>Promise<boolean>;
        previewICS:()=>Promise<ICSPreview|null>;
        confirmICS:(id:string)=>Promise<ICSImportResult>;
        cancelICS:(id:string)=>Promise<{canceled:boolean}>;
        exportICS:(includeDetails?:boolean)=>Promise<ICSExportResult>;
      };
      planning: {
        generate: (settings: PlanningSettings) => Promise<PlanProposal>;
        proposals: () => Promise<PlanProposal[]>;
        blocks: () => Promise<PlanBlock[]>;
        batches: () => Promise<AppliedPlanBatch[]>;
        apply: (selection: ApplyPlanRequest) => Promise<AppliedPlanBatch>;
        undo: (id: string) => Promise<boolean>;
        manualCreate: (input: ManualBlockInput) => Promise<PlanBlock>;
        editBlock: (input: CommittedBlockEditInput) => Promise<PlanBlock>;
        removeBlock: (id: string) => Promise<boolean>;
      };
      knowledge: {
        graph: () => Promise<KnowledgeGraphSnapshot>;
        createNode: (input:GraphNodeInput) => Promise<GraphNode>;
        editNode: (input:GraphNodeEdit) => Promise<GraphNode>;
        previewGraphLinks:(id:string)=>Promise<GraphLinkSuggestion[]>;
        confirmGraphLink:(input:GraphLinkConfirm)=>Promise<GraphEdge>;
        previewGraphMerge:(input:GraphMergeInput)=>Promise<GraphMergePreview>;
        confirmGraphMerge:(input:GraphMergeConfirm)=>Promise<GraphNode>;
        deleteNode: (id:string) => Promise<boolean>;
        createEdge: (input:GraphEdgeInput) => Promise<GraphEdge>;
        editEdge: (input:GraphEdgeEdit) => Promise<GraphEdge>;
        deleteEdge: (id:string) => Promise<boolean>;
        documents: () => Promise<KnowledgeDocument[]>;
        editLocalNote:(input:import("../../shared/quick-capture-model").LocalNoteEdit)=>
          Promise<{document:KnowledgeDocument;changed:boolean}>;
        exportTranscript:(input:import("../../shared/timed-transcript").TranscriptCorrection)=>Promise<{saved:boolean}>;
        exportText:(input:{id:string;expectedRevision:number})=>Promise<{saved:boolean}>;
        transcribeRecording:(language:import("../../shared/local-transcription-model").AsrLanguage)=>
          Promise<import("../../shared/local-transcription-model").AsrResult>;
        cancelTranscription:()=>Promise<boolean>;
        ocrImage:(language:import("../../shared/local-ocr-model").OcrLanguage,kind?:"image"|"pdf")=>
          Promise<{document:KnowledgeDocument;changed:boolean}|null>;
        cancelOcr:()=>Promise<boolean>;
        previewOcrImage:(source:string|{id:string;pageNumber:number})=>Promise<string|null>;
        get: (id: string) => Promise<KnowledgeSnapshot>;
        passage: (id: string, ordinal: number) => Promise<KnowledgePassage>;
        importWebExcerpt:(input:import("../../shared/web-excerpt").WebExcerptInput)=>Promise<{document:KnowledgeDocument;changed:boolean}>;
        importFile: () => Promise<{document:KnowledgeDocument;changed:boolean}|null>;
        importBatch: () => Promise<KnowledgeBatchImportResult|null>;
        previewFolder:()=>Promise<KnowledgeFolderPreview|null>;
        confirmFolder:(input:KnowledgeFolderSelection)=>Promise<KnowledgeBatchImportResult>;
        cancelFolder:()=>Promise<void>;
        relinkSource:(input:KnowledgeSourceRelinkRequest)=>Promise<KnowledgeSourceRelinkResult>;
        auditSources: (ids:string[]) => Promise<KnowledgeSourceAuditEntry[]>;
        refreshSources: (consent:boolean,items:KnowledgeSourceRefreshRequest[]) => Promise<KnowledgeSourceRefreshResult>;
        delete: (id: string) => Promise<boolean>;
        search: (query:string, mode?:KnowledgeSearchMode) => Promise<KnowledgeSearchReport>;
        embeddingStatus: () => Promise<KnowledgeEmbeddingStatus>;
        checkNeuralRuntime:()=>Promise<KnowledgeNeuralRuntimeStatus>;
        importOfflineModel: (acknowledged:boolean) => Promise<KnowledgeEmbeddingStatus|null>;
        importNeuralModel: (accepted:boolean,kind:"e5"|"bge") => Promise<KnowledgeEmbeddingStatus|null>;
        startOfflineIndex: () => Promise<KnowledgeEmbeddingStatus>;
        cancelOfflineIndex: () => Promise<KnowledgeEmbeddingStatus>;
        removeOfflineModel: (confirmation:"REMOVE_LOCAL_MODEL_AND_VECTORS") => Promise<KnowledgeEmbeddingStatus>;
        evaluateOfflineModel: (consent:boolean) => Promise<KnowledgeEvaluationReport|null>;
        exportEvidenceCatalog: (consent:boolean) => Promise<KnowledgeEvidenceExportResult|null>;
        evidencePage: (offset:number) => Promise<KnowledgeEvidenceCatalogPage>;
        saveEvaluationLabels: (consent:boolean,labels:KnowledgeLocalLabels) => Promise<KnowledgeLabelsSaveResult|null>;
        cards: () => Promise<KnowledgeReviewCard[]>;
        createCard: (input: ReviewCardInput) => Promise<KnowledgeReviewCard>;
        editCard: (input:ReviewCardEditInput) => Promise<KnowledgeReviewCard>;
        rebindCard: (input:ReviewCardRebindInput) => Promise<KnowledgeReviewCard>;
        cardEvidenceHistory: (id:string) => Promise<ReviewCardEvidenceHistory[]>;
        removeCard: (id: string) => Promise<boolean>;
        reviewCard: (id: string, rating: ReviewRating, expectedUpdatedAt:string) => Promise<KnowledgeReviewCard>;
        rescheduleCard:(input:ReviewScheduleInput)=>Promise<KnowledgeReviewCard>;
        reviewMistakes:()=>Promise<ReviewMistake[]>;
        saveReviewMistake:(input:ReviewMistakeSave)=>Promise<ReviewMistake>;
        removeReviewMistake:(id:string)=>Promise<boolean>;
        confirmReviewTask:(input:import("../../shared/review-task-model").ReviewTaskConfirm)=>
          Promise<import("../../shared/review-task-model").ReviewTaskResult>;
        progress: () => Promise<ReviewProgress>;
      };
      backup: {
        create: (includeOriginals?:boolean) => Promise<BackupResult|null>;
        inspect: () => Promise<RecoveryPreview|null>;
        restore: (input:RecoveryConfirmation) => Promise<RecoveryResult|null>;
        previewTasks: (reviewId:string) => Promise<RecoveryTaskPreview>;
        recoverTasks: (input:RecoveryTaskSelection) => Promise<{created:number;skipped:number}|null>;
        cancel: () => Promise<{canceled:true}>;
      };
      focus: {
        list: () => Promise<FocusSession[]>;
        exportCSV: () => Promise<import("../../shared/focus-export").FocusExportResult>;
        finish: (input: FocusCompletionInput) => Promise<FocusSession>;
        rename: (input: FocusTitleUpdate) => Promise<FocusSession>;
        summary: () => Promise<FocusSummary>;
        insights: (timeZone:string) => Promise<FocusInsights>;
        guardStart: (input:FocusGuardStartInput) => Promise<FocusGuardStatus>;
        guardStatus: () => Promise<FocusGuardStatus>;
        guardStop: () => Promise<FocusGuardStatus>;
        rewards: () => Promise<FocusRewardOverview>;
        createReward: (input:FocusRewardCreateInput) => Promise<FocusReward>;
        editReward: (input:FocusRewardEditInput) => Promise<FocusReward>;
        redeemReward: (input:FocusRewardRedeemInput) => Promise<FocusRewardRedemption>;

      };
    };
  }
}

export {};
