import {exportFocusHistory} from "./focus-export";
import {MailAIEdit} from "./ai/mail-ai-edit";
import {JAccountTimetable} from "./connectors/jaccount-timetable";
import {AIProjectFolderQuestion} from "./ai/ai-project-folder-question";
import {parseAIProjectId} from "../shared/ai-project-model";
import {AIProjectFolders,PROJECT_GIT_EXTENSIONS} from "./ai/ai-project-folder";
import {NotionImportService,NotionVault,notionLocalId,notionTaskScope} from "./connectors/notion-import";
import {outlookCalendarService,outlookDesktopClient} from "./connectors/outlook-calendar";
import {GoogleCalendarService,GoogleCalendarVault} from "./connectors/google-calendar";
import {googleDesktopClient} from "./connectors/google-calendar-oauth";
import {teamFileName,teamFileFolder,teamFileAudience,TEAM_FILE_EXTENSIONS,TEAM_FILE_MAX_BYTES,
  type TeamFileChoice} from "../shared/team-files";
import {prepareCollection} from "./team-knowledge-collection-preview";
import {prepareTeamKnowledgePreview} from "./team-knowledge-preview";
import {requireUuid,type SharedTask} from "../shared/cloud-model";
import {AIReviewCards} from "./ai/ai-review-cards";
import {AIGraphDrafts} from "./ai/ai-graph-drafts";
import {AIGraphEdges} from "./ai/ai-graph-edges";
import {parseAIApprovalId} from "../shared/ai-model";
import {MarkdownFolderImport} from "./knowledge-folder-import";
import {exportCorrectedTranscript,exportKnowledgeText} from "./knowledge-text-export";
import {ffmpegConfig} from "./local-compressed-audio";
import {asrLanguage,transcribeLocalRecording,whisperConfig} from "./local-transcription";
import {ocrConfig,parseOcrLanguage,readOcrImage,recognizeOcrImage} from "./local-ocr";
import {previewOcrPdfPage,readOcrPdf,recognizeScannedPdf} from "./pdf-ocr";
import {OCR_EXTENSIONS} from "../shared/local-ocr-model";
import {requireKnowledgeId} from "../shared/knowledge-model";
import type {AsrResult} from "../shared/local-transcription-model";
import {TaskCSVReview} from "./task-csv-review";
import {ICSImportReview} from "./ics-import-review";
import {exportTaskCSV} from "../shared/task-csv";
import {personalDeadlineInstant} from "../shared/task-reminder-model";
import {TASK_ATTACHMENT_EXTENSIONS,taskAttachmentExtension} from "../shared/task-attachment-model";
import {readPickedTaskAttachment,saveTaskAttachmentCopy} from "./task-attachment-files";
import {LOCAL_DB_SCHEMA_VERSION} from "../shared/local-model";
import {CALENDAR_DB_SCHEMA_VERSION} from "../shared/fixed-calendar-model";
import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, globalShortcut, Menu, Tray, nativeImage, Notification, powerMonitor, type IpcMainInvokeEvent, type WebContents } from "electron";
import { join,basename,extname } from "node:path";
import { configureUserDataOverride } from "./user-data-override";
import {migrateStudyAnchorProfile} from "./profile-migration";
import {mkdirSync} from "node:fs";
import { randomUUID } from "node:crypto";
import { lstat,readFile,writeFile } from "node:fs/promises";
import { FixedCalendarStore } from "./fixed-calendar-store";
import {parseLocalEvaluationLabels,saveLocalEvaluationLabels,
  assertCurrentKnowledgeEvidence} from "./knowledge-quality-audit";
import { parseICS,exportICS } from "../shared/ics-calendar";
import { pathToFileURL } from "node:url";
import { IPC_CHANNELS, type IpcChannel } from "../shared/ipc-channels";
import { DiagnosticLogger, protectIpc, type DiagnosticCode } from "./diagnostics";
import { isTrustedRendererUrl } from "../shared/renderer-trust";
import { LocalStore } from "./local-store";
import { CanvasApi } from "./connectors/canvas-api";
import { CanvasCredentialVault } from "./connectors/canvas-credentials";
import { CanvasSyncService, type CanvasReadSource } from "./connectors/canvas-sync";
import { ManagedCanvasGateway, SJTU_CANVAS } from "./connectors/canvas-gateway";
import { CanvasDesktopPairing } from "./connectors/canvas-pairing";
import type { CanvasManagedOpenResult } from "../shared/canvas-pairing-model";
import { SharedCloudClient } from "./cloud/supabase-client";
import { WorkspaceRealtimeBridge } from "./cloud/workspace-realtime";
import {WorkspaceHistoryStore} from "./cloud/workspace-history-store";
import {createTeamHistoryCipher} from "./cloud/workspace-history-crypto";
import {WorkspaceHistoryService} from "./cloud/workspace-history-service";
import { PersonalSyncService } from "./personal-sync";
import {PersonalFileSyncService} from "./personal-file-sync";
import {MAX_SYNC_FILE_PICK,requireFileVersion} from "../shared/personal-file-sync";
import {
  parsePersonalSyncResolutionRequest,parsePersonalSyncLegacyAdoptionRequest,
} from "../shared/personal-sync-contract";
import {listLegacySyncReview,adoptReviewedLegacySync} from "./personal-sync-legacy";
import { parseCanvasCourseId, parseCanvasPersonalTokenInput, type CanvasConnectionStatus } from "../shared/canvas-model";
import { CampusMailStore } from "./connectors/mail-store";
import { CampusMailVault } from "./connectors/mail-vault";
import { CampusMailDraftVault } from "./connectors/mail-drafts";
import {MailSubmissionLedger} from "./connectors/mail-submission-ledger";
import {confirmMailCalendarCandidate} from "./mail-calendar-review";
import {mailAccountKey,mailCalendarIdentity} from "./mail-candidate-identity";
import {MAIL_CALENDAR_ERRORS} from "../shared/mail-calendar-candidate";
import { CampusMailService } from "./connectors/mail-service";
import { classifyMailSubject, parseMailCandidateChoice } from "../shared/mail-candidates";
import type { MailCandidate } from "../shared/mail-candidates";
import {KNOWLEDGE_DB_SCHEMA_VERSION} from "../shared/knowledge-model";
import { KnowledgeStore } from "./knowledge-store";
import {confirmReviewTask} from "./review-task";
import {KnowledgeOfflineModels} from "./knowledge-offline-models";
import {inspectNeuralRuntime} from "./knowledge-neural-runtime";
import {FocusGuardController,parseFocusGuardStart} from "./focus-guard";
import {getForegroundApplication} from "./focus-foreground";
import {createNativeFocusAdapter} from "./focus-native";
import {NATIVE_FOCUS_TARGETS,selectNativeFocusTargets} from "../shared/focus-native-model";
import { PlanningStore } from "./planning-store";
import { readSelectedKnowledgeFile } from "./knowledge-import";
import {importPickedKnowledgeFiles,auditKnowledgeSources,refreshAuditedKnowledgeSources,relinkPickedKnowledgeSource}
  from "./knowledge-source-lifecycle";
import {MAX_ORIGINALS,ORIGINAL_EXTENSIONS} from "./backup-originals";
import { createLocalBackup, backupBeforeMigration } from "./local-backup";
import {inspectRecoveryFolder,previewRecoveryTasks,recoverToNewProfile} from "./profile-recovery";
import {parseRecoveryConfirmation,parseRecoveryTaskSelection,type RecoveryTaskPreview} from "../shared/recovery-model";
import { AIKeyVault } from "./ai/ai-vault";
import { AIUsageLedger } from "./ai/ai-usage";
import { AIService } from "./ai/ai-service";
import {AIGoalPlanner} from "./ai/ai-goal-planner";
import { AIPlanningCoordinator } from "./ai/ai-planner";
import {AIProjectKnowledgeCoordinator} from "./ai/ai-project-knowledge";
import {AIProjectStore,AI_PROJECT_DB_SCHEMA_VERSION} from "./ai/ai-project-store";
import {ProjectCalendarBlocks} from "./ai/project-calendar-blocks";
import {ProjectTeamTasks} from "./ai/project-team-tasks";
import {AIProjectContextCoordinator,contextSnapshots} from "./ai/ai-project-context";
import {globalSearch} from "./global-search";
import {quickCapture} from "./quick-capture";
import {NotificationCenter} from "./notification-center";
import {DesktopReminderController,DESKTOP_REMINDER_POLL_MS,type DesktopReminderOutcome} from "./desktop-reminder-controller";
import {DesktopTrayController} from "./desktop-tray-controller";
import {TRAY_WINDOWS_1X,TRAY_WINDOWS_2X,TRAY_MAC_1X,TRAY_MAC_2X} from "./desktop-tray-icon";
import {parseAIProjectSourceGrant} from "../shared/ai-project-model";
import {MailAIReply} from "./ai/mail-ai-reply";
import {MailFolderAI} from "./ai/mail-folder-ai";
import { MailAIReviewCoordinator } from "./ai/mail-ai-coordinator";

/**
 * Local runtime compatibility notice. See docs/w5/16_LOCAL_RUNTIME_TROUBLESHOOTING.md.
 *
 * On some managed Windows hosts Chromium cannot create its sandboxed child
 * processes. The GPU child then fails to launch and Chromium aborts with
 * "GPU process isn't usable. Goodbye." before app.whenReady() runs, so no window
 * ever appears and no in-process fallback is possible.
 *
 * The switch cannot be applied here: Chromium initialises its sandbox before
 * this module is evaluated, so `app.commandLine.appendSwitch("no-sandbox")` has
 * no effect. It must be passed to the Electron command line; electron-vite
 * forwards it through `dev --noSandbox` (npm run dev:compat).
 */
// Logged as a fixed-code safety warning after userData is ready.
const sandboxDisabled=app.commandLine.hasSwitch("no-sandbox");

/**
 * Opt-in relocation of the local data directory. Needed when %APPDATA% is not
 * writable for this process (managed hosts, portable installs, CI). Unset by
 * default so normal installs keep using %APPDATA%\<app name>.
 */
// A failed override must never silently fall back to the default data store.
let userDataOverrideFailure = false;
let customUserData=false;
try {
  app.setName("Study Anchor");
  const modern=process.env.STUDY_ANCHOR_USER_DATA_DIR;
  const legacy=process.env.ATE_USER_DATA_DIR;
  if(modern!==undefined&&legacy!==undefined&&
     modern.trim()!==legacy.trim())
    throw Error("Conflicting userData directory override variables");
  const raw=modern??legacy;
  customUserData=raw!==undefined;
  if(customUserData){
    configureUserDataOverride(raw,(directory)=>app.setPath("userData",directory));
  }else{
    // App data location is explicit, not indirectly derived from the renamed
    // package or installer ID. Used for a one-time legacy directory migration.
    const selected=join(app.getPath("appData"),"Study Anchor");
    mkdirSync(selected,{recursive:true,mode:0o700});
    app.setPath("userData",selected);
  }
  // Never print profile paths, tokens or credentials to normal diagnostics.
}catch{
  userDataOverrideFailure=true;
  console.error("[study-anchor] data directory cannot be initialized.");
}

let diagnostics: DiagnosticLogger | null = null;
function report(code:DiagnosticCode,operation:"app"|"storage"|"canvas"|"mail"|"ai"="app"):void{
  diagnostics?.record(code,operation);
}
let mainWindow: BrowserWindow | null = null;
let activeAsr:{owner:WebContents;controller:AbortController}|null=null;
let activeOcr:{owner:WebContents;controller:AbortController}|null=null;
let quitting=false;
const desktopTray=new DesktopTrayController(process.platform==="win32"||process.platform==="darwin",{
  createTray:(choose,quit)=>{
    const mac=process.platform==="darwin";
    const image=nativeImage.createFromBuffer(Buffer.from(mac?TRAY_MAC_1X:TRAY_WINDOWS_1X,"base64"));
    image.addRepresentation({scaleFactor:2,buffer:Buffer.from(mac?TRAY_MAC_2X:TRAY_WINDOWS_2X,"base64")});
    if(image.isEmpty())throw Error("Tray image not available");
    if(mac)image.setTemplateImage(true);
    const tray=new Tray(image);
    try{
      tray.setToolTip("Study Anchor");
      tray.setContextMenu(Menu.buildFromTemplate([
        {label:"打开快捷面板",click:()=>choose("panel")},
        {label:"打开工作台",click:()=>choose("overview")},
        {label:"快速新建",click:()=>choose("capture")},
        {label:"全局搜索",click:()=>choose("search")},
        {label:"通知中心",click:()=>choose("notifications")},
        {type:"separator"},
        {label:"退出 Study Anchor",click:quit},
      ]));
      if(!mac)tray.on("click",()=>choose("panel"));
      return tray;
    }catch(error){tray.destroy();throw error;}
  },
  register:(key,open)=>globalShortcut.register(key,open),
  unregister:key=>globalShortcut.unregister(key),
  quit:()=>app.quit(),
  revealAndSignal:()=>{
    if(quitting)return;
    if(!mainWindow||mainWindow.isDestroyed()){createWindow();return;}
    if(mainWindow.isMinimized())mainWindow.restore();
    mainWindow.show();mainWindow.focus();
    if(isTrustedSender(mainWindow.webContents.getURL()))
      mainWindow.webContents.send(IPC_CHANNELS.appTrayIntentAvailable);
  },
});
const focusGuard=new FocusGuardController({
  registerEmergencyShortcut:handler=>
    globalShortcut.register("CommandOrControl+Shift+F12",handler),
  unregisterEmergencyShortcut:()=>
    globalShortcut.unregister("CommandOrControl+Shift+F12"),
},getForegroundApplication,undefined,undefined,
  process.env.STUDY_ANCHOR_NATIVE_FOCUS_PREVIEW==="1"?createNativeFocusAdapter():null);
let focusApprovalEpoch=0;
let focusApprovalPending=false;
function releaseFocus(reason:"window"|"system"|"manual") {
  focusApprovalEpoch++;
  return focusGuard.stop(reason);
}

let store: LocalStore | null = null;
let knowledgeStore: KnowledgeStore | null = null;
let offlineModels:KnowledgeOfflineModels|null=null;
let planningStore: PlanningStore | null = null;
let fixedCalendarStore: FixedCalendarStore | null = null;
const icsImportReview=new ICSImportReview();
let pendingRecovery:{id:string;folder:string;fingerprint:string;expires:number;owner:WebContents;
  tasks?:RecoveryTaskPreview;taskCommit?:boolean}|null=null;
let recoveryGeneration=0;
const taskCSVReview=new TaskCSVReview();
function clearRecovery(){pendingRecovery=null;recoveryGeneration++;}
function fixedCalendar():FixedCalendarStore{
  if(!fixedCalendarStore)throw new Error("Fixed calendar database is unavailable");
  return fixedCalendarStore;
}
let aiService: AIService | null = null;
let aiPlanning: AIPlanningCoordinator | null = null;
let aiReviewCards:AIReviewCards|null=null;
let aiGraphDrafts:AIGraphDrafts|null=null;
let aiGraphEdges:AIGraphEdges|null=null;
function edgeAI():AIGraphEdges{
  if(!aiGraphEdges)throw Error("AI graph edges unavailable");
  return aiGraphEdges;
}
function graphAI():AIGraphDrafts{
  if(!aiGraphDrafts)throw Error("AI graph drafts unavailable");
  return aiGraphDrafts;
}
function reviewAI():AIReviewCards{
  if(!aiReviewCards)throw Error("AI review cards unavailable");
  return aiReviewCards;
}
let aiGoals:AIGoalPlanner|null=null;
function goalPlanner():AIGoalPlanner{
  if(!aiGoals)throw Error("目标规划不可用。");
  return aiGoals;
}
function aiPlanner():AIPlanningCoordinator{
  if(!aiPlanning)throw new Error("AI planning is not initialized");
  return aiPlanning;
}
let aiProjectStore:AIProjectStore|null=null;
let aiContext:AIProjectContextCoordinator|null=null;
const projectCalendarBlocks=new ProjectCalendarBlocks();
let contextConnectorTransitions=0;
function projectContext():AIProjectContextCoordinator{
  if(!aiContext)throw Error("AI project context is unavailable");
  return aiContext;
}
function contextSources(){
  const canvas=canvasSync?.snapshot(),mail=mailService?.snapshot();
  const scope=!contextConnectorTransitions&&canvas?.connected&&!canvas.running&&!canvas.lastError
    ?canvasSync?.scope()??null:null;
  const account=!contextConnectorTransitions&&mail?.connected&&!mail.running&&!mail.lastError&&mail.lastSuccess
    &&mailService?.inboxAIStatus()?.enabled ?mail.email:null;
  const now=new Date();
  const localDay=new Date(now.getTime()-now.getTimezoneOffset()*60_000).toISOString().slice(0,10);
  return contextSnapshots(localStore().listTasks(),scope,
    account&&mailStore?mailStore.list(account):[],account,knowledge().listDocuments(),
    fixedCalendar().listManualProjectCalendarSources(localDay));
}
async function withContextConnectorTransition<T>(work:()=>Promise<T>):Promise<T>{
  contextConnectorTransitions++;
  aiContext?.cancel();aiService?.cancelScope("project-context");
  try{return await work();}finally{contextConnectorTransitions--;}
}
let aiProjectKnowledge:AIProjectKnowledgeCoordinator|null=null;
function projectKnowledge():AIProjectKnowledgeCoordinator{
  if(!aiProjectKnowledge)throw Error("AI project knowledge is unavailable");
  return aiProjectKnowledge;
}
function cancelProjectPermissionRequests():void{
  aiPlanning?.cancel();aiGoals?.cancel();aiProjectKnowledge?.cancel();aiContext?.cancel();
  for(const scope of ["project-plan","project-knowledge","project-context"] as const)aiService?.cancelScope(scope);
}
function aiProjects():AIProjectStore{
  if(!aiProjectStore)throw Error("AI project permission storage is unavailable");
  return aiProjectStore;
}
const aiProjectFolders=new AIProjectFolders(id=>{
  const project=aiProjectStore?.getProject(id);
  return !!project&&!project.archivedAt;
});
let aiFolderQuestion:AIProjectFolderQuestion|null=null;
function folderQuestion():AIProjectFolderQuestion{
  return aiFolderQuestion??=new AIProjectFolderQuestion(aiProjectFolders,assistant());
}
let aiLedger: AIUsageLedger | null = null;
function assistant():AIService {
  if(!aiService)throw new Error("AI provider is not initialized");
  return aiService;
}
function planner():PlanningStore{
  if(!planningStore)throw new Error("Planning database is unavailable");
  return planningStore;
}

function knowledge(): KnowledgeStore {
  if(!knowledgeStore)throw new Error("Local knowledge database is unavailable");
  return knowledgeStore;
}
function localModels():KnowledgeOfflineModels{
  if(!offlineModels)throw Error("Local embedding models are not initialized");
  return offlineModels;
}
let notionImportService:NotionImportService|null=null;
let outlookService:GoogleCalendarService|null=null;
// No approved school OAuth adapter is configured; the production path is intentionally disabled.
const jAccountTimetable=new JAccountTimetable();
let googleCalendarService:GoogleCalendarService|null=null;
let canvasVault: CanvasCredentialVault | null = null;
let canvasSync: CanvasSyncService | null = null;
// Consume this narrowly scoped, operator-injected credential before spawning children.
const managedOrigin = process.env.STUDY_ANCHOR_CANVAS_GATEWAY_ORIGIN;
const initialManaged = (() => {
  const bearer = process.env.STUDY_ANCHOR_CANVAS_GATEWAY_BEARER;
  delete process.env.STUDY_ANCHOR_CANVAS_GATEWAY_BEARER;
  if (!managedOrigin || !bearer) return null;
  try { return new ManagedCanvasGateway(managedOrigin, bearer); }
  catch { return null; }
})();
let managedCanvas = initialManaged;
const managedPairing = (() => {
  if (!managedOrigin || initialManaged) return null;
  try { return new CanvasDesktopPairing(managedOrigin); } catch { return null; }
})();
let managedAwaitingSchool = false;
const managedAvailable = () => managedCanvas !== null || managedPairing !== null;
let managedCanvasSource: CanvasReadSource | null = null;
let canvasChanging = false;
let canvasSourceRevision = 0;
let mailStore: CampusMailStore | null = null;
let mailService: CampusMailService | null = null;
const MAIL_SYNC_UPDATED = "mail:sync-updated";
let mailAIService:MailAIReviewCoordinator|null=null;
let mailFolderAIService:MailFolderAI|null=null;
function mailFolderAI():MailFolderAI{
  return mailFolderAIService??=new MailFolderAI(assistant(),(owner,ids)=>mailAIInbox().folderAnalysis(owner,ids));
}
let mailReplyService:MailAIReply|null=null;
let mailEditService:MailAIEdit|null=null;
function mailEdit():MailAIEdit{
  return mailEditService??=new MailAIEdit(assistant(),()=>{
    if(contextConnectorTransitions)return null;
    const policy=mailService?.inboxAIStatus();
    return policy?.enabled?policy.account:null;
  });
}
let mailSubmissions:MailSubmissionLedger|null=null;
function mailReply():MailAIReply{
  return mailReplyService??=new MailAIReply(assistant(),{
    list:()=>mailAIInbox().listAIInbox(),readBody:record=>mailAIInbox().readAIInboxBody(record),
  });
}
function mailAI():MailAIReviewCoordinator{
  if(!mailAIService){
    mailAIService=new MailAIReviewCoordinator(assistant(),{
      list:()=>mailAIInbox().listAIInbox(),
      readBody:record=>mailAIInbox().readAIInboxBody(record),
      decisions:account=>localStore().mailCandidateDecisions(account),
      accept:(record,draft)=>{
        if(fixedCalendar().mailCalendarReceipt(mailCalendarIdentity(record)))throw Error(MAIL_CALENDAR_ERRORS.decided);
        return localStore().reviewMailCandidate(record,"accept",draft);
      },
    });
  }
  return mailAIService;
}

function cancelMailAI():void{
  mailAIService?.cancel();
  mailFolderAIService?.cancel();
  mailReplyService?.cancel();mailEditService?.cancel();
  aiService?.cancelScope("mail");
}
function mailAIInbox():CampusMailService{
  if(contextConnectorTransitions)throw Error("连接正在变化，请稍后重新选择邮件。");
  return campusMail();
}

function campusMail(): CampusMailService {
  if (!mailService) throw new Error("Campus email is not initialized");
  return mailService;
}
const CANVAS_SYNC_UPDATED = "canvas:sync-updated";
const sharedCloud = new SharedCloudClient();
const projectTeamTasks=new ProjectTeamTasks(sharedCloud);
let workspaceHistoryStore:WorkspaceHistoryStore|null=null;
let workspaceHistoryService:WorkspaceHistoryService|null=null;
function teamHistory():WorkspaceHistoryService{
  if(!workspaceHistoryService)throw Error("Team history database is unavailable");
  return workspaceHistoryService;
}
/** Session changes purge this account's local TEAM cache only. Sign-out must
 * still finish if the optional cache is unavailable; diagnostics never log
 * account IDs, project URLs, messages or crypto error strings. */
function purgeSignedInTeamHistory():void{
  workspaceHistoryService?.cancel();
  if(workspaceHistoryService&&sharedCloud.status().authenticated){
    try{workspaceHistoryService.purgeCurrentAccountCache();}
    catch{report("TEAM_HISTORY_CACHE_PURGE_FAILED","storage");}
  }
}
const notificationCenter=new NotificationCenter();
const nativeReminderSupported=()=>
  (process.platform==="win32"||process.platform==="darwin")&&Notification.isSupported();
function showGenericReminder(kind:"fixed"|"personal",reportOutcome:(outcome:DesktopReminderOutcome)=>void):()=>void{
  const notice=new Notification({
    title:"Study Anchor",
    body:kind==="fixed"?"有固定事项即将开始。打开 Study Anchor 的通知中心查看。":
      "有个人任务即将截止。打开 Study Anchor 的通知中心查看。",
    silent:true,
  });
  notice.once("show",()=>reportOutcome("shown"));
  notice.once("failed",()=>reportOutcome("failed"));
  notice.show();
  return ()=>{
    notice.removeAllListeners();
    notice.close();
  };
}
const desktopReminder=new DesktopReminderController({
  isSupported:nativeReminderSupported,
  candidates:(first,last)=>fixedCalendar().listReminderCandidates(first,last),
  showGeneric:report=>showGenericReminder("fixed",report),
});
const personalDesktopReminder=new DesktopReminderController({
  isSupported:nativeReminderSupported,
  candidates:(first,last)=>localStore().listPersonalReminderCandidates(first,last),
  resolveDeadline:personalDeadlineInstant,
  showGeneric:report=>showGenericReminder("personal",report),
});
let desktopReminderTimer:ReturnType<typeof setInterval>|null=null;
function cloudNoticeScope():string|null{
  const status=sharedCloud.status();
  if(!status.configured||!status.authenticated||!status.userId)return null;
  return JSON.stringify([sharedCloud.currentProjectUrl(),status.userId]);
}
const workspaceRealtime=new WorkspaceRealtimeBridge(sharedCloud,update=>{
  if(update.phase==="revoked")notificationCenter.revokeTeam(update.workspaceId);
  const scope=cloudNoticeScope();
  if(scope&&update.phase==="live"&&update.hint)notificationCenter.teamHint(scope,update.workspaceId);
  for(const window of BrowserWindow.getAllWindows()){
    if(!window.isDestroyed())window.webContents.send(IPC_CHANNELS.cloudWorkspaceLiveUpdated,update);
  }
});
let personalSync:PersonalSyncService|null=null;
let personalFiles:PersonalFileSyncService|null=null;
function personalFileService():PersonalFileSyncService{
  if(!personalFiles)throw Error("Personal file synchronization is unavailable");
  return personalFiles;
}
function personalSyncService():PersonalSyncService{
  if(!personalSync)throw new Error("Personal synchronization is not initialized");
  return personalSync;
}

function coordinator(): CanvasSyncService {
  if (!canvasSync) throw new Error("Canvas synchronization is not initialized");
  return canvasSync;
}

function credentials(): CanvasCredentialVault {
  if (!canvasVault) throw new Error("Canvas credentials are unavailable");
  return canvasVault;
}

async function selectedCanvasApi(): Promise<CanvasReadSource | null> {
  if (canvasChanging) return null;
  if (managedCanvasSource) return managedCanvasSource;
  const version = canvasSourceRevision;
  const stored = await credentials().load();
  if (version !== canvasSourceRevision) return null;
  return stored ? new CanvasApi(stored.baseUrl, stored.token) : null;
}

async function canvasApi(): Promise<CanvasReadSource> {
  const api = await selectedCanvasApi();
  if (!api) throw new Error("请先连接 Canvas，或等待切换完成。");
  return api;
}

async function changeCanvasSource<T>(work: () => Promise<T>): Promise<T> {
  if (canvasChanging) throw new Error("正在切换 Canvas 连接，请稍后重试。");
  canvasChanging = true;
  canvasSourceRevision++;
  coordinator().cancel();
  try { return await withContextConnectorTransition(work); }
  finally { canvasChanging = false; }
}

function managedCanvasStatus(connected: boolean): CanvasConnectionStatus {
  return { connected, baseUrl: SJTU_CANVAS, mode: connected ? "sjtu-managed-oauth" : null,
    managedAvailable: managedAvailable() };
}

function assertCanvasSource(revision: number): void {
  if (canvasChanging || revision !== canvasSourceRevision) throw new Error("Canvas 连接已变化，请重试。");
}

function isTrustedSender(candidate: string): boolean {
  const expectedFileUrl = pathToFileURL(join(__dirname, "../renderer/index.html")).href;
  return isTrustedRendererUrl(candidate, expectedFileUrl, process.env.ELECTRON_RENDERER_URL);
}

function requireTrustedSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedSender(event.senderFrame?.url ?? "")) {
    throw new Error("Untrusted IPC sender");
  }
}

function icsImportWindow(event:IpcMainInvokeEvent){
  requireTrustedSender(event);
  const sender=event.sender,frame=event.senderFrame;
  const owner=BrowserWindow.fromWebContents(sender);
  if(!owner||owner.isDestroyed()||sender.isDestroyed()||!frame||sender.mainFrame!==frame)
    throw Error("Calendar import requires a trusted window");
  return {owner,sender,frame};
}

function personalFileWindow(event:IpcMainInvokeEvent){
  requireTrustedSender(event);
  const ownerId=sharedCloud.currentUserId(),projectUrl=sharedCloud.currentProjectUrl();
  const sender=event.sender,frame=event.senderFrame;
  const owner=BrowserWindow.fromWebContents(sender);
  if(!owner||owner.isDestroyed()||sender.isDestroyed()||!frame||sender.mainFrame!==frame)
    throw Error("Personal file operation requires a trusted window");
  const isCurrent=()=>!owner.isDestroyed()&&!sender.isDestroyed()&&sender.mainFrame===frame&&
    isTrustedSender(frame.url)&&sharedCloud.currentUserId()===ownerId&&sharedCloud.currentProjectUrl()===projectUrl;
  return {owner,isCurrent};
}

function localStore(): LocalStore {
  if (!store) throw new Error("Local storage is not available");
  return store;
}

function registerIpcHandlers(): void {
  const logger=diagnostics;
  if(!logger)throw new Error("Diagnostics are not initialized");
  // Every renderer->Main handler shares one privacy-preserving error boundary.
  const handle:typeof ipcMain.handle=(channel,listener)=>{
    ipcMain.handle(channel,(event,...args)=>protectIpc(
      channel as IpcChannel,()=>listener(event,...args),logger,
    ));
  };
  handle(IPC_CHANNELS.appPing, (event) => {
    requireTrustedSender(event);
    return { ok: true as const };
  });
  handle(IPC_CHANNELS.appGetVersion, (event) => {
    requireTrustedSender(event);
    return app.getVersion();
  });
  handle(IPC_CHANNELS.appTrayStatus,(event)=>{
    requireTrustedSender(event);
    return desktopTray.status();
  });
  handle(IPC_CHANNELS.appTraySetEnabled,(event,enabled:unknown)=>{
    requireTrustedSender(event);
    if(quitting)throw Error("Application is quitting");
    return desktopTray.setEnabled(enabled);
  });
  handle(IPC_CHANNELS.appTrayTakeIntent,(event)=>{
    requireTrustedSender(event);
    return desktopTray.take();
  });
  handle(IPC_CHANNELS.appDesktopReminderSetQuiet,(event,quiet:unknown)=>{
    requireTrustedSender(event);
    if(quitting)throw Error("Application is quitting");
    const status=desktopReminder.setQuiet(quiet);
    personalDesktopReminder.setQuiet(quiet);
    return status;
  });
  handle(IPC_CHANNELS.appDesktopReminderSetEnabled,(event,enabled:unknown)=>{
    requireTrustedSender(event);
    if(quitting)throw Error("Application is quitting");
    return desktopReminder.setEnabled(enabled);
  });
  handle(IPC_CHANNELS.appPersonalDesktopReminderSetEnabled,(event,enabled:unknown)=>{
    requireTrustedSender(event);
    if(quitting)throw Error("Application is quitting");
    return personalDesktopReminder.setEnabled(enabled);
  });
  handle(IPC_CHANNELS.appNotifications,(event)=>{
    requireTrustedSender(event);
    const canvas=canvasSync?.snapshot(),mail=mailService?.snapshot(),canvasIdentity=canvasSync?.scope();
    const feed=notificationCenter.snapshot({
      tasks:()=>localStore().listTasks(),
      reminders:(first,last)=>fixedCalendar().listReminderCandidates(first,last),
      canvasScope:contextConnectorTransitions?null:canvasSync?.searchScope()??null,
      mailAccount:!contextConnectorTransitions&&mail?.connected&&!mail.lastError?mail.email:null,
      mail:account=>mailStore?.list(account)??[],
      mailError:!contextConnectorTransitions&&mail?.connected&&mail.email&&mail.lastError
        ?{account:mail.email,at:mail.lastAttempt}:null,
      canvasError:!contextConnectorTransitions&&canvas?.connected&&canvas.lastError&&canvasIdentity
        ?{scope:JSON.stringify([canvasIdentity.origin,canvasIdentity.accountId]),at:canvas.lastAttempt}:null,
      cloudScope:cloudNoticeScope(),
    });
    return {...feed,desktopReminder:desktopReminder.status(),personalDesktopReminder:personalDesktopReminder.status()};
  });
  handle(IPC_CHANNELS.appQuickCapture,(event,input:unknown)=>{
    requireTrustedSender(event);
    return quickCapture(input,{tasks:localStore,calendar:fixedCalendar,knowledge});
  });
  handle(IPC_CHANNELS.appSearch, (event,query:unknown) => {
    requireTrustedSender(event);
    const mail=mailService?.snapshot();
    // Resolve source scope in Main. Never accept account/scope from Renderer or query
    // a remote platform. Reads below are synchronous, so scope cannot change mid-read.
    const canvasScope=!contextConnectorTransitions?canvasSync?.searchScope()??null:null;
    const mailAccount=!contextConnectorTransitions&&mail?.connected&&!mail.lastError
      ?mail.email:null;
    return globalSearch(query,{
      canvasScope,mailAccount,
      tasks:()=>localStore().listTasks(),
      events:()=>fixedCalendar().listForDisplay(),
      plans:()=>planner().listCommitted(),
      documents:()=>knowledge().listDocuments(),
      passages:term=>knowledge().search(term),
      mail:account=>mailStore?.list(account)??[],
    });
  });
  handle(IPC_CHANNELS.tasksList, (event) => {
    requireTrustedSender(event);
    return localStore().listTasks();
  });
  handle(IPC_CHANNELS.tasksCreate, (event, input: unknown) => {
    requireTrustedSender(event);
    return localStore().createTask(input);
  });
  handle(IPC_CHANNELS.tasksPreviewCSV,(event,input:unknown)=>{
    requireTrustedSender(event);
    return taskCSVReview.preview(event.sender.id,input);
  });
  handle(IPC_CHANNELS.tasksImportCSV,(event,id:unknown)=>{
    requireTrustedSender(event);
    return taskCSVReview.commit(event.sender.id,id,rows=>localStore().importReviewedPersonalTasks(rows));
  });
  handle(IPC_CHANNELS.tasksCancelCSV,event=>{
    requireTrustedSender(event);
    taskCSVReview.clear(event.sender.id);
  });
  handle(IPC_CHANNELS.tasksExportCSV,async event=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Task export requires a trusted window");
    const {csv,count}=exportTaskCSV(localStore().listTasks());
    const target=await dialog.showSaveDialog(owner,{
      title:"导出本机个人任务（不含 Canvas）",defaultPath:"study-anchor-tasks.csv",
      filters:[{name:"CSV",extensions:["csv"]}],
    });
    if(target.canceled||!target.filePath)return {cancelled:true,count:0};
    if(extname(target.filePath).toLowerCase()!==".csv")throw Error("导出文件须使用 .csv 扩展名。");
    await writeFile(target.filePath,csv,{encoding:"utf8",flag:"wx",mode:0o600});
    return {cancelled:false,count};
  });
  handle(IPC_CHANNELS.tasksStatus,(event,input:unknown)=>{
    requireTrustedSender(event);
    return localStore().setTaskStatus(input);
  });
  handle(IPC_CHANNELS.tasksUpdate, (event, input: unknown) => {
    requireTrustedSender(event);
    return localStore().updateTask(input);
  });
  handle(IPC_CHANNELS.tasksRemove, (event, id: unknown) => {
    requireTrustedSender(event);
    return localStore().removeTask(id);
  });
  handle(IPC_CHANNELS.taskDependenciesList,(event,input:unknown)=>{
    requireTrustedSender(event);
    return localStore().listTaskDependencies(input);
  });
  handle(IPC_CHANNELS.taskDependenciesMutate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return localStore().mutateTaskDependency(input);
  });
  handle(IPC_CHANNELS.taskAttachmentsList,(event,taskId:unknown)=>{
    requireTrustedSender(event);
    return localStore().listTaskAttachments(taskId);
  });
  handle(IPC_CHANNELS.taskAttachmentsPick,async(event,taskId:unknown)=>{
    requireTrustedSender(event);
    localStore().listTaskAttachments(taskId);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Attachment picker requires a trusted window");
    const selected=await dialog.showOpenDialog(owner,{
      title:"选择要复制到本机任务的附件",properties:["openFile"],
      filters:[{name:"学习资料",extensions:[...TASK_ATTACHMENT_EXTENSIONS]}],
    });
    if(selected.canceled||selected.filePaths.length!==1)return null;
    const file=await readPickedTaskAttachment(selected.filePaths[0]);
    requireTrustedSender(event);
    return localStore().addTaskAttachment(taskId,file);
  });
  handle(IPC_CHANNELS.taskAttachmentsExport,async(event,ref:unknown)=>{
    requireTrustedSender(event);
    const {name}=localStore().readTaskAttachment(ref);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Attachment export requires a trusted window");
    const selected=await dialog.showSaveDialog(owner,{
      title:"另存附件副本",defaultPath:name,
      filters:[{name:"原附件格式",extensions:[taskAttachmentExtension(name)]}],
    });
    if(selected.canceled||!selected.filePath)return false;
    requireTrustedSender(event);
    const {content}=localStore().readTaskAttachment(ref,true);
    await saveTaskAttachmentCopy(selected.filePath,name,content);
    return true;
  });
  handle(IPC_CHANNELS.taskAttachmentsRemove,(event,ref:unknown)=>{
    requireTrustedSender(event);
    return localStore().removeTaskAttachment(ref);
  });
  handle(IPC_CHANNELS.taskEstimateRead,(event,id:unknown)=>{
    requireTrustedSender(event);
    return localStore().readTaskEstimate(id);
  });
  handle(IPC_CHANNELS.taskEstimateUpdate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return localStore().updateTaskEstimate(input);
  });
  handle(IPC_CHANNELS.taskSubtasksList,(event,id:unknown)=>{
    requireTrustedSender(event);
    return localStore().listSubtasks(id);
  });
  handle(IPC_CHANNELS.taskSubtasksMutate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return localStore().mutateSubtask(input);
  });
  handle(IPC_CHANNELS.tasksVisibility, (event, input: unknown) => {
    requireTrustedSender(event);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("Invalid task visibility request");
    }
    const data = input as Record<string, unknown>;
    if (Object.keys(data).sort().join(",") !== "id,visible" ||
        typeof data.visible !== "boolean") {
      throw new Error("Invalid task visibility request");
    }
    return localStore().setCanvasTaskVisibility(data.id, data.visible);
  });
  handle(IPC_CHANNELS.fixedCalendarList,event=>{
    requireTrustedSender(event);
    return fixedCalendar().listForDisplay();
  });
  handle(IPC_CHANNELS.canvasCalendarVisibility,(event,input:unknown)=>{
    requireTrustedSender(event);
    if(!input||typeof input!=="object"||Array.isArray(input))
      throw Error("Invalid Canvas calendar visibility request");
    const data=input as Record<string,unknown>;
    if(Object.keys(data).sort().join(",")!=="id,visible")
      throw Error("Invalid Canvas calendar visibility fields");
    return fixedCalendar().setCanvasEventVisibility(data.id,data.visible);
  });
  handle(IPC_CHANNELS.fixedCalendarCreate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return fixedCalendar().create(input);
  });
  handle(IPC_CHANNELS.fixedCalendarDelete,(event,id:unknown)=>{
    requireTrustedSender(event);
    return fixedCalendar().delete(id);
  });
  handle(IPC_CHANNELS.fixedCalendarEdit,(event,input:unknown)=>{
    requireTrustedSender(event);
    return fixedCalendar().edit(input);
  });
  handle(IPC_CHANNELS.fixedCalendarEditSeries,(event,input:unknown)=>{
    requireTrustedSender(event);
    return fixedCalendar().editSeries(input);
  });
  handle(IPC_CHANNELS.fixedCalendarDeleteSeries,(event,id:unknown)=>{
    requireTrustedSender(event);
    return fixedCalendar().deleteSeries(id);
  });
  handle(IPC_CHANNELS.fixedCalendarReminders,(event,input:unknown)=>{
    requireTrustedSender(event);
    fixedCalendar().setManualReminders(input);
  });
  handle(IPC_CHANNELS.fixedCalendarDeletedList,event=>{
    requireTrustedSender(event);
    return fixedCalendar().listDeletedManualEvents();
  });
  handle(IPC_CHANNELS.fixedCalendarDeletedRestore,(event,id:unknown)=>{
    requireTrustedSender(event);
    return fixedCalendar().restoreDeletedManualEvents(id);
  });
  handle(IPC_CHANNELS.fixedCalendarDeletedDiscard,(event,id:unknown)=>{
    requireTrustedSender(event);
    return fixedCalendar().discardDeletedManualEvents(id);
  });
  handle(IPC_CHANNELS.fixedCalendarPreviewICS,event=>{
    const {owner,sender,frame}=icsImportWindow(event);
    return icsImportReview.preview(sender.id,async()=>{
      const chosen=await dialog.showOpenDialog(owner,{
        title:"选择本机 ICS 日历",
        properties:["openFile"],filters:[{name:"iCalendar",extensions:["ics"]}],
      });
      return chosen.canceled||chosen.filePaths.length!==1?null:chosen.filePaths[0];
    },async path=>{
      if(extname(path).toLowerCase()!==".ics")throw Error("Only .ics files can be imported");
      const stat=await lstat(path);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.size>512*1024)
        throw Error("ICS import requires a regular file of at most 512 KiB");
      const buffer=await readFile(path);
      if(buffer.byteLength>512*1024)throw Error("ICS file grew beyond the import limit");
      const content=new TextDecoder("utf-8",{fatal:true}).decode(buffer);
      return {filename:basename(path),events:parseICS(content)};
    },()=>!owner.isDestroyed()&&!sender.isDestroyed()&&sender.mainFrame===frame&&isTrustedSender(frame.url));
  });
  handle(IPC_CHANNELS.fixedCalendarCancelICS,(event,id:unknown)=>{
    const {sender}=icsImportWindow(event);
    return {canceled:icsImportReview.cancel(sender.id,id)};
  });
  handle(IPC_CHANNELS.fixedCalendarConfirmICS,(event,id:unknown)=>{
    const {sender}=icsImportWindow(event);
    return icsImportReview.confirm(sender.id,id,events=>fixedCalendar().import(events));
  });
  handle(IPC_CHANNELS.fixedCalendarExportICS,async (event,includeDetails:unknown=false)=>{
    requireTrustedSender(event);
    if(typeof includeDetails!=="boolean")throw Error("ICS details option must be boolean");
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Calendar export requires a trusted window");
    const events=fixedCalendar().list();
    const selection=await dialog.showSaveDialog(owner,{
      title:includeDetails?"导出本机日历（包含地点和备注）":"导出本机日历（仅固定事件，不含个人任务）",
      defaultPath:"study-anchor-calendar.ics",
      filters:[{name:"iCalendar",extensions:["ics"]}],
    });
    if(selection.canceled||!selection.filePath)return {saved:false,eventCount:0};
    if(extname(selection.filePath).toLowerCase()!==".ics")
      throw Error("Export destination must end in .ics");
    // Never overwrite an existing file or follow an existing symlink.
    await writeFile(selection.filePath,exportICS(events,includeDetails),{encoding:"utf8",flag:"wx",mode:0o600});
    return {saved:true,eventCount:events.length};
  });
  handle(IPC_CHANNELS.planningGenerate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return planner().propose(input,localStore().listTasks());
  });
  handle(IPC_CHANNELS.planningProposals,event=>{
    requireTrustedSender(event);
    return planner().proposals();
  });
  handle(IPC_CHANNELS.planningBlocks,event=>{
    requireTrustedSender(event);
    return planner().listCommitted();
  });
  handle(IPC_CHANNELS.planningBatches,event=>{
    requireTrustedSender(event);
    return planner().batches();
  });
  handle(IPC_CHANNELS.planningApply,(event,input:unknown)=>{
    requireTrustedSender(event);
    return planner().apply(input,localStore().listTasks());
  });
  handle(IPC_CHANNELS.planningUndo,(event,id:unknown)=>{
    requireTrustedSender(event);
    return planner().undo(id);
  });
  handle(IPC_CHANNELS.planningManualCreate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return planner().createManualBlock(input,localStore().listTasks());
  });
  handle(IPC_CHANNELS.planningBlockUpdate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return planner().updateCommittedBlock(input);
  });
  handle(IPC_CHANNELS.planningBlockRemove,(event,id:unknown)=>{
    requireTrustedSender(event);
    return planner().removeCommittedBlock(id);
  });
  handle(IPC_CHANNELS.aiPlanPrepare,(event,input:unknown)=>{
    requireTrustedSender(event);
    return aiPlanner().prepare(input);
  });
  handle(IPC_CHANNELS.aiPlanConfirm,(event,approvalId:unknown)=>{
    requireTrustedSender(event);
    return aiPlanner().confirm(approvalId);
  });
  handle(IPC_CHANNELS.aiPlanCancel,event=>{
    requireTrustedSender(event);
    aiPlanner().cancel();
    assistant().cancelScope("project-plan");
    return {cancelled:true as const};
  });
  handle(IPC_CHANNELS.aiGoalPrepare,(event,input:unknown)=>{
    requireTrustedSender(event);
    return goalPlanner().prepare(input);
  });
  handle(IPC_CHANNELS.aiGoalConfirm,(event,approvalId:unknown)=>{
    requireTrustedSender(event);
    return goalPlanner().confirm(approvalId);
  });
  handle(IPC_CHANNELS.aiGoalApply,(event,input:unknown)=>{
    requireTrustedSender(event);
    if(quitting)throw Error("Application is quitting");
    return goalPlanner().apply(input);
  });
  handle(IPC_CHANNELS.aiGoalCancel,event=>{
    requireTrustedSender(event);
    goalPlanner().cancel();
    return {cancelled:true as const};
  });
  handle(IPC_CHANNELS.aiProjectKnowledgePrepare,async(event,input:unknown)=>{
    requireTrustedSender(event);
    return projectKnowledge().prepare(input);
  });
  handle(IPC_CHANNELS.aiProjectKnowledgeConfirm,(event,approvalId:unknown)=>{
    requireTrustedSender(event);
    return projectKnowledge().confirm(approvalId);
  });
  handle(IPC_CHANNELS.aiProjectKnowledgeCancel,event=>{
    requireTrustedSender(event);
    projectKnowledge().cancel();
    assistant().cancelScope("project-knowledge");
    return {cancelled:true as const};
  });
  handle(IPC_CHANNELS.aiProjectContextCatalog,async(event,includeCalendar:unknown=false,team:unknown=null)=>{
    requireTrustedSender(event);
    if(typeof includeCalendar!=="boolean")throw Error("无效的日历范围。");
    if(!includeCalendar&&team===null)return projectContext().catalog();
    const teamId=team===null?null:requireUuid(team);
    if(!mainWindow||mainWindow.isDestroyed()||mainWindow.webContents!==event.sender)
      throw Error("只能在主窗口加载日历时段。");
    // Read encrypted snapshots only after this explicit request. Do not call sync or open OAuth.
    projectContext().cancel();
    assistant().cancelScope("project-context");
    if(includeCalendar)await projectCalendarBlocks.load([
      async()=>await googleCalendarService?.projectBusySnapshot()??null,
      async()=>await outlookService?.projectBusySnapshot()??null,
    ]);
    if(teamId)await projectTeamTasks.load(teamId);
    requireTrustedSender(event);
    return projectContext().catalog(includeCalendar,teamId!==null);
  });
  handle(IPC_CHANNELS.aiProjectContextPrepare,(event,input:unknown)=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    const current=()=>!!owner&&owner===mainWindow&&!owner.isDestroyed()&&!event.sender.isDestroyed();
    return projectContext().prepare(input,{
      owner:event.sender.id,current,
      approve:async(projectId,sources)=>{
        const project=aiProjects().getProject(projectId);
        if(!current()||!project||project.archivedAt)return false;
        const safe=(text:string)=>text.replace(/[\p{Cc}\p{Cf}]/gu," ");
        const sourcesText=sources.map(x=>x.externalTime
          ?"• "+safe(x.title)+"："+x.externalTime.start+" → "+x.externalTime.end+
            (x.externalTime.allDay?"（全天，结束日期不含）":"（UTC）")
          :"• "+(x.sourceType==="task"?"个人任务":x.sourceType==="team-task-window"?"小组任务":"手动日历事项")+
            "："+safe(x.title)).join("\n");
        const dialogResult=await dialog.showMessageBox(owner!,{
          type:"question",title:"仅授权本次 AI 联合分析",message:"只为本次只读分析授权这些资料？",
          detail:"项目："+safe(project.name)+"\n"+sourcesText+
            "\n\n本次只可读取选中的资料。外部日历只提供时段，小组任务只发送截止日与完成状态，不发送标题、人员或名称。不会写入长效权限或生成任务候选；下一步仍需核对外发内容并单独确认。",
          buttons:["取消","仅本次允许并预览"],cancelId:0,defaultId:0,noLink:true,
        });
        if(!current())return false;
        requireTrustedSender(event);
        return dialogResult.response===1;
      },
    });
  });
  handle(IPC_CHANNELS.aiProjectContextConfirm,(event,id:unknown)=>{
    requireTrustedSender(event);return projectContext().confirm(id,event.sender.id);
  });
  handle(IPC_CHANNELS.aiProjectContextCreateTask,(event,input:unknown)=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner)throw Error("Task confirmation requires the active Study Anchor window");
    return projectContext().createTask(input,async draft=>{
      const priority={low:"低",normal:"普通",high:"高"}[draft.priority];
      const result=await dialog.showMessageBox(owner,{
        type:"question",title:"创建本机个人任务",message:"创建以下个人任务？",
        detail:`标题：${draft.title}\n截止日期：${draft.dueDate??"无"}\n优先级：${priority}\n\n只在本机新建任务，不会同步或发送给 AI。`,
        buttons:["取消","创建任务"],cancelId:0,defaultId:0,noLink:true,
      });
      if(owner.isDestroyed()||event.sender.isDestroyed())return false;
      requireTrustedSender(event);
      return result.response===1;
    });
  });
  handle(IPC_CHANNELS.aiProjectContextCancel,event=>{
    requireTrustedSender(event);projectContext().cancel();projectCalendarBlocks.clear();projectTeamTasks.clear();
    assistant().cancelScope("project-context");return {cancelled:true as const};
  });
  handle(IPC_CHANNELS.aiProjectsList,event=>{
    requireTrustedSender(event);
    return aiProjects().listProjects();
  });
  handle(IPC_CHANNELS.aiProjectCreate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return aiProjects().createProject(input);
  });
  handle(IPC_CHANNELS.aiProjectRename,(event,input:unknown)=>{
    requireTrustedSender(event);
    return aiProjects().renameProject(input);
  });
  handle(IPC_CHANNELS.aiProjectFolderStatus,(event,id:unknown)=>{
    requireTrustedSender(event);return aiProjectFolders.status(event.sender.id,id);
  });
  handle(IPC_CHANNELS.aiProjectFolderChoose,(event,id:unknown,source:unknown="folder")=>{
    requireTrustedSender(event);
    if(source!=="folder"&&source!=="folder-scoped"&&source!=="git")throw Error("无效的本机授权来源。");
    const window=BrowserWindow.fromWebContents(event.sender);
    if(!window||window!==mainWindow||window.isDestroyed())throw Error("请在主窗口选择本机文件夹。");
    aiFolderQuestion?.cancel(event.sender.id,parseAIProjectId(id));
    return aiProjectFolders.choose(event.sender.id,id,async()=>{
      const selected=await dialog.showOpenDialog(window,{
        title:source==="git"?"选择普通 Git 仓库根目录（下一步再选文件）"
          :source==="folder-scoped"?"选择父文件夹（下一步再选要授权的子目录）"
          :"为当前 AI 项目授权一个本机文件夹（30 分钟，仅预览）",properties:["openDirectory"],
      });
      return selected.canceled||window.isDestroyed()?null:selected.filePaths[0]??null;
    },source==="git"?async root=>{
      const selected=await dialog.showOpenDialog(window,{
        title:"仅授权这次明确选定的仓库文件（30 分钟，只读）",
        defaultPath:root,properties:["openFile","multiSelections"],
        filters:[{name:"可预览的源文件与文本",extensions:PROJECT_GIT_EXTENSIONS}],
      });
      return selected.canceled||window.isDestroyed()?null:selected.filePaths;
    }:source==="folder-scoped"?{pickDirectories:async root=>{
      const selected=await dialog.showOpenDialog(window,{
        title:"仅授权选中的子目录第一层（不包含父目录及其他子目录）",
        defaultPath:root,properties:["openDirectory","multiSelections"],
      });
      return selected.canceled||window.isDestroyed()?null:selected.filePaths;
    }}:undefined);
  });
  handle(IPC_CHANNELS.aiProjectFolderRead,(event,id:unknown,fileId:unknown)=>{
    requireTrustedSender(event);return aiProjectFolders.read(event.sender.id,id,fileId);
  });
  handle(IPC_CHANNELS.aiProjectFolderRevoke,(event,id:unknown)=>{
    requireTrustedSender(event);aiProjectFolders.revoke(event.sender.id,id);
    aiFolderQuestion?.cancel(event.sender.id,parseAIProjectId(id));
  });
  handle(IPC_CHANNELS.aiProjectFolderQuestionPrepare,(event,input:unknown)=>{
    requireTrustedSender(event);
    return folderQuestion().prepare(event.sender.id,input);
  });
  handle(IPC_CHANNELS.aiProjectFolderQuestionConfirm,(event,projectId:unknown,approvalId:unknown)=>{
    requireTrustedSender(event);
    const window=BrowserWindow.fromWebContents(event.sender);
    if(!window||window!==mainWindow||window.isDestroyed())throw Error("请在主窗口确认文件选段外发。");
    return folderQuestion().confirm(event.sender.id,projectId,approvalId,async preview=>{
      const result=await dialog.showMessageBox(window,{type:"question",title:"确认这一次文件选段外发",
        message:"发送已预览的唯一选段和问题？",
        detail:"服务商："+preview.provider+" · "+preview.endpointLabel+"\n模型："+preview.model+
          "\n这是一次可能计费的请求。请先核对应用中显示的完整内容。",
        buttons:["不发送","仅发送这一次"],defaultId:0,cancelId:0,noLink:true});
      if(window.isDestroyed())return false;
      requireTrustedSender(event);
      return result.response===1;
    });
  });
  handle(IPC_CHANNELS.aiProjectFolderQuestionCancel,(event,id:unknown)=>{
    requireTrustedSender(event);
    aiFolderQuestion?.cancel(event.sender.id,parseAIProjectId(id));
  });
  handle(IPC_CHANNELS.aiProjectArchive,(event,id:unknown)=>{
    requireTrustedSender(event);
    const project=aiProjects().archiveProject(id);
    cancelProjectPermissionRequests();
    aiProjectFolders.invalidate(project.id);
    aiFolderQuestion?.cancel(undefined,project.id);
    return project;
  });
  handle(IPC_CHANNELS.aiProjectSourceGrants,(event,id:unknown)=>{
    requireTrustedSender(event);
    return aiProjects().listSourceGrants(id);
  });
  handle(IPC_CHANNELS.aiProjectSetSourceGrant,(event,input:unknown)=>{
    requireTrustedSender(event);
    const grant=parseAIProjectSourceGrant(input);
    if(grant.sourceType==="task"){
      const source=localStore().listTasks().find(task=>
        task.id===grant.sourceId&&task.visible&&!task.completed&&task.source===null);
      if(!source)throw Error("Only visible, incomplete personal tasks without an external source can be granted to an AI project");
    }else if(grant.sourceType==="knowledge-document"){
      if(!knowledge().listDocuments().some(doc=>doc.id===grant.sourceId))
        throw Error("Only an existing local knowledge document can be granted to an AI project");
    }else if(!contextSources().some(source=>source.sourceType===grant.sourceType&&source.sourceId===grant.sourceId)){
      throw Error("Only current account cached sources can be granted to an AI project");
    }
    const result=aiProjects().setSourceGrant(grant);
    cancelProjectPermissionRequests();
    return result;
  });
  handle(IPC_CHANNELS.aiProjectRevokeSourceGrant,(event,input:unknown)=>{
    requireTrustedSender(event);
    const result=aiProjects().revokeSourceGrant(input);
    cancelProjectPermissionRequests();
    return result;
  });
  handle(IPC_CHANNELS.aiProjectActionGrants,(event,id:unknown)=>{
    requireTrustedSender(event);
    return aiProjects().listActionGrants(id);
  });
  handle(IPC_CHANNELS.aiProjectSetActionGrant,(event,input:unknown)=>{
    requireTrustedSender(event);
    const result=aiProjects().setActionGrant(input);
    cancelProjectPermissionRequests();
    return result;
  });
  handle(IPC_CHANNELS.aiProjectAudit,(event,id:unknown)=>{
    requireTrustedSender(event);
    return aiProjects().auditEvents(id);
  });
  handle(IPC_CHANNELS.aiStatus,event=>{
    requireTrustedSender(event);
    return assistant().status();
  });
  handle(IPC_CHANNELS.aiConnect,(event,input:unknown)=>{
    requireTrustedSender(event);
    mailReplyService?.cancel();mailEditService?.cancel();
    mailAIService?.cancel();
    aiPlanning?.cancel();
    aiGoals?.cancel();
    aiReviewCards?.cancel();
    aiGraphDrafts?.cancel();
    aiGraphEdges?.cancel();
    aiProjectKnowledge?.cancel();
    aiContext?.cancel();
    return assistant().connect(input);
  });
  handle(IPC_CHANNELS.aiDisconnect,event=>{
    requireTrustedSender(event);
    mailReplyService?.cancel();mailEditService?.cancel();
    mailAIService?.cancel();
    aiPlanning?.cancel();
    aiGoals?.cancel();
    aiReviewCards?.cancel();
    aiGraphDrafts?.cancel();
    aiGraphEdges?.cancel();
    aiProjectKnowledge?.cancel();
    aiContext?.cancel();
    return assistant().disconnect();
  });
  handle(IPC_CHANNELS.aiPrepare,(event,prompt:unknown)=>{
    requireTrustedSender(event);
    return assistant().prepare(prompt);
  });
  handle(IPC_CHANNELS.aiConfirm,(event,approvalId:unknown)=>{
    requireTrustedSender(event);
    return assistant().confirm(approvalId);
  });
  handle(IPC_CHANNELS.aiCancel,event=>{
    requireTrustedSender(event);
    assistant().cancelScope("chat");
    return assistant().status();
  });
  handle(IPC_CHANNELS.aiGraphEdgePrepare,(event,input:unknown)=>{
    requireTrustedSender(event);return edgeAI().prepare(input);
  });
  handle(IPC_CHANNELS.aiGraphEdgeConfirm,(event,id:unknown)=>{
    requireTrustedSender(event);return edgeAI().confirm(id);
  });
  handle(IPC_CHANNELS.aiGraphEdgeSave,(event,input:unknown)=>{
    requireTrustedSender(event);return edgeAI().save(input);
  });
  handle(IPC_CHANNELS.aiGraphEdgeCancel,(event,id:unknown)=>{
    requireTrustedSender(event);edgeAI().cancel(parseAIApprovalId(id));return {cancelled:true};
  });
  handle(IPC_CHANNELS.aiGraphDraftPrepare,(event,input:unknown)=>{
    requireTrustedSender(event);return graphAI().prepare(input);
  });
  handle(IPC_CHANNELS.aiGraphDraftConfirm,(event,id:unknown)=>{
    requireTrustedSender(event);return graphAI().confirm(id);
  });
  handle(IPC_CHANNELS.aiGraphDraftSave,(event,input:unknown)=>{
    requireTrustedSender(event);return graphAI().save(input);
  });
  handle(IPC_CHANNELS.aiGraphDraftCancel,(event,id:unknown)=>{
    requireTrustedSender(event);graphAI().cancel(parseAIApprovalId(id));return {cancelled:true};
  });
  handle(IPC_CHANNELS.aiReviewCardPrepare,(event,input:unknown)=>{
    requireTrustedSender(event);return reviewAI().prepare(input);
  });
  handle(IPC_CHANNELS.aiReviewCardConfirm,(event,id:unknown)=>{
    requireTrustedSender(event);return reviewAI().confirm(id);
  });
  handle(IPC_CHANNELS.aiReviewCardSave,(event,input:unknown)=>{
    requireTrustedSender(event);return reviewAI().save(input);
  });
  handle(IPC_CHANNELS.aiReviewCardCancel,(event,id:unknown)=>{
    requireTrustedSender(event);reviewAI().cancel(parseAIApprovalId(id));return {cancelled:true};
  });
  handle(IPC_CHANNELS.knowledgeGraph, event=>{
    requireTrustedSender(event);
    return knowledge().graph();
  });
  handle(IPC_CHANNELS.knowledgeGraphCreateNode, (event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().createGraphNode(input);
  });
  handle(IPC_CHANNELS.knowledgeGraphEditNode, (event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().editGraphNode(input);
  });
  handle(IPC_CHANNELS.knowledgeGraphLinkPreview,(event,id:unknown)=>{
    requireTrustedSender(event);
    return knowledge().previewGraphLinks(id);
  });
  handle(IPC_CHANNELS.knowledgeGraphLinkConfirm,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().confirmGraphLink(input);
  });
  handle(IPC_CHANNELS.knowledgeGraphMergePreview,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().previewGraphMerge(input);
  });
  handle(IPC_CHANNELS.knowledgeGraphMergeConfirm,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().confirmGraphMerge(input);
  });
  handle(IPC_CHANNELS.knowledgeGraphDeleteNode, (event,id:unknown)=>{
    requireTrustedSender(event);
    return knowledge().deleteGraphNode(id);
  });
  handle(IPC_CHANNELS.knowledgeGraphCreateEdge, (event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().createGraphEdge(input);
  });
  handle(IPC_CHANNELS.knowledgeGraphEditEdge,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().editGraphEdge(input);
  });
  handle(IPC_CHANNELS.knowledgeGraphDeleteEdge, (event,id:unknown)=>{
    requireTrustedSender(event);
    return knowledge().deleteGraphEdge(id);
  });
  handle(IPC_CHANNELS.knowledgeDocuments, event => {
    requireTrustedSender(event);
    return knowledge().listDocuments();
  });
  handle(IPC_CHANNELS.knowledgeGet, (event,id:unknown) => {
    requireTrustedSender(event);
    return knowledge().getDocument(id);
  });
  handle(IPC_CHANNELS.knowledgeEditLocalNote,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().editLocalNote(input);
  });
  handle(IPC_CHANNELS.knowledgeExportText,(event,input:unknown)=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Knowledge export requires a trusted window");
    return exportKnowledgeText(input,{
      get:id=>knowledge().getDocument(id),
      pick:async({defaultPath,extension})=>{
        const result=await dialog.showSaveDialog(owner,{
          title:"另存资料的本机文本快照（不含附件或复习卡）",defaultPath,
          filters:[{name:extension==="md"?"Markdown":"UTF-8 文本",extensions:extension==="md"?["md","markdown"]:["txt"]}],
        });
        return !result.canceled&&!owner.isDestroyed()?result.filePath??null:null;
      },
    });
  });
  handle(IPC_CHANNELS.knowledgeExportTranscript,(event,input:unknown)=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Transcript export requires a trusted window");
    return exportCorrectedTranscript(input,{
      get:id=>knowledge().getDocument(id),
      pick:async({defaultPath,extension})=>{
        const result=await dialog.showSaveDialog(owner,{
          title:"另存校正后的字幕副本（不修改原文件）",defaultPath,
          filters:[{name:extension==="srt"?"SRT 字幕":"WebVTT 字幕",extensions:[extension]}],
        });
        return !result.canceled&&!owner.isDestroyed()?result.filePath??null:null;
      },
    });
  });
  handle(IPC_CHANNELS.knowledgeTranscribeWav,async(event,input:unknown):Promise<AsrResult>=>{
    requireTrustedSender(event);
    const language=asrLanguage(input);
    const config=whisperConfig(process.env),decoder=ffmpegConfig(process.env);
    if(!config)throw Error("尚未配置本机 whisper.cpp。请按仓库的本机转写说明配置后重启应用。");
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Local transcription requires a trusted window");
    if(activeAsr||activeOcr)throw Error("已有一份本机媒体正在处理。");
    const controller=new AbortController(),signal=controller.signal;
    const abort=()=>controller.abort();
    activeAsr={owner:event.sender,controller};
    owner.once("closed",abort);
    try{
      const selection=await dialog.showOpenDialog(owner,{
        title:"选择有权处理的本机录音或 MP4（不上传）",properties:["openFile"],
        filters:[{name:decoder?"WAV、MP3、M4A 或 MP4":"PCM WAV 录音",extensions:decoder?["wav","mp3","m4a","mp4"]:["wav"]}],
      });
      if(signal.aborted||owner.isDestroyed()||selection.canceled||selection.filePaths.length!==1)return "cancelled";
      const transcript=await transcribeLocalRecording(selection.filePaths[0],config,language,signal,decoder);
      if(signal.aborted||owner.isDestroyed())return "cancelled";
      const destination=await dialog.showSaveDialog(owner,{
        title:"另存机器转写草稿（请核对正文与时间码）",defaultPath:"transcript-draft.srt",
        filters:[{name:"SRT 字幕",extensions:["srt"]}],
      });
      if(signal.aborted||owner.isDestroyed()||destination.canceled||!destination.filePath)return "cancelled";
      if(extname(destination.filePath).toLowerCase()!==".srt")throw Error("转写草稿必须保存为 .srt。");
      try{await writeFile(destination.filePath,transcript,{encoding:"utf8",flag:"wx",mode:0o600});}
      catch(reason){
        if((reason as NodeJS.ErrnoException).code==="EEXIST")throw Error("转写不会覆盖文件，请选择新文件名。");
        throw Error("无法保存转写草稿，请检查目录是否可写。");
      }
      return "saved";
    }catch(reason){
      if(signal.aborted)return "cancelled";
      if(reason instanceof Error&&((reason as NodeJS.ErrnoException).code||reason.name==="TypeError"))
        throw Error("无法读取指定的录音、引擎、模型或转写文件。请检查本机配置及文件权限。");
      throw reason;
    }finally{
      owner.removeListener("closed",abort);
      if(activeAsr?.controller===controller)activeAsr=null;
    }
  });
  handle(IPC_CHANNELS.knowledgeCancelTranscription,event=>{
    requireTrustedSender(event);
    if(activeAsr?.owner!==event.sender)return false;
    activeAsr.controller.abort();
    return true;
  });
  handle(IPC_CHANNELS.knowledgeOcrImage,async(event,input:unknown,kind:unknown="image")=>{
    requireTrustedSender(event);
    if(kind!=="image"&&kind!=="pdf")throw Error("无效的扫描件类型。");
    const language=parseOcrLanguage(input),config=ocrConfig(process.env);
    if(!config)throw Error("尚未配置 Tesseract 5 与语言文件。请按仓库的本机 OCR 说明配置后重启应用。");
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Local OCR requires a trusted window");
    if(activeOcr||activeAsr)throw Error("已有一份本机媒体正在处理。");
    const controller=new AbortController(),signal=controller.signal;
    const abort=()=>controller.abort();
    activeOcr={owner:event.sender,controller};
    owner.once("closed",abort);
    try{
      const pick=await dialog.showOpenDialog(owner,{
        title:"选择要离线识字并导入的文件",properties:["openFile"],
        filters:[kind==="pdf"?{name:"扫描 PDF",extensions:["pdf"]}:{name:"PNG 或 JPEG",extensions:OCR_EXTENSIONS}],
      });
      if(signal.aborted||owner.isDestroyed()||pick.canceled||pick.filePaths.length!==1)return null;
      const path=pick.filePaths[0],result=kind==="pdf"?await recognizeScannedPdf(path,config,language,signal):
        await recognizeOcrImage(path,config,language,signal);
      const latest=kind==="pdf"?await readOcrPdf(path):await readOcrImage(path);
      if(signal.aborted||owner.isDestroyed())return null;
      if(latest.sourcePath!==result.sourcePath||latest.fileHash!==result.fileHash)
        throw Error("源文件在识别期间改变，旧资料未修改。请重新选择。");
      return knowledge().importPaged(result);
    }catch(reason){
      if(signal.aborted)return null;
      if(reason instanceof Error&&((reason as NodeJS.ErrnoException).code||reason.name==="TypeError"))
        throw Error("无法读取图片、OCR 引擎、语言文件或输出。请核对配置与文件权限。");
      throw reason;
    }finally{
      owner.removeListener("closed",abort);
      if(activeOcr?.controller===controller)activeOcr=null;
    }
  });
  handle(IPC_CHANNELS.knowledgeCancelOcr,event=>{
    requireTrustedSender(event);
    if(activeOcr?.owner!==event.sender)return false;
    activeOcr.controller.abort();
    return true;
  });
  handle(IPC_CHANNELS.knowledgePreviewOcrImage,async(event,input:unknown)=>{
    requireTrustedSender(event);
    const args=typeof input==="string"?{id:input}:input;
    if(!args||typeof args!=="object"||Array.isArray(args))throw Error("无效的原件预览请求。");
    const request=args as Record<string,unknown>,fields=Object.keys(request).sort().join(",");
    if(fields!=="id"&&fields!=="id,pageNumber")throw Error("无效的原件预览请求。");
    const id=requireKnowledgeId(request.id),document=knowledge().getDocument(id);
    const pdf=document.format==="ocr-pdf",pageNumber=request.pageNumber;
    if(pdf&&(!Number.isSafeInteger(pageNumber)||(pageNumber as number)<1||(pageNumber as number)>(document.pageCount??0)))
      throw Error("当前资料没有该页。");
    if(!pdf&&(document.format!=="ocr-image"||fields!=="id"))throw Error("仅可预览识字资料的原件。");
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Local image preview requires a trusted window");
    const pick=await dialog.showOpenDialog(owner,{
      title:"选取与当前快照相同的原件，仅本机预览",properties:["openFile"],
      filters:[pdf?{name:"PDF",extensions:["pdf"]}:{name:"PNG 或 JPEG",extensions:OCR_EXTENSIONS}],
    });
    if(owner.isDestroyed()||pick.canceled||pick.filePaths.length!==1)return null;
    let source:Awaited<ReturnType<typeof readOcrImage|typeof readOcrPdf>>;
    try{source=pdf?await readOcrPdf(pick.filePaths[0]):await readOcrImage(pick.filePaths[0]);}
    catch{throw Error("不能读取所选原件，请重新选择正确的文件。");}
    if(source.fileHash!==document.contentHash)throw Error("原件与当前资料快照不一致，未打开预览。");
    if(owner.isDestroyed())return null;
    const bytes=source.format==="ocr-pdf"?
      await previewOcrPdfPage(source.bytes,pageNumber as number,AbortSignal.timeout(30_000)):source.bytes;
    if(owner.isDestroyed())return null;
    const current=knowledge().getDocument(id);
    if(current.contentHash!==source.fileHash||current.revision!==document.revision)
      throw Error("资料快照已变化，未打开预览。");
    if(bytes.length>8*1024*1024)throw Error("预览图片超过大小限制。");
    return "data:image/"+(source.format==="ocr-pdf"?"png":source.kind)+";base64,"+bytes.toString("base64");
  });
  handle(IPC_CHANNELS.knowledgeImportWebExcerpt,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().importWebExcerpt(input);
  });
  handle(IPC_CHANNELS.knowledgePassage,(event,id:unknown,ordinal:unknown)=>{
    requireTrustedSender(event);
    return knowledge().getPassage(id,ordinal);
  });
  handle(IPC_CHANNELS.knowledgeImport, async event => {
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner || owner.isDestroyed())throw new Error("Knowledge import requires a trusted window");
    const selection=await dialog.showOpenDialog(owner,{
      title:"选择 PDF、PPTX、DOCX、Markdown、HTML、LaTeX、SRT、VTT 或 TXT 资料",
      properties:["openFile"],
      filters:[{name:"PDF / PPTX / DOCX / Markdown / HTML / LaTeX / SRT / VTT / TXT",
        extensions:["pdf","pptx","docx","md","markdown","html","htm","tex","latex","srt","vtt","txt"]}],
    });
    if(selection.canceled || !selection.filePaths.length)return null;
    const source=await readSelectedKnowledgeFile(selection.filePaths[0]);
    return "pages" in source ? knowledge().importPaged(source) : knowledge().importText(source);
  });
  handle(IPC_CHANNELS.knowledgeBatchImport,async event=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Batch import requires a trusted window");
    const selection=await dialog.showOpenDialog(owner,{
      title:"批量选择本机知识库资料（一次最多 20 份）",
      properties:["openFile","multiSelections"],
      filters:[{name:"PDF / PPTX / DOCX / Markdown / HTML / LaTeX / SRT / VTT / TXT",
        extensions:["pdf","pptx","docx","md","markdown","html","htm","tex","latex","srt","vtt","txt"]}],
    });
    if(selection.canceled||!selection.filePaths.length)return null;
    return importPickedKnowledgeFiles(knowledge(),selection.filePaths);
  });
  const folderImports=new WeakMap<WebContents,MarkdownFolderImport>();
  function getFolderImport(sender:WebContents):MarkdownFolderImport{
    const previous=folderImports.get(sender);
    if(previous)return previous;
    const session=new MarkdownFolderImport();
    folderImports.set(sender,session);
    sender.on("did-start-navigation",()=>session.cancel());
    sender.once("destroyed",()=>session.cancel());
    return session;
  }
  handle(IPC_CHANNELS.knowledgeFolderPreview,event=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Folder import requires a trusted window");
    return getFolderImport(event.sender).preview(async()=>{
      const result=await dialog.showOpenDialog(owner,{
        title:"选择 Markdown 笔记文件夹或 Obsidian 仓库",properties:["openDirectory"],
      });
      return !result.canceled&&!owner.isDestroyed()?result.filePaths[0]??null:null;
    });
  });
  handle(IPC_CHANNELS.knowledgeFolderConfirm,(event,selected:unknown)=>{
    requireTrustedSender(event);
    return getFolderImport(event.sender).confirm(selected,knowledge(),()=>
      !event.sender.isDestroyed()&&isTrustedSender(event.senderFrame?.url??""));
  });
  handle(IPC_CHANNELS.knowledgeFolderCancel,event=>{
    requireTrustedSender(event);
    folderImports.get(event.sender)?.cancel();
  });
  handle(IPC_CHANNELS.knowledgeRelinkSource,(event,input:unknown)=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Source relink requires a trusted window");
    return relinkPickedKnowledgeSource(knowledge(),input,async()=>{
      const selection=await dialog.showOpenDialog(owner,{
        title:"选择移动或改名后内容相同的原文件",
        properties:["openFile"],
        filters:[{name:"资料原件（含 PNG / JPEG）",
          extensions:["pdf","pptx","docx","md","markdown","html","htm","tex","latex","srt","vtt","txt",...OCR_EXTENSIONS]}],
      });
      return !selection.canceled&&!owner.isDestroyed()?selection.filePaths[0]??null:null;
    });
  });
  handle(IPC_CHANNELS.knowledgeAuditSources,(event,ids:unknown)=>{
    requireTrustedSender(event);
    return auditKnowledgeSources(knowledge(),ids);
  });
  handle(IPC_CHANNELS.knowledgeRefreshSources,
    (event,consent:unknown,requests:unknown)=>{
      requireTrustedSender(event);
      if(consent!==true)throw Error("Explicit local source refresh consent required");
      return refreshAuditedKnowledgeSources(knowledge(),requests);
    });
  handle(IPC_CHANNELS.knowledgeDelete, (event,id:unknown) => {
    requireTrustedSender(event);
    const deleted=knowledge().deleteDocument(id);
    if(deleted&&typeof id==="string"&&aiProjectStore){
      for(const project of aiProjects().listProjects()){
        if(project.archivedAt)continue;
        aiProjects().revokeSourceGrant({
          projectId:project.id,sourceType:"knowledge-document",sourceId:id.toLowerCase(),
        });
      }
    }
    return deleted;
  });
  handle(IPC_CHANNELS.knowledgeEmbeddingStatus, event => {
    requireTrustedSender(event);
    return localModels().status();
  });
  handle(IPC_CHANNELS.knowledgeImportOfflineModel, async(event,accepted:unknown)=>{
    requireTrustedSender(event);
    if(accepted!==true)throw Error("Explicit local model import consent required");
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Model import requires a trusted window");
    const selection=await dialog.showOpenDialog(owner,{
      title:"选择你已核对来源与许可的本机 UTF-8 词向量 .vec 文件",
      properties:["openFile"],
      filters:[{name:"静态词向量文件",extensions:["vec"]}],
    });
    if(selection.canceled||!selection.filePaths.length)return null;
    return localModels().importFile(selection.filePaths[0]);
  });
  handle(IPC_CHANNELS.knowledgeNeuralRuntimeCheck,async(event)=>{
    requireTrustedSender(event);
    const script=app.isPackaged?
      join(process.resourcesPath,"neural-runtime-doctor.py"):
      join(process.cwd(),"scripts","neural-runtime-doctor.py");
    return inspectNeuralRuntime(script);
  });
  handle(IPC_CHANNELS.knowledgeImportNeuralModel,
    async(event,consent:unknown,kind:unknown)=>{
      requireTrustedSender(event);
      if(consent!==true)
        throw Error("Explicit third-party neural model license consent required");
      if(kind!=="e5"&&kind!=="bge")throw Error("Unsupported neural model family");
      const owner=BrowserWindow.fromWebContents(event.sender);
      if(!owner||owner.isDestroyed())throw Error("Neural import requires a trusted window");
      const selection=await dialog.showOpenDialog(owner,{
        title:kind==="e5"?"选择 multilingual-e5-small 的本地 ONNX 文件夹":
          "选择 bge-small-zh-v1.5 的本地 ONNX 文件夹",
        properties:["openDirectory"],
      });
      if(selection.canceled||!selection.filePaths.length)return null;
      return localModels().importNeuralDirectory(selection.filePaths[0],kind);
    });
  handle(IPC_CHANNELS.knowledgeStartOfflineIndex,event=>{
    requireTrustedSender(event);
    return localModels().startIndex();
  });
  handle(IPC_CHANNELS.knowledgeCancelOfflineIndex,event=>{
    requireTrustedSender(event);
    return localModels().cancel();
  });
  handle(IPC_CHANNELS.knowledgeRemoveOfflineModel,(event,confirmation:unknown)=>{
    requireTrustedSender(event);
    if(confirmation!=="REMOVE_LOCAL_MODEL_AND_VECTORS")
      throw Error("Explicit local model removal confirmation required");
    return localModels().remove();
  });
  handle(IPC_CHANNELS.knowledgeEvaluateOfflineModel,async(event,consent:unknown)=>{
    requireTrustedSender(event);
    if(consent!==true)throw Error("Explicit local evaluation consent required");
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Evaluation requires trusted window");
    const selection=await dialog.showOpenDialog(owner,{
      title:"选择你本地编写的检索相关性标签 JSON（只在本机使用）",
      properties:["openFile"],
      filters:[{name:"本地检索标注",extensions:["json"]}],
    });
    if(selection.canceled||!selection.filePaths.length)return null;
    return localModels().evaluateFile(selection.filePaths[0]);
  });
  handle(IPC_CHANNELS.knowledgeEvidencePage,(event,offset:unknown)=>{
    requireTrustedSender(event);
    if(!Number.isSafeInteger(offset)||(offset as number)<0||
      (offset as number)>100000)throw Error("Invalid evidence catalog offset");
    return knowledge().localEvidenceCatalog(50,offset as number);
  });
  handle(IPC_CHANNELS.knowledgeSaveEvaluationLabels,
    async(event,consent:unknown,raw:unknown)=>{
      requireTrustedSender(event);
      if(consent!==true)
        throw Error("Explicit private evaluation label export consent required");
      const cases=parseLocalEvaluationLabels(raw);
      const owner=BrowserWindow.fromWebContents(event.sender);
      if(!owner||owner.isDestroyed())
        throw Error("Private evaluation label export requires trusted window");
      const target=await dialog.showSaveDialog(owner,{
        title:"保存人工检索相关性标注（私人查询和证据引用）",
        defaultPath:"study-anchor-relevance-labels.json",
        filters:[{name:"本地检索评测标签",extensions:["json"]}],
      });
      if(target.canceled||!target.filePath)return null;
      const check=(key:string)=>assertCurrentKnowledgeEvidence(key,
        (id,ordinal)=>knowledge().getPassage(id,ordinal));
      const count=saveLocalEvaluationLabels(
        target.filePath,{schema:1,cases},check);
      return {path:target.filePath,cases:count};
    });
  handle(IPC_CHANNELS.knowledgeExportEvidenceCatalog,async(event,consent:unknown)=>{
    requireTrustedSender(event);
    if(consent!==true)throw Error("Explicit local evidence export consent required");
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Evidence export requires trusted window");
    const target=await dialog.showSaveDialog(owner,{
      title:"导出本机知识库证据目录（含私人原文片段摘要）",
      defaultPath:"study-anchor-evidence-catalog.json",
      filters:[{name:"JSON 证据目录",extensions:["json"]}],
    });
    if(target.canceled||!target.filePath)return null;
    const data=knowledge().localEvidenceCatalog(500);
    // Refuse to overwrite an existing file silently. The exported catalog
    // may include private text and must not be auto-uploaded.
    await writeFile(target.filePath,JSON.stringify({
      schema:1,kind:"study-anchor-evidence-catalog",
      createdAt:new Date().toISOString(),
      total:data.total,truncated:data.total>data.items.length,
      items:data.items,
      labelFormat:{schema:1,cases:[{id:"your-case-id",
        query:"your-manually-written-question",
        relevant:["document-uuid:revision:ordinal"]}]},
    },null,2),{mode:0o600,flag:"wx"});
    return {path:target.filePath,exported:data.items.length,
      total:data.total,truncated:data.total>data.items.length};
  });
  handle(IPC_CHANNELS.knowledgeSearch, (event,query:unknown,mode:unknown="auto") => {
    requireTrustedSender(event);
    if(mode!=="auto"&&mode!=="lexical")throw Error("Invalid knowledge search mode");
    return localModels().searchReport(query,mode);
  });
  handle(IPC_CHANNELS.knowledgeCards, event => {
    requireTrustedSender(event);
    return knowledge().listCards();
  });
  handle(IPC_CHANNELS.knowledgeCreateCard, (event,body:unknown) => {
    requireTrustedSender(event);
    return knowledge().createCard(body);
  });
  handle(IPC_CHANNELS.knowledgeEditCard,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().editCard(input);
  });
  handle(IPC_CHANNELS.knowledgeRebindCard,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().rebindCardEvidence(input);
  });
  handle(IPC_CHANNELS.knowledgeCardEvidenceHistory,(event,id:unknown)=>{
    requireTrustedSender(event);
    return knowledge().cardEvidenceHistory(id);
  });
  handle(IPC_CHANNELS.knowledgeRemoveCard, (event,id:unknown) => {
    requireTrustedSender(event);
    return knowledge().removeCard(id);
  });
  handle(IPC_CHANNELS.knowledgeReviewCard, (event,id:unknown,rating:unknown,expectedUpdatedAt:unknown) => {
    requireTrustedSender(event);
    if(typeof expectedUpdatedAt!=="string")throw Error("Missing review card version");
    return knowledge().reviewCard(id,rating,new Date(),expectedUpdatedAt);
  });
  handle(IPC_CHANNELS.knowledgeRescheduleCard,(event,input:unknown)=>{
    requireTrustedSender(event);
    return knowledge().rescheduleCard(input);
  });
  handle(IPC_CHANNELS.knowledgeMistakes,event=>{
    requireTrustedSender(event);return knowledge().listReviewMistakes();
  });
  handle(IPC_CHANNELS.knowledgeMistakeSave,(event,input:unknown)=>{
    requireTrustedSender(event);return knowledge().saveReviewMistake(input);
  });
  handle(IPC_CHANNELS.knowledgeMistakeRemove,(event,id:unknown)=>{
    requireTrustedSender(event);return knowledge().removeReviewMistake(id);
  });
  handle(IPC_CHANNELS.knowledgeReviewTask,(event,input:unknown)=>{
    requireTrustedSender(event);
    return confirmReviewTask(input,knowledge(),localStore());
  });
  handle(IPC_CHANNELS.knowledgeReviewProgress, event => {
    requireTrustedSender(event);
    return knowledge().progress();
  });
  handle(IPC_CHANNELS.backupInspect,async event=>{
    requireTrustedSender(event);
    clearRecovery();
    const ticket=recoveryGeneration,owner=event.sender,window=BrowserWindow.fromWebContents(owner);
    if(!window||window!==mainWindow||window.isDestroyed()||quitting)throw Error("需要有效的主窗口。");
    const chosen=await dialog.showOpenDialog(window,{
      title:"选择现有 Study Anchor 备份目录（包含 manifest.json）",
      defaultPath:join(app.getPath("userData"),"backups"),
      properties:["openDirectory"],buttonLabel:"检查备份",
    });
    if(chosen.canceled||chosen.filePaths.length!==1||ticket!==recoveryGeneration)return null;
    const folder=chosen.filePaths[0];
    const inspection=await inspectRecoveryFolder(folder);
    if(ticket!==recoveryGeneration||window.isDestroyed()||window!==mainWindow||quitting)return null;
    const id=randomUUID(),expires=Date.now()+10*60_000;
    pendingRecovery={id,folder,fingerprint:inspection.fingerprint,expires,owner};
    return {reviewId:id,expiresAt:new Date(expires).toISOString(),
      createdAt:inspection.createdAt,databases:inspection.databases,
      missing:inspection.missing,legacyManifest:inspection.legacyManifest,
      ...(inspection.originals.length?{originals:inspection.originals.map(({name,bytes})=>({name,bytes}))}:{})};
  });
  handle(IPC_CHANNELS.backupRestore,async(event,raw:unknown)=>{
    requireTrustedSender(event);
    const input=parseRecoveryConfirmation(raw),review=pendingRecovery;
    if(!review||review.owner!==event.sender||review.taskCommit||review.id!==input.reviewId||review.expires<=Date.now())
      throw Error("备份核验授权已失效，请重新选择备份。");
    clearRecovery();
    const target=await dialog.showSaveDialog({
      title:"为恢复数据选择一个不存在的新配置目录名称（不会覆盖现有数据）",
      defaultPath:join(app.getPath("documents"),"Study Anchor Recovered "+
        new Date().toISOString().slice(0,10)),
      buttonLabel:"创建独立恢复配置",
    });
    if(target.canceled||!target.filePath)return null;
    return recoverToNewProfile({
      folder:review.folder,destination:target.filePath,
      activeUserData:app.getPath("userData"),expectedFingerprint:review.fingerprint,
    });
  });
  handle(IPC_CHANNELS.backupCancel,event=>{
    requireTrustedSender(event);if(pendingRecovery?.owner===event.sender||!pendingRecovery)clearRecovery();return {canceled:true as const};
  });
  handle(IPC_CHANNELS.backupTaskPreview,async(event,id:unknown)=>{
    requireTrustedSender(event);
    const review=pendingRecovery;
    if(!review||review.owner!==event.sender||review.taskCommit||review.id!==id||review.expires<=Date.now())
      throw Error("备份核验授权已失效，请重新选择备份。");
    const tasks=await previewRecoveryTasks(review.folder,review.fingerprint);
    if(pendingRecovery!==review||review.taskCommit||review.expires<=Date.now())
      throw Error("备份核验授权已失效，请重新选择备份。");
    review.tasks=tasks;
    return tasks;
  });
  handle(IPC_CHANNELS.backupTaskRecover,async(event,raw:unknown)=>{
    requireTrustedSender(event);
    const {reviewId,ids}=parseRecoveryTaskSelection(raw),review=pendingRecovery;
    if(!review||review.owner!==event.sender||review.taskCommit||review.id!==reviewId||!review.tasks||review.expires<=Date.now())
      throw Error("备份核验授权已失效，请重新选择备份。");
    const selected=review.tasks.rows.filter(row=>ids.includes(row.id));
    if(selected.length!==ids.length)throw Error("只能恢复已预览的个人任务。");
    const window=BrowserWindow.fromWebContents(event.sender);
    if(!window||window!==mainWindow||window.isDestroyed()||quitting)throw Error("需要有效的主窗口。");
    review.taskCommit=true;
    try{
      const answer=await dialog.showMessageBox(window,{
        type:"question",title:"从备份恢复选中任务",message:"将 "+selected.length+" 条已选任务复制到当前配置？",
        detail:"只创建未重复的本机任务，不覆盖已有数据，不恢复附件、提醒、依赖或云同步授权。",
        buttons:["取消","复制选中任务"],defaultId:0,cancelId:0,noLink:true,
      });
      if(answer.response!==1)return null;
      if(pendingRecovery!==review||review.expires<=Date.now()||window.isDestroyed()||window!==mainWindow||quitting)
        throw Error("备份核验授权已失效，请重新选择备份。");
      const fresh=await inspectRecoveryFolder(review.folder);
      if(fresh.fingerprint!==review.fingerprint)throw Error("备份已变化，未写入任务。");
      if(pendingRecovery!==review||review.expires<=Date.now()||window.isDestroyed()||window!==mainWindow||quitting)
        throw Error("备份核验授权已失效，请重新选择备份。");
      return localStore().recoverPersonalTasks(selected);
    }finally{if(pendingRecovery===review)clearRecovery();}
  });
  handle(IPC_CHANNELS.backupCreate, async (event, includeOriginals:unknown) => {
    requireTrustedSender(event);
    if(!mailStore)throw new Error("Mail database is unavailable");
    if(includeOriginals!==undefined&&typeof includeOriginals!=="boolean")throw Error("备份选项无效。");
    let selectedOriginals:string[]|undefined;
    if(includeOriginals===true){
      const window=BrowserWindow.fromWebContents(event.sender);
      if(!window||window!==mainWindow||window.isDestroyed()||quitting)throw Error("需要有效的主窗口。");
      const chosen=await dialog.showOpenDialog(window,{
        title:"选择要随备份保存的知识库原件（最多 20 份）",
        properties:["openFile","multiSelections","dontAddToRecent"],
        filters:[{name:"知识库支持的资料",extensions:[...ORIGINAL_EXTENSIONS]}],
        buttonLabel:"备份所选文件",
      });
      if(chosen.canceled||!chosen.filePaths.length||window.isDestroyed()||window!==mainWindow||quitting)return null;
      if(chosen.filePaths.length>MAX_ORIGINALS)throw Error("一次最多备份 20 份原件。");
      selectedOriginals=chosen.filePaths;
    }
    return createLocalBackup(app.getPath("userData"),[
      {name:"tasks",store:localStore()},
      {name:"mail",store:mailStore},
      {name:"knowledge",store:knowledge()},
      {name:"planning",store:planner()},
      {name:"calendar",store:fixedCalendar()},
    ],selectedOriginals);
  });
  handle(IPC_CHANNELS.focusGuardStart,async(event,input:unknown)=>{
    requireTrustedSender(event);
    const window=BrowserWindow.fromWebContents(event.sender);
    if(!window||window!==mainWindow||window.isDestroyed()||quitting)
      throw Error("Focus protection requires the active desktop window");
    const requested=parseFocusGuardStart(input);
    const native=requested.mode==="native";
    if(requested.mode!=="shield"&&!native)return focusGuard.start(requested,window);
    if(native&&!focusGuard.status().nativePreviewAvailable)
      throw Error("当前系统或构建未启用原生专注预览。");
    const targets=native?selectNativeFocusTargets(requested.listMode,requested.appNames):[];
    if(focusApprovalPending||focusGuard.status().active)throw Error("已有专注保护在等待确认或运行中。");
    const epoch=focusApprovalEpoch;
    focusApprovalPending=true;
    try{
      const answer=await dialog.showMessageBox(window,{
        type:"question",title:native?"启用本次原生专注预览":"启用本次全屏专注保护",
        message:native?"只最小化或隐藏名单内的前台应用，不阻止启动，不关闭程序。"
          :"只将 Study Anchor 设置为全屏和置顶，不封锁其他程序。",
        detail:[...(native?["本次限制："+targets.map(id=>NATIVE_FOCUS_TARGETS.find(x=>x.id===id)!.label).join("、")]:[]),
          `本次最多 ${Math.ceil(requested.durationSeconds/60)} 分钟。权限失效、锁屏、休眠或窗口异常会自动解除。Ctrl/Cmd+Shift+F12 可随时退出。`].join("\n"),
        buttons:["取消","启用本次保护"],defaultId:0,cancelId:0,noLink:true,
      });
      if(answer.response!==1||epoch!==focusApprovalEpoch||window.isDestroyed()||window!==mainWindow||quitting)
        throw Error("未启用本次专注保护，可以改用仅计时。");
      return focusGuard.start(requested,window);
    }finally{focusApprovalPending=false;}
  });
  handle(IPC_CHANNELS.focusGuardStatus,(event)=>{
    requireTrustedSender(event);
    return focusGuard.status();
  });
  handle(IPC_CHANNELS.focusGuardStop,(event)=>{
    requireTrustedSender(event);
    return releaseFocus("manual");
  });
  handle(IPC_CHANNELS.focusList, (event) => {
    requireTrustedSender(event);
    return localStore().listFocusSessions();
  });
  handle(IPC_CHANNELS.focusExportCSV,async event=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Focus export requires a trusted window");
    return exportFocusHistory(localStore().listFocusSessionsForExport(),async()=>{
      const selected=await dialog.showSaveDialog(owner,{
        title:"导出本机专注记录",defaultPath:"study-anchor-focus.csv",
        filters:[{name:"CSV",extensions:["csv"]}],
      });
      return selected.canceled||owner.isDestroyed()?null:selected.filePath??null;
    });
  });
  handle(IPC_CHANNELS.focusFinish, (event, input: unknown) => {
    requireTrustedSender(event);
    return localStore().recordFocusSession(input);
  });
  handle(IPC_CHANNELS.focusRename, (event, input: unknown) => {
    requireTrustedSender(event);
    return localStore().renameFocusSession(input);
  });
  handle(IPC_CHANNELS.focusSummary, (event) => {
    requireTrustedSender(event);
    return localStore().focusSummary();
  });
  handle(IPC_CHANNELS.focusInsights,(event,zone:unknown)=>{
    requireTrustedSender(event);
    return localStore().focusInsights(zone);
  });
  handle(IPC_CHANNELS.focusRewards,(event)=>{
    requireTrustedSender(event);
    return localStore().focusRewards();
  });
  handle(IPC_CHANNELS.focusRewardCreate,(event,input:unknown)=>{
    requireTrustedSender(event);
    return localStore().createFocusReward(input);
  });
  handle(IPC_CHANNELS.focusRewardEdit,(event,input:unknown)=>{
    requireTrustedSender(event);
    return localStore().editFocusReward(input);
  });
  handle(IPC_CHANNELS.focusRewardRedeem,(event,input:unknown)=>{
    requireTrustedSender(event);
    return localStore().redeemFocusReward(input);
  });
  handle(IPC_CHANNELS.mailStatus, (event) => {
    requireTrustedSender(event);
    return campusMail().snapshot();
  });
  handle(IPC_CHANNELS.mailInboxAIStatus, (event) => {
    requireTrustedSender(event);
    return campusMail().inboxAIStatus();
  });
  handle(IPC_CHANNELS.mailTriageRead,(event,input:unknown)=>{
    requireTrustedSender(event);
    return mailAIInbox().readTriage(input);
  });
  handle(IPC_CHANNELS.mailTriageWrite,(event,input:unknown)=>{
    requireTrustedSender(event);
    return mailAIInbox().writeTriage(input);
  });
  handle(IPC_CHANNELS.mailInboxAISet, (event, input: unknown) => {
    requireTrustedSender(event);
    const result=mailAIInbox().setInboxAI(input);
    cancelMailAI();
    aiContext?.cancel();
    aiService?.cancelScope("project-context");
    for(const window of BrowserWindow.getAllWindows()){
      if(!window.isDestroyed())window.webContents.send(MAIL_SYNC_UPDATED);
    }
    return result;
  });
  handle(IPC_CHANNELS.mailConnect, async (event, input: unknown) => {
    requireTrustedSender(event);
    cancelMailAI();
    return withContextConnectorTransition(async()=>{
      try{return await campusMail().connect(input);}
      finally{cancelMailAI();}
    });
  });
  handle(IPC_CHANNELS.mailList, async (event) => {
    requireTrustedSender(event);
    return campusMail().list();
  });
  handle(IPC_CHANNELS.mailFolders, async (event) => {
    requireTrustedSender(event);
    mailFolderAIService?.cancel();
    return mailAIInbox().discoverFolders();
  });
  const folderOwner=(event:IpcMainInvokeEvent):number=>{
    requireTrustedSender(event);
    if(!mainWindow||mainWindow.isDestroyed()||mainWindow.webContents!==event.sender)
      throw Error("请在主窗口选择邮件文件夹。");
    return event.sender.id;
  };
  handle(IPC_CHANNELS.mailFolderPreview, async (event, id: unknown) => {
    const owner=folderOwner(event);
    mailFolderAIService?.cancel(owner);
    return mailAIInbox().previewFolder(id,owner);
  });
  handle(IPC_CHANNELS.mailFolderAIPrepare,(event,ids:unknown)=>{
    return mailFolderAI().prepare(folderOwner(event),ids);
  });
  handle(IPC_CHANNELS.mailFolderAIConfirm,(event,id:unknown)=>{
    return mailFolderAI().confirm(folderOwner(event),id);
  });
  handle(IPC_CHANNELS.mailFolderAICancel,(event,clear:unknown=false)=>{
    const owner=folderOwner(event);
    if(typeof clear!=="boolean")throw Error("无效的邮件文件夹操作。");
    if(clear)mailService?.clearFolderSnapshot();
    mailFolderAIService?.cancel(owner);
  });
  handle(IPC_CHANNELS.mailReadBody, async (event, record: unknown) => {
    requireTrustedSender(event);
    return campusMail().readApprovedBody(record as import("../shared/mail-model").MailRecord);
  });
  handle(IPC_CHANNELS.mailSavedDrafts, async (event) => {
    requireTrustedSender(event);
    return campusMail().listSavedDrafts();
  });
  handle(IPC_CHANNELS.mailSaveDraft, async (event, input: unknown) => {
    requireTrustedSender(event);
    return campusMail().saveDraft(input);
  });
  handle(IPC_CHANNELS.mailDeleteDraft, async (event, id: unknown) => {
    requireTrustedSender(event);
    await campusMail().deleteDraft(id);
    return {deleted:true as const};
  });
  handle(IPC_CHANNELS.mailSyncNow, async (event) => {
    requireTrustedSender(event);
    return campusMail().sync();
  });
  handle(IPC_CHANNELS.mailAIPrepare,async(event,selection:unknown)=>{
    requireTrustedSender(event);
    return mailAI().prepare(selection);
  });
  handle(IPC_CHANNELS.mailAIConfirm,async(event,approvalId:unknown)=>{
    requireTrustedSender(event);
    return mailAI().confirm(approvalId);
  });
  handle(IPC_CHANNELS.mailAIApply,async(event,input:unknown)=>{
    requireTrustedSender(event);
    const result=await mailAI().apply(input);
    for(const window of BrowserWindow.getAllWindows()){
      if(!window.isDestroyed())window.webContents.send(MAIL_SYNC_UPDATED);
    }
    return result;
  });
  handle(IPC_CHANNELS.mailAICancel,event=>{
    requireTrustedSender(event);
    mailAIService?.cancel();
    assistant().cancelScope("mail");
    return {canceled:true as const};
  });
  handle(IPC_CHANNELS.mailCalendarConfirm,async(event,input:unknown)=>{
    requireTrustedSender(event);
    const result=await confirmMailCalendarCandidate(input,{
      list:()=>campusMail().list(),account:()=>campusMail().snapshot().email,
      hasTaskDecision:record=>localStore().hasMailTaskDecision(record),
      alreadyAccepted:source=>fixedCalendar().mailCalendarReceipt(source),
      create:(source,draft)=>fixedCalendar().acceptMailCalendarCandidate(source,draft),
    });
    for(const window of BrowserWindow.getAllWindows())
      if(!window.isDestroyed())window.webContents.send(MAIL_SYNC_UPDATED);
    return result;
  });
  handle(IPC_CHANNELS.mailCandidates, async (event) => {
    requireTrustedSender(event);
    const records = await campusMail().list();
    if (!records.length) return [] as MailCandidate[];
    const decisions = new Map(localStore().mailCandidateDecisions(records[0].account)
      .map(item => [`${item.uidValidity}:${item.uid}`,item] as const));
    return records.flatMap(record => {
      const kind = classifyMailSubject(record.subject);
      if (!kind) return [];
      const prior=decisions.get(`${record.uidValidity}:${record.uid}`);
      const calendarAccepted=kind==="event"&&fixedCalendar().mailCalendarReceipt(mailCalendarIdentity(record));
      return [{...record,kind,decision:calendarAccepted?"accepted":prior?.decision??"pending",
        taskId:prior?.taskId??null,...(calendarAccepted?{calendarAccepted:true as const}:{})}] satisfies MailCandidate[];
    });
  });
  handle(IPC_CHANNELS.mailReviewCandidate, async (event, input: unknown) => {
    requireTrustedSender(event);
    const choice = parseMailCandidateChoice(input);
    // Main re-resolves the source, accepts only an explicit task draft, and
    // binds that draft to the reviewed mailbox and cached header snapshot.
    const record=(await campusMail().list()).find(item=>
      item.uid===choice.uid&&item.uidValidity===choice.uidValidity&&
      (!choice.review||(item.account===choice.review.account&&item.receivedAt===choice.review.receivedAt))&&
      classifyMailSubject(item.subject)!==null);
    if(!record||campusMail().snapshot().email!==record.account)
      throw Error("Mail candidate is no longer in the authorized inbox cache");
    if(fixedCalendar().mailCalendarReceipt(mailCalendarIdentity(record)))throw Error(MAIL_CALENDAR_ERRORS.decided);
    const result=localStore().reviewMailCandidate(record,choice.action,choice.review?.draft);
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(MAIL_SYNC_UPDATED);
    }
    return result;
  });
  handle(IPC_CHANNELS.mailDisconnect, async (event) => {
    requireTrustedSender(event);
    mailReplyService?.cancel();mailEditService?.cancel();
    mailAIService?.cancel();
    mailFolderAIService?.cancel();
    assistant().cancel();
    const account = campusMail().snapshot().email;
    await withContextConnectorTransition(()=>campusMail().disconnect());
    if(account){
      localStore().clearMailCandidateDecisions(account);
      fixedCalendar().clearMailCalendarReceipts(mailAccountKey(account));
    }
    return { disconnected: true as const };
  });
  const mailComposeWindow = (event: IpcMainInvokeEvent) => {
    requireTrustedSender(event);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) throw Error("Email composition requires a trusted window");
    return window;
  };
  handle(IPC_CHANNELS.mailPreviewIncomingAttachments,async(event,record:unknown)=>{
    const window=mailComposeWindow(event);
    const result=await campusMail().previewIncomingAttachments(
      record as import("../shared/mail-model").MailRecord, async subject=>{
        const choice=await dialog.showMessageBox(window,{
          type:"question",title:"仅预览来信附件清单",
          message:"读取这封邮件的附件名称、类型和大小？",
          detail:"主题："+subject+"\n不会下载文件、读取正文、标记已读或把数据交给 AI。",
          buttons:["取消","查看附件清单"],defaultId:0,cancelId:0,noLink:true,
        });
        return choice.response===1&&!window.isDestroyed()&&!event.sender.isDestroyed();
      },event.sender.id);
    return window.isDestroyed()||event.sender.isDestroyed()?null:result;
  });
  handle(IPC_CHANNELS.mailSaveIncomingAttachment,async(event,id:unknown)=>{
    const window=mailComposeWindow(event);
    let navigated=false;
    const navigation=()=>{navigated=true;};
    event.sender.on("did-start-navigation",navigation);
    const ownerCurrent=()=>!navigated&&!window.isDestroyed()&&!event.sender.isDestroyed()&&
      isTrustedSender(event.sender.getURL());
    try{return await campusMail().saveReviewedIncomingAttachment(id,event.sender.id,async(meta,extension,subject)=>{
      const choice=await dialog.showMessageBox(window,{
        type:"question",title:"仅保存这一份附件",
        message:"将选中的来信附件保存为本机新文件？",
        detail:"主题："+subject+"\n附件："+(meta.name??"未命名")+" · "+meta.mediaType+
          "\n保存不会自动打开文件、标记已读或上传到 AI。只保存你信任的文件。",
        buttons:["取消","选择保存位置"],defaultId:0,cancelId:0,noLink:true,
      });
      if(choice.response!==1||!ownerCurrent())return null;
      const result=await dialog.showSaveDialog(window,{
        title:"保存来信附件为新文件",defaultPath:"mail-attachment."+extension,
        filters:[{name:extension.toUpperCase(),extensions:[extension]}],
        properties:["dontAddToRecent"],
      });
      return result.canceled||!ownerCurrent()?null:result.filePath??null;
    },ownerCurrent);}finally{event.sender.removeListener("did-start-navigation",navigation);}
  });
  handle(IPC_CHANNELS.mailDeriveDraft,async(event,mode:unknown,record:unknown)=>{
    const window=mailComposeWindow(event);
    if(mode!=="reply-all"&&mode!=="forward")throw Error("Invalid derived mail draft mode");
    const isForward=mode==="forward";
    const result=await dialog.showMessageBox(window,{
      type:"question",title:isForward?"转发邮件摘录":"回复全部",
      message:isForward?"仅本次读取这封来信的纯文本摘录？":"仅本次读取这封来信的可见收件地址？",
      detail:isForward?"最多 2400 字，不附带原件、附件或原收件人。只填入草稿，不发送。"
        :"不读取正文或密送信息。地址只预填到草稿，仍需你确认发送。",
      buttons:["取消","继续"],cancelId:0,defaultId:0,noLink:true,
    });
    if(result.response!==1||window.isDestroyed()||event.sender.isDestroyed())return null;
    return campusMail().deriveDraft(mode,record as import("../shared/mail-model").MailRecord);
  });
  handle(IPC_CHANNELS.mailReplyLoad,(event,input:unknown)=>{
    const window=mailComposeWindow(event);
    return mailReply().load(event.sender.id,input,async()=>{
      const choice=await dialog.showMessageBox(window,{
        type:"question",title:"仅在本机预览所选邮件",
        message:"通过 IMAP 只读获取这一封邮件的纯文本？",
        detail:"这一步不会发送给模型，不读取附件，也不保存原文。",
        buttons:["取消","读取所选邮件"],defaultId:0,cancelId:0,noLink:true,
      });
      return !window.isDestroyed()&&choice.response===1;
    });
  });
  handle(IPC_CHANNELS.mailReplyPrepare,(event,input:unknown)=>{
    mailComposeWindow(event);return mailReply().prepare(event.sender.id,input);
  });
  handle(IPC_CHANNELS.mailReplyConfirm,(event,id:unknown)=>{
    const window=mailComposeWindow(event);
    return mailReply().confirm(event.sender.id,id,async preview=>{
      const choice=await dialog.showMessageBox(window,{
        type:"question",title:"确认仅本次把选段发给模型",
        message:"发送预览中列出的回复目的和来信选段？",
        detail:`服务商：${preview.provider}（${preview.endpointLabel}）\n模型：${preview.model}\n仅生成可编辑正文，不会发送邮件。`,
        buttons:["取消","发送给模型"],defaultId:0,cancelId:0,noLink:true,
      });
      return !window.isDestroyed()&&choice.response===1;
    });
  });
  handle(IPC_CHANNELS.mailReplyCancel,(event)=>{
    mailComposeWindow(event);mailReplyService?.cancel(event.sender.id);
  });
  handle(IPC_CHANNELS.mailEditPrepare,(event,input:unknown)=>{
    mailComposeWindow(event);return mailEdit().prepare(event.sender.id,input);
  });
  handle(IPC_CHANNELS.mailEditConfirm,(event,id:unknown)=>{
    const window=mailComposeWindow(event);
    return mailEdit().confirm(event.sender.id,id,async preview=>{
      const result=await dialog.showMessageBox(window,{
        type:"question",title:"确认仅本次把草稿选段发给模型",
        message:"发送预览中列出的草稿片段？",
        detail:`服务商：${preview.provider}（${preview.endpointLabel}）\n模型：${preview.model}\n仅建议替换选段，不会保存或发送邮件。`,
        buttons:["取消","发送给模型"],defaultId:0,cancelId:0,noLink:true,
      });
      return !window.isDestroyed()&&result.response===1;
    });
  });
  handle(IPC_CHANNELS.mailEditCancel,(event)=>{
    mailComposeWindow(event);mailEditService?.cancel(event.sender.id);
  });
  handle(IPC_CHANNELS.mailSubmissions,event=>{
    mailComposeWindow(event);return campusMail().listSubmissions();
  });
  handle(IPC_CHANNELS.mailSubmissionReconcile,(event,id:unknown,action:unknown)=>{
    const window=mailComposeWindow(event);
    return campusMail().reconcileSubmission(id,action,async(entry,choice)=>{
      const allowRetry=choice==="retry_allowed";
      const approval=await dialog.showMessageBox(window,{
        type:"warning",title:"人工核对邮件发送结果",
        message:allowRetry?"确认已核对，并允许之后重新走发送确认？":"确认你已从外部核实这封邮件存在？",
        detail:[entry.messageId,allowRetry
          ?"找不到「已发送」副本不代表没有投递。若原件已经送达，再发可能重复。本次确认不会立即发送。"
          :"这里只记录你的核对结果，不代表系统或服务器验证了投递。"].join("\n"),
        buttons:["取消",allowRetry?"允许重新预览":"记录已核实"],defaultId:0,cancelId:0,noLink:true,
      });
      return !window.isDestroyed()&&approval.response===1;
    });
  });
  handle(IPC_CHANNELS.mailPickAttachment, async event => {
    const window = mailComposeWindow(event);
    return campusMail().pickAttachment(event.sender.id, async () => {
      const selected = await dialog.showOpenDialog(window, {
        title: "选择要发送的本机邮件附件（单个最多 5 MiB）",
        properties: ["openFile"],
        filters: [{name: "常用文档和图片", extensions: [...TASK_ATTACHMENT_EXTENSIONS]}],
      });
      return selected.canceled || selected.filePaths.length !== 1 || window.isDestroyed() ? null : selected.filePaths[0];
    });
  });
  handle(IPC_CHANNELS.mailRemoveAttachment, (event, id: unknown) => {
    mailComposeWindow(event);
    return campusMail().removeAttachment(event.sender.id, id);
  });
  handle(IPC_CHANNELS.mailCancelCompose, (event, keepAttachments: unknown) => {
    mailComposeWindow(event);
    if (typeof keepAttachments !== "boolean") throw Error("Invalid compose cancellation");
    campusMail().cancelCompose(event.sender.id, keepAttachments);
  });
  handle(IPC_CHANNELS.mailPrepareSend, async (event, input: unknown) => {
    mailComposeWindow(event);
    return campusMail().prepareSend(input, event.sender.id);
  });
  handle(IPC_CHANNELS.mailConfirmSend, async (event, confirmationId: unknown) => {
    const window = mailComposeWindow(event);
    return campusMail().confirmSend(confirmationId, event.sender.id, async preview => {
      const files = preview.attachments.map(file => `${file.name}（${file.bytes.toLocaleString("zh-CN")} 字节）`);
      const choice = await dialog.showMessageBox(window, {
        type: "question", title: "确认发送校园邮件",
        message: "发送后无法撤回。确认发送已核对的邮件？",
        detail: [`发件人：${preview.from}`, `收件人：${preview.to.join("、")}`,
          `抄送：${preview.cc?.join("、")||"无"}`, `密送：${preview.bcc?.join("、")||"无"}`,
          `主题：${preview.subject}`,
          files.length ? `附件（${files.length}）：\n${files.join("\n")}` : "附件：无"].join("\n"),
        buttons: ["取消", "确认发送"], defaultId: 0, cancelId: 0, noLink: true,
      });
      return !window.isDestroyed() && choice.response === 1;
    });
  });
  const notion=()=>{
    if(!notionImportService)throw Error("Notion 导入暂不可用。");
    return notionImportService;
  };
  handle(IPC_CHANNELS.notionImportStatus,event=>{
    requireTrustedSender(event);return notion().status();
  });
  handle(IPC_CHANNELS.notionImportConnect,(event,token:unknown)=>{
    requireTrustedSender(event);return notion().connect(String(event.sender.id),token);
  });
  handle(IPC_CHANNELS.notionImportDisconnect,event=>{
    requireTrustedSender(event);return notion().disconnect();
  });
  handle(IPC_CHANNELS.notionImportColumns,(event,id:unknown)=>{
    requireTrustedSender(event);return notion().listColumns(String(event.sender.id),id);
  });
  handle(IPC_CHANNELS.notionImportPreview,(event,raw:unknown)=>{
    requireTrustedSender(event);
    return notion().preview(String(event.sender.id),raw,(read,request)=>{
      const scope=notionTaskScope(request.sourceId,request.mapping),db=localStore();
      return new Map(read.rows.map(row=>[row.id,db.planNotionTask(notionLocalId("task",row.id),scope,row)]));
    },(read,sourceId)=>knowledge().planNotionNote(notionLocalId("note",sourceId),read.title,read.text));
  });
  handle(IPC_CHANNELS.notionImportCommit,(event,id:unknown,rows:unknown)=>{
    requireTrustedSender(event);
    return notion().commit(String(event.sender.id),id,rows,(preview,request,selected,reviewed)=>{
      if(preview.kind==="note"&&reviewed.kind==="note"&&reviewed.plan)
        return knowledge().applyNotionNoteRefresh(notionLocalId("note",request.sourceId),preview.title,preview.text,reviewed.plan);
      if(preview.kind!=="tasks"||request.kind!=="tasks"||reviewed.kind!=="tasks")throw Error("无效的 Notion 任务预览。");
      const chosen=new Set(selected);
      const plans=new Map(reviewed.rows.map(row=>[row.id,row.plan]));
      return localStore().applyNotionTaskRefresh(notionTaskScope(request.sourceId,request.mapping),
        preview.rows.filter(row=>chosen.has(row.id)).map(row=>({
          id:notionLocalId("task",row.id),fields:{title:row.title,description:row.description,dueDate:row.dueDate},
          plan:plans.get(row.id)??{action:"protected"},
        })));
    });
  });
  handle(IPC_CHANNELS.notionImportCancel,event=>{
    requireTrustedSender(event);return notion().cancel(String(event.sender.id));
  });
  handle(IPC_CHANNELS.jAccountTimetableStatus,event=>{
    requireTrustedSender(event);return jAccountTimetable.status();
  });
  handle(IPC_CHANNELS.jAccountTimetableRead,(event,term:unknown)=>{
    requireTrustedSender(event);
    const window=BrowserWindow.fromWebContents(event.sender);
    if(!window||window!==mainWindow||window.isDestroyed()||quitting)throw Error("需要有效的主窗口。");
    return jAccountTimetable.read(term,async requested=>{
      const result=await dialog.showMessageBox(window,{
        type:"question",title:"读取本人交大课表",message:`仅在本机只读预览${requested??"当前学期"}课表？`,
        detail:"不读取成绩、考试或其他账号；不会保存、上传、发给 AI 或写入日历。",
        buttons:["取消","读取课表"],defaultId:0,cancelId:0,noLink:true,
      });
      return result.response===1&&!window.isDestroyed()&&!quitting;
    });
  });
  handle(IPC_CHANNELS.jAccountTimetableCancel,event=>{
    requireTrustedSender(event);jAccountTimetable.cancel();
  });
  const googleCalendar=()=>{
    if(!googleCalendarService)throw new Error("Google 日历连接暂不可用。");
    return googleCalendarService;
  };
  handle(IPC_CHANNELS.googleCalendarStatus,event=>{
    requireTrustedSender(event);
    return googleCalendar().status();
  });
  handle(IPC_CHANNELS.googleCalendarConnect,event=>{
    requireTrustedSender(event);
    return googleCalendar().connect();
  });
  handle(IPC_CHANNELS.googleCalendarSync,event=>{
    requireTrustedSender(event);
    return googleCalendar().sync();
  });
  handle(IPC_CHANNELS.googleCalendarCancel,event=>{
    requireTrustedSender(event);
    return googleCalendar().cancelAndRead();
  });
  handle(IPC_CHANNELS.googleCalendarDisconnect,event=>{
    requireTrustedSender(event);
    return googleCalendar().disconnect();
  });
  const outlookCalendar=()=>{
    if(!outlookService)throw new Error("Outlook 日历连接暂不可用。");
    return outlookService;
  };
  handle(IPC_CHANNELS.outlookCalendarStatus,event=>{
    requireTrustedSender(event);
    return outlookCalendar().status();
  });
  handle(IPC_CHANNELS.outlookCalendarConnect,event=>{
    requireTrustedSender(event);
    return outlookCalendar().connect();
  });
  handle(IPC_CHANNELS.outlookCalendarSync,event=>{
    requireTrustedSender(event);
    return outlookCalendar().sync();
  });
  handle(IPC_CHANNELS.outlookCalendarCancel,event=>{
    requireTrustedSender(event);
    return outlookCalendar().cancelAndRead();
  });
  handle(IPC_CHANNELS.outlookCalendarDisconnect,event=>{
    requireTrustedSender(event);
    return outlookCalendar().disconnect();
  });
  handle(IPC_CHANNELS.canvasStatus, async (event): Promise<CanvasConnectionStatus> => {
    requireTrustedSender(event);
    if (canvasChanging) throw new Error("正在切换 Canvas 连接，请稍后重试。");
    if (managedCanvasSource) return managedCanvasStatus(true);
    const stored = await credentials().load();
    if (!stored) return { connected: false, baseUrl: null, mode: null, managedAvailable: managedAvailable() };
    return { connected: true, baseUrl: stored.baseUrl, mode: "developer-local-token", managedAvailable: managedAvailable() };
  });
  handle(IPC_CHANNELS.canvasManagedOpen, async (event):Promise<CanvasManagedOpenResult> => {
    requireTrustedSender(event);
    return changeCanvasSource(async()=>{
      if (await credentials().load()) throw new Error("请先断开开发者个人 Token，再启用学校授权。");
      if (managedPairing && !managedAwaitingSchool) {
        const pairing = await managedPairing.begin();
        try { await shell.openExternal(managedPairing.approvalPage()); }
        catch { managedPairing.cancel(); throw new Error("无法打开 Canvas 配对浏览器窗口。"); }
        managedCanvas = null;
        managedCanvasSource = null;
        return { opened: true, pairing };
      }
      if (!managedCanvas) throw new Error("尚未配置学校批准的 Canvas 授权服务。");
      try { await shell.openExternal(managedCanvas.browserEntry()); }
      catch { throw new Error("无法打开 Canvas 授权浏览器窗口。"); }
      return { opened: true };
    });
  });
  handle(IPC_CHANNELS.canvasManagedVerify, async event => {
    requireTrustedSender(event);
    const result = await changeCanvasSource(async () => {
      if (await credentials().load()) throw new Error("请先断开开发者个人 Token，再启用学校授权。");
      if (!managedCanvas && managedPairing) {
        managedCanvas = await managedPairing.claim();
        if (!managedCanvas) throw new Error("浏览器尚未确认配对，请输入桌面显示的配对码后再试。");
      }
      const gateway = managedCanvas;
      if (!gateway) throw new Error("尚未配置学校批准的 Canvas 授权服务。");
      let userId: number | null;
      try { userId = await gateway.connectedAccount(); }
      catch(error) {
        if(managedPairing && error instanceof Error && error.message.includes("invalid or expired")) {
          managedCanvas = null;
          managedCanvasSource = null;
          managedAwaitingSchool = false;
        }
        throw error;
      }
      if (userId === null) {
        managedAwaitingSchool = true;
        try { await shell.openExternal(gateway.browserEntry()); }
        catch { throw new Error("配对已完成，但未能打开 Canvas 授权页。请再次点击浏览器授权。"); }
        return { status: managedCanvasStatus(false), courses: [], needsSchoolApproval: true as const };
      }
      const source = gateway.reader(userId);
      const courses = await source.listCourses();
      managedCanvasSource = source;
      managedAwaitingSchool = false;
      return { status: managedCanvasStatus(true), courses };
    });
    if (result.status.connected) void coordinator().sync();
    return result;
  });
  handle(IPC_CHANNELS.canvasConnect, async (event, input: unknown) => {
    requireTrustedSender(event);
    if (managedCanvasSource) throw new Error("请先撤销当前学校授权连接。");
    const result = await changeCanvasSource(async () => {
      managedPairing?.cancel();
      if(managedPairing)managedCanvas = null;
      managedAwaitingSchool = false;
      const config = parseCanvasPersonalTokenInput(input);
      const api = new CanvasApi(config.baseUrl, config.token);
      const [courses] = await Promise.all([api.listCourses(),api.getCurrentUserId()]);
      await credentials().save({ baseUrl: api.origin, token: config.token });
      return {
        status: { connected: true, baseUrl: api.origin, mode: "developer-local-token" as const,
          managedAvailable: managedAvailable() },
        courses,
      };
    });
    void coordinator().sync();
    return result;
  });
  handle(IPC_CHANNELS.canvasCourses, async (event) => {
    requireTrustedSender(event);
    return (await canvasApi()).listCourses();
  });
  handle(IPC_CHANNELS.canvasAssignments, async (event, courseId: unknown) => {
    requireTrustedSender(event);
    return (await canvasApi()).listAssignments(courseId);
  });
  handle(IPC_CHANNELS.canvasImported, async (event, courseInput: unknown) => {
    requireTrustedSender(event);
    const courseId = parseCanvasCourseId(courseInput);
    const api = await canvasApi();
    const accountId = await api.getCurrentUserId();
    return localStore().listImportedCanvasAssignmentIds(api.origin, accountId, courseId);
  });
  handle(IPC_CHANNELS.canvasImportAssignment, async (
    event, courseInput: unknown, assignmentInput: unknown,
  ) => {
    requireTrustedSender(event);
    const courseId = parseCanvasCourseId(courseInput);
    const assignmentId = parseCanvasCourseId(assignmentInput);
    const revision = canvasSourceRevision;
    const api = await canvasApi();
    const accountId = await api.getCurrentUserId();
    // Renderer controls only IDs. Fetch the authoritative assignment from Canvas.
    const assignments = await api.listAssignments(courseId);
    const assignment = assignments.find((item) => item.id === assignmentId);
    if (!assignment) throw new Error("Assignment not present in the currently authorized Canvas course");
    assertCanvasSource(revision);
    return localStore().importCanvasAssignment(api.origin, accountId, assignment);
  });
  handle(IPC_CHANNELS.canvasSyncCourse, async (event, courseInput: unknown) => {
    requireTrustedSender(event);
    const courseId = parseCanvasCourseId(courseInput);
    const revision = canvasSourceRevision;
    const api = await canvasApi();
    const accountId = await api.getCurrentUserId();
    const assignments = await api.listAssignments(courseId);
    assertCanvasSource(revision);
    return localStore().syncImportedCanvasAssignments(api.origin, accountId, courseId, assignments);
  });
  handle(IPC_CHANNELS.canvasSyncNow, async (event) => {
    requireTrustedSender(event);
    return coordinator().sync();
  });
  handle(IPC_CHANNELS.canvasSyncStatus, (event) => {
    requireTrustedSender(event);
    return coordinator().snapshot();
  });
  handle(IPC_CHANNELS.canvasCourseSettings, async (event) => {
    requireTrustedSender(event);
    return coordinator().courseSettings();
  });
  handle(IPC_CHANNELS.canvasSetCourseEnabled, async (event, input: unknown) => {
    requireTrustedSender(event);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("Invalid course synchronization setting");
    }
    const data = input as Record<string, unknown>;
    if (Object.keys(data).sort().join(",") !== "courseId,enabled" ||
      typeof data.courseId !== "number" || typeof data.enabled !== "boolean") {
      throw new Error("Invalid course synchronization setting");
    }
    await coordinator().setCourseEnabled(data.courseId, data.enabled);
    return { saved: true };
  });
  handle(IPC_CHANNELS.canvasDisconnect, async (event) => {
    requireTrustedSender(event);
    return changeCanvasSource(async () => {
      if (managedCanvasSource && managedCanvas) {
        await managedCanvas.disconnect(await managedCanvasSource.getCurrentUserId());
        managedCanvasSource = null;
      } else {
        await credentials().clear();
      }
      managedPairing?.cancel();
      if(managedPairing)managedCanvas = null;
      managedAwaitingSchool = false;
      return { disconnected: true };
    });
  });
  // Supabase candidate PoC. All REST calls run in Main with the user's JWT;
  // service-role keys are explicitly rejected and never enter renderer storage.
  handle(IPC_CHANNELS.cloudStatus, (event) => {
    requireTrustedSender(event);
    return sharedCloud.status();
  });
  handle(IPC_CHANNELS.cloudConfigure, (event, input: unknown) => {
    requireTrustedSender(event);
    projectTeamTasks.clear();
    clearRecovery();
    taskCSVReview.clear();
    notificationCenter.clearCloud();
    workspaceRealtime.stop();
    purgeSignedInTeamHistory();
    return sharedCloud.configure(input);
  });
  handle(IPC_CHANNELS.cloudLogin, (event, input: unknown) => {
    requireTrustedSender(event);
    projectTeamTasks.clear();
    notificationCenter.clearCloud();
    workspaceRealtime.stop();
    purgeSignedInTeamHistory();
    return sharedCloud.login(input);
  });
  handle(IPC_CHANNELS.cloudSignup, (event, input: unknown) => {
    requireTrustedSender(event);
    projectTeamTasks.clear();
    notificationCenter.clearCloud();
    workspaceRealtime.stop();
    purgeSignedInTeamHistory();
    return sharedCloud.signUp(input);
  });
  handle(IPC_CHANNELS.cloudLogout, (event) => {
    requireTrustedSender(event);
    projectTeamTasks.clear();
    notificationCenter.clearCloud();
    workspaceRealtime.stop();
    purgeSignedInTeamHistory();
    sharedCloud.signOut();
    return sharedCloud.status();
  });
  handle(IPC_CHANNELS.cloudWorkspaces, (event) => {
    requireTrustedSender(event);
    return sharedCloud.listWorkspaces();
  });
  handle(IPC_CHANNELS.cloudCreateWorkspace, (event, name: unknown, displayName: unknown) => {
    requireTrustedSender(event);
    return sharedCloud.createWorkspace(name, displayName);
  });
  handle(IPC_CHANNELS.cloudCreateInvite, (event, workspaceId: unknown) => {
    requireTrustedSender(event);
    return sharedCloud.createInvite(workspaceId);
  });
  handle(IPC_CHANNELS.cloudJoinWorkspace, (event, token: unknown, displayName: unknown) => {
    requireTrustedSender(event);
    return sharedCloud.joinWorkspace(token, displayName);
  });
  handle(IPC_CHANNELS.cloudLeaveWorkspace, (event,workspaceInput:unknown,confirmation:unknown)=>{
    requireTrustedSender(event);
    if(confirmation!=="LEAVE_WORKSPACE")throw Error("退出小组前需要明确确认。");
    const workspace=requireUuid(workspaceInput).toLowerCase();
    projectTeamTasks.clear();
    return sharedCloud.withinTaskSession(async check=>{
      const left=await sharedCloud.leaveWorkspace(workspace);
      check();
      workspaceRealtime.stopWatching(workspace);
      notificationCenter.revokeTeam(workspace);
      let cacheCleared=true;
      try{workspaceHistoryService?.revokeCurrentWorkspace(workspace);}
      catch{
        cacheCleared=false;
        report("TEAM_HISTORY_CACHE_PURGE_FAILED","storage");
      }
      return {left,cacheCleared};
    });
  });
  handle(IPC_CHANNELS.cloudRevokeMember, async (event, workspaceId:unknown,userId:unknown) => {
    requireTrustedSender(event);
    const result=await sharedCloud.revokeWorkspaceMember(workspaceId,userId);
    // A member on another device is cut off by service RLS; local live watchers
    // also revalidate membership on the next refresh. No client can grant access.
    return result;
  });
  handle(IPC_CHANNELS.cloudMembers, (event, workspaceId: unknown) => {
    requireTrustedSender(event);
    return sharedCloud.listMembers(workspaceId);
  });
  handle(IPC_CHANNELS.cloudMessages, (event, workspaceId: unknown) => {
    requireTrustedSender(event);
    return sharedCloud.listMessages(workspaceId);
  });
  handle(IPC_CHANNELS.cloudWorkspaceSnapshot, (event, workspaceId:unknown) => {
    requireTrustedSender(event);
    return sharedCloud.withinTaskSession(async check=>{
      const snapshot=await (workspaceHistoryService
        ? workspaceHistoryService.snapshot(workspaceId)
        : sharedCloud.workspaceSnapshot(workspaceId));
      check();
      return {...snapshot,tasks:await sharedCloud.withTaskMetadata(workspaceId,snapshot.tasks)};
    });
  });
  handle(IPC_CHANNELS.cloudClearTeamHistory, (event,confirmation:unknown)=>{
    requireTrustedSender(event);
    if(confirmation!=="ERASE_CURRENT_TEAM_CACHE")
      throw Error("Explicit team cache deletion confirmation required");
    return teamHistory().purgeCurrentAccountCache();
  });
  handle(IPC_CHANNELS.cloudWorkspaceHistoryOlder, (event,workspaceId:unknown,
    kind:"message"|"task",before:unknown) => {
    requireTrustedSender(event);
    return sharedCloud.withinTaskSession(async check=>{
      const page=await teamHistory().older(workspaceId,kind,before);
      check();
      return kind==="task"?{...page,items:await sharedCloud.withTaskMetadata(workspaceId,
        page.items.filter((row):row is SharedTask=>"completed" in row))}:page;
    });
  });
  handle(IPC_CHANNELS.cloudWatchWorkspace, (event, workspaceId:unknown) => {
    requireTrustedSender(event);
    return workspaceRealtime.watch(workspaceId);
  });
  handle(IPC_CHANNELS.cloudStopWorkspaceWatch, (event, workspaceId:unknown) => {
    requireTrustedSender(event);
    return workspaceRealtime.stopWatching(workspaceId);
  });
  handle(IPC_CHANNELS.cloudSendMessage, (event, workspaceId: unknown, draft:unknown) => {
    requireTrustedSender(event);
    return sharedCloud.sendMessage(workspaceId,draft);
  });
  handle(IPC_CHANNELS.cloudTasks, (event, workspaceId: unknown) => {
    requireTrustedSender(event);
    return sharedCloud.withinTaskSession(async check=>{
      const rows=await sharedCloud.listTasks(workspaceId);
      check();
      return sharedCloud.withTaskMetadata(workspaceId,rows);
    });
  });
  handle(IPC_CHANNELS.cloudMySharedTasks,event=>{
    requireTrustedSender(event);
    return sharedCloud.mySharedTasks();
  });
  let teamFileStage:{owner:number;workspace:string;choice:TeamFileChoice;content:Uint8Array;
    check:()=>void;timer:ReturnType<typeof setTimeout>}|null=null;
  const clearTeamFileStage=()=>{
    if(teamFileStage){clearTimeout(teamFileStage.timer);teamFileStage=null;}
  };
  const teamFileWindow=(event:IpcMainInvokeEvent)=>{
    requireTrustedSender(event);
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner||owner.isDestroyed())throw Error("Team files require a trusted window");
    return owner;
  };
  handle(IPC_CHANNELS.cloudTeamFiles,(event,workspace:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.teamFiles(workspace,"list");
  });
  handle(IPC_CHANNELS.cloudTeamFilePick,(event,workspaceInput:unknown,folderInput:unknown,audienceInput:unknown)=>{
    const owner=teamFileWindow(event),workspace=requireKnowledgeId(workspaceInput).toLowerCase();
    const folder=teamFileFolder(folderInput),audience=teamFileAudience(audienceInput);
    clearTeamFileStage();
    return sharedCloud.withinTaskSession(async check=>{
      const authorized=await sharedCloud.teamFiles(workspace,"list");
      if(authorized.kind!=="ready")throw Error("小组文件服务尚不可用。");
      const selected=await dialog.showOpenDialog(owner,{title:"选择要共享的小组文件（最大 2 MiB）",
        properties:["openFile"],filters:[{name:"小组文件",extensions:[...TEAM_FILE_EXTENSIONS]}]});
      check();
      if(selected.canceled||selected.filePaths.length!==1||owner.isDestroyed())return null;
      const attachment=await readPickedTaskAttachment(selected.filePaths[0],TEAM_FILE_MAX_BYTES,
        "请选择不超过 2 MiB 的普通文件；不支持符号链接。");
      check();
      if(owner.isDestroyed())return null;
      const choice={id:randomUUID(),filename:teamFileName(attachment.name),bytes:attachment.content.length,folder,audience};
      clearTeamFileStage();
      const timer=setTimeout(()=>{if(teamFileStage?.choice.id===choice.id)clearTeamFileStage();},120000);
      teamFileStage={owner:event.sender.id,workspace,choice,content:attachment.content,check,timer};
      return choice;
    });
  });
  handle(IPC_CHANNELS.cloudTeamFileConfirm,async(event,workspaceInput:unknown,idInput:unknown)=>{
    teamFileWindow(event);
    const workspace=requireKnowledgeId(workspaceInput).toLowerCase(),id=requireKnowledgeId(idInput);
    const stage=teamFileStage;
    if(!stage||stage.owner!==event.sender.id||stage.workspace!==workspace||stage.choice.id!==id)
      throw Error("文件预览已失效，请重新选择。");
    stage.check();
    const result=await sharedCloud.teamFiles(workspace,"upload",id,stage);
    if(result.kind==="ready"&&teamFileStage===stage)clearTeamFileStage();
    return result;
  });
  handle(IPC_CHANNELS.cloudTeamFileCancel,(event,id:unknown)=>{
    requireTrustedSender(event);
    if(teamFileStage?.owner===event.sender.id&&teamFileStage?.choice.id===id)clearTeamFileStage();
  });
  handle(IPC_CHANNELS.cloudTaskAttachments,(event,workspace:unknown,task:unknown,input:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.taskAttachments(workspace,task,input);
  });
  handle(IPC_CHANNELS.cloudChatFileSend,(event,workspace:unknown,input:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.sendChatFile(workspace,input);
  });
  handle(IPC_CHANNELS.cloudChatFiles,(event,workspace:unknown,ids:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.chatFiles(workspace,ids);
  });
  handle(IPC_CHANNELS.cloudChatFileSave,(event,workspace:unknown,message:unknown,file:unknown,
    filename:unknown,digest:unknown)=>{
    const owner=teamFileWindow(event),name=teamFileName(filename);
    return sharedCloud.withinTaskSession(async check=>{
      const chosen=await dialog.showSaveDialog(owner,{title:"保存聊天附件副本（不覆盖）",defaultPath:name,
        filters:[{name:"原始附件格式",extensions:[taskAttachmentExtension(name)]}]});
      check();
      if(chosen.canceled||!chosen.filePath||owner.isDestroyed())return false;
      const bytes=await sharedCloud.downloadChatFile(workspace,message,file,name,digest);
      check();
      if(owner.isDestroyed())return false;
      await saveTaskAttachmentCopy(chosen.filePath,name,bytes);
      return true;
    });
  });
  handle(IPC_CHANNELS.cloudTaskAttachmentSave,(event,workspace:unknown,task:unknown,link:unknown,
    file:unknown,nameInput:unknown,digest:unknown)=>{
    const owner=teamFileWindow(event),name=teamFileName(nameInput);
    return sharedCloud.withinTaskSession(async check=>{
      const chosen=await dialog.showSaveDialog(owner,{title:"保存任务附件副本（不覆盖）",defaultPath:name,
        filters:[{name:"原始附件格式",extensions:[taskAttachmentExtension(name)]}]});
      check();
      if(chosen.canceled||!chosen.filePath||owner.isDestroyed())return false;
      const bytes=await sharedCloud.downloadTaskAttachment(workspace,task,link,file,name,digest);
      check();
      if(owner.isDestroyed())return false;
      await saveTaskAttachmentCopy(chosen.filePath,name,bytes);
      return true;
    });
  });
  handle(IPC_CHANNELS.cloudTeamFileSave,(event,workspace:unknown,id:unknown,nameInput:unknown,digest:unknown)=>{
    const owner=teamFileWindow(event),name=teamFileName(nameInput);
    return sharedCloud.withinTaskSession(async check=>{
      const chosen=await dialog.showSaveDialog(owner,{title:"保存小组文件副本（不覆盖）",defaultPath:name,
        filters:[{name:"原始文件格式",extensions:[taskAttachmentExtension(name)]}]});
      check();
      if(chosen.canceled||!chosen.filePath||owner.isDestroyed())return false;
      // Always reauthorize the download after the user chooses the local destination.
      const bytes=await sharedCloud.downloadTeamFile(workspace,id,name,digest);
      check();
      if(owner.isDestroyed())return false;
      await saveTaskAttachmentCopy(chosen.filePath,name,bytes);
      return true;
    });
  });
  handle(IPC_CHANNELS.cloudTeamFileWithdraw,(event,workspace:unknown,id:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.teamFiles(workspace,"withdraw",id);
  });
  const previewWorkspaceKnowledge=(workspaceId:unknown,input:unknown)=>
    prepareTeamKnowledgePreview(input,workspaceId,sharedCloud.currentUserId(),{
      document:id=>knowledge().documentShareText(id),node:id=>knowledge().graphNodeShareText(id),
    });
  handle(IPC_CHANNELS.cloudKnowledgePreview,(event,workspaceId:unknown,input:unknown)=>{
    requireTrustedSender(event);
    return previewWorkspaceKnowledge(workspaceId,input);
  });
  const collectionPreview=(workspace:unknown,input:unknown)=>prepareCollection(input,workspace,
    sharedCloud.currentUserId(),{document:id=>knowledge().documentShareText(id),node:id=>knowledge().graphNodeShareText(id)});
  handle(IPC_CHANNELS.cloudCollectionPreview,(event,workspace:unknown,input:unknown)=>{
    requireTrustedSender(event);
    return collectionPreview(workspace,input);
  });
  handle(IPC_CHANNELS.cloudKnowledgeCollections,(event,workspace:unknown,input:unknown)=>{
    requireTrustedSender(event);
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid knowledge collection request");
    const x=input as Record<string,unknown>,keys=Object.keys(x).sort().join(",");
    if(x.kind==="list"&&keys==="kind")return sharedCloud.knowledgeCollections(workspace,"list");
    if(x.kind==="withdraw"&&keys==="id,kind")return sharedCloud.knowledgeCollections(workspace,"withdraw",x.id);
    if(x.kind!=="share"||keys!=="digest,id,kind,selection")throw Error("Invalid knowledge collection action");
    const id=requireKnowledgeId(x.id),{title,audience,entries,digest}=collectionPreview(workspace,x.selection);
    if(x.digest!==digest)throw Error("集合内容或分享范围已改变，请重新预览。");
    return sharedCloud.knowledgeCollections(workspace,"share",id,{title,audience,entries});
  });
  handle(IPC_CHANNELS.cloudTeamKnowledgeEdit,(event,workspace:unknown,input:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.teamKnowledgeEdit(workspace,input);
  });
  handle(IPC_CHANNELS.cloudTeamKnowledge,(event,workspaceId:unknown,input:unknown)=>{
    requireTrustedSender(event);
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid knowledge share request");
    const x=input as Record<string,unknown>;
    if(x.kind==="list"&&Object.keys(x).length===1)
      return sharedCloud.teamKnowledge(workspaceId,"list");
    if(x.kind==="withdraw"&&Object.keys(x).length===2)
      return sharedCloud.teamKnowledge(workspaceId,"withdraw",requireKnowledgeId(x.id));
    if(x.kind!=="share"||Object.keys(x).length!==6)throw Error("Invalid knowledge share action");
    const id=requireKnowledgeId(x.id);
    const {digest,title,excerpt,sourceKind,audience}=previewWorkspaceKnowledge(workspaceId,{
      sourceKind:x.sourceKind,sourceId:x.sourceId,audience:x.audience,
    });
    if(x.digest!==digest)throw Error("资料或共享范围已改变。请重新预览后再共享。");
    return sharedCloud.teamKnowledge(workspaceId,"share",id,{title,excerpt,sourceKind,audience});
  });
  handle(IPC_CHANNELS.cloudTeamAvailability,(event,workspaceId:unknown,from:unknown,until:unknown,request:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.teamAvailability(workspaceId,from,until,request);
  });
  handle(IPC_CHANNELS.cloudMilestoneWeek,(event,workspaceId:unknown,week:unknown,request:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.milestoneWeek(workspaceId,week,request);
  });
  handle(IPC_CHANNELS.cloudTaskParticipants,(event,workspaceId:unknown,taskId:unknown,expected:unknown,participants:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.replaceTaskParticipants(workspaceId,taskId,expected,participants);
  });
  handle(IPC_CHANNELS.cloudTaskChecklist,(event,workspaceId:unknown,taskId:unknown,request:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.taskChecklist(workspaceId,taskId,request);
  });
  handle(IPC_CHANNELS.cloudTaskComments,(event,workspaceId:unknown,taskId:unknown,request:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.taskComments(workspaceId,taskId,request);
  });
  handle(IPC_CHANNELS.cloudTaskReview,(event,workspaceId:unknown,taskId:unknown,request:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.taskReview(workspaceId,taskId,request);
  });
  handle(IPC_CHANNELS.cloudCreateTask, (event, workspaceId: unknown, input: unknown) => {
    requireTrustedSender(event);
    return sharedCloud.createTask(workspaceId, input);
  });
  handle(IPC_CHANNELS.cloudReassignTaskLead,(event,workspace:unknown,input:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.reassignTaskLead(workspace,input);
  });
  handle(IPC_CHANNELS.cloudClaimTask,(event,workspaceId:unknown,taskId:unknown)=>{
    requireTrustedSender(event);
    return sharedCloud.claimTask(workspaceId,taskId);
  });
  handle(IPC_CHANNELS.cloudMarkTask, (
    event, workspaceId: unknown, taskId: unknown, completed: unknown,
  ) => {
    requireTrustedSender(event);
    return sharedCloud.markTask(workspaceId, taskId, completed);
  });
  // File staging is native-picker-only: IPC NEVER accepts a filesystem path.
  handle(IPC_CHANNELS.cloudFileOverview, (event) => {
    requireTrustedSender(event);
    return personalFileService().overview();
  });
  handle(IPC_CHANNELS.cloudFileStage, async(event,replaceInput:unknown)=>{
    const {owner,isCurrent}=personalFileWindow(event);
    let replacement:{fileId:string;version:number}|undefined;
    if(replaceInput!==null){
      if(!replaceInput||typeof replaceInput!=="object"||Array.isArray(replaceInput))
        throw Error("Invalid file replacement request");
      const input=replaceInput as Record<string,unknown>;
      if(Object.keys(input).sort().join(",")!=="fileId,version")
        throw Error("Invalid file replacement request");
      replacement={fileId:String(input.fileId),version:Number(input.version)};
    }
    // The renderer cannot send file paths. New selections may contain several
    // files; replacing one cloud version still accepts exactly one local file.
    const result=await dialog.showOpenDialog(owner,{
      title:replacement?"选择一个本机替换文件（最大 1 MiB）":
        "选择 1–"+MAX_SYNC_FILE_PICK+" 个本机文件（仅暂存，每份最大 1 MiB）",
      properties:replacement?["openFile"]:["openFile","multiSelections"],
      filters:[{name:"个人学习文件",extensions:[
        "md","txt","pdf","html","htm","tex","latex","csv","json","ics",
      ]}],
    });
    if(result.canceled||!result.filePaths.length)return null;
    if(!isCurrent())throw Error("Cloud account, project or window changed; choose the files again");
    if(replacement){
      if(result.filePaths.length!==1)throw Error("Select one file to replace a cloud version");
      return personalFileService().stagePickedFile(result.filePaths[0],replacement,isCurrent);
    }
    if(result.filePaths.length>MAX_SYNC_FILE_PICK)
      throw Error("一次最多暂存 "+MAX_SYNC_FILE_PICK+" 个文件；本次未暂存任何文件。");
    return personalFileService().stagePickedFiles(result.filePaths,isCurrent);
  });
  handle(IPC_CHANNELS.cloudFileRecoverLocal,(event,id:unknown,mode:unknown,reviewedVersion:unknown)=>{
    requireTrustedSender(event);
    return personalFileService().recoverLocal(id,mode,reviewedVersion);
  });
  handle(IPC_CHANNELS.cloudFileUpload,async(event,id:unknown)=>{
    requireTrustedSender(event);
    const fileId=typeof id==="string"?id:"";
    const ownerId=sharedCloud.currentUserId(),projectUrl=sharedCloud.currentProjectUrl();
    const item=personalFileService().pending().find(row=>row.fileId===fileId);
    if(!item)throw Error("No staged personal file for the current account");
    // A forged Renderer IPC cannot bypass this native OS confirmation.
    const answer=await dialog.showMessageBox({
      type:"warning",buttons:["同意上传到当前测试云项目","取消，不上传"],
      defaultId:1,cancelId:1,noLink:true,
      title:"确认上传个人文件",
      message:"是否上传「"+item.filename+"」？",
      detail:"文件大小："+item.byteLength+" 字节。"+
        (item.baseVersion ? "将尝试替换云端 v"+item.baseVersion+"。" : "将作为新的个人云端文件上传。")+
        "将发送完整原文到当前 Supabase 项目。"+
        "此 Beta 不提供端到端加密，项目管理员可能访问内容。"+
        "只有明确确认才会进行网络写入。",
    });
    if(answer.response!==0)return {status:"cancelled" as const,version:null};
    if(sharedCloud.currentUserId()!==ownerId||sharedCloud.currentProjectUrl()!==projectUrl)
      throw Error("Cloud account or project changed; review the upload again");
    const current=personalFileService().pending().find(row=>row.fileId===fileId);
    if(!current||current.baseVersion!==item.baseVersion||current.sha256!==item.sha256||
      current.filename!==item.filename||current.byteLength!==item.byteLength)
      throw Error("Staged file changed; review the upload again");
    return personalFileService().upload(fileId);
  });
  handle(IPC_CHANNELS.cloudFileStopLocal,(event,id:unknown)=>{
    requireTrustedSender(event);
    return personalFileService().stopLocal(id);
  });
  handle(IPC_CHANNELS.cloudFileDownload,(event,id:unknown,version:unknown)=>{
    requireTrustedSender(event);
    return personalFileService().download(id,version);
  });
  handle(IPC_CHANNELS.cloudFileLinkLocal,async(event,idRaw:unknown,versionRaw:unknown)=>{
    const {owner,isCurrent}=personalFileWindow(event);
    const id=requireUuid(idRaw),version=requireFileVersion(versionRaw);
    const selected=await dialog.showOpenDialog(owner,{
      title:"选择与云端此版本相同的本机文件（仅核验，不上传）",
      properties:["openFile"],
      filters:[{name:"个人学习文件",extensions:["md","txt","pdf","html","htm","tex","latex","csv","json","ics"]}],
    });
    if(selected.canceled||selected.filePaths.length!==1)return null;
    if(!isCurrent())throw Error("Cloud account, project or window changed");
    return personalFileService().linkPickedCopy(id,version,selected.filePaths[0],isCurrent);
  });
  handle(IPC_CHANNELS.cloudFileRevealLocal,(event,id:unknown,version:unknown)=>{
    const {isCurrent}=personalFileWindow(event);
    return personalFileService().revealLinkedCopy(id,version,path=>shell.showItemInFolder(path),isCurrent);
  });
  handle(IPC_CHANNELS.cloudFileUnlinkLocal,(event,id:unknown)=>{
    personalFileWindow(event);
    return personalFileService().unlinkLocalCopy(id);
  });
  handle(IPC_CHANNELS.cloudFileDelete,async(event,id:unknown,version:unknown)=>{
    requireTrustedSender(event);
    const ownerId=sharedCloud.currentUserId(),projectUrl=sharedCloud.currentProjectUrl();
    const fileId=typeof id==="string"?id:"";
    const item=(await personalFileService().overview()).remote
      .find(row=>row.fileId===fileId&&row.version===version);
    if(!item)throw Error("Remote file version changed; refresh before deleting");
    const answer=await dialog.showMessageBox({
      type:"warning",buttons:["确认删除该云端文件内容","取消，保留文件"],
      defaultId:1,cancelId:1,noLink:true,
      title:"确认删除当前云端文件内容",
      message:"从 Supabase 删除「"+item.filename+"」v"+item.version+" 的原文？",
      detail:"这会按版本核对并清空当前云端记录的文件内容。"+
        "本机暂存、其他电脑已下载的副本和云服务历史备份不会自动清除。",
    });
    if(answer.response!==0)return {status:"cancelled" as const,version:null};
    if(sharedCloud.currentUserId()!==ownerId||sharedCloud.currentProjectUrl()!==projectUrl)
      throw Error("Cloud account or project changed; review the deletion again");
    return personalFileService().deleteRemote(fileId,version);
  });
  handle(IPC_CHANNELS.cloudPersonalSyncNow, async (event) => {
    requireTrustedSender(event);
    const scope=cloudNoticeScope();
    try{
      const result=await personalSyncService().syncNow();
      if(scope&&cloudNoticeScope()===scope)notificationCenter.syncResult(scope,
        Boolean(result.conflicts||result.pushConflicts||result.rejected||result.retryableFailures));
      return result;
    }catch(error){
      if(scope&&cloudNoticeScope()===scope)notificationCenter.syncResult(scope,true);
      throw error;
    }
  });
  handle(IPC_CHANNELS.cloudReviewPersonalSyncDeviceReplacement, (event) => {
    requireTrustedSender(event);
    return personalSyncService().reviewDeviceReplacement();
  });
  handle(IPC_CHANNELS.cloudConfirmPersonalSyncDeviceReplacement, async (event,input:unknown) => {
    requireTrustedSender(event);
    return personalSyncService().replaceDevice(input);
  });
  handle(IPC_CHANNELS.cloudInspectPersonalSyncRecovery, async (event) => {
    requireTrustedSender(event);
    return personalSyncService().inspectRecovery();
  });
  handle(IPC_CHANNELS.cloudReviewPersonalSyncReceipts, async (event) => {
    requireTrustedSender(event);
    return personalSyncService().reviewReceipts();
  });
  handle(IPC_CHANNELS.cloudDiscardPersonalSyncReceiptReview, (event) => {
    requireTrustedSender(event);
    return personalSyncService().discardReceiptReview();
  });
  handle(IPC_CHANNELS.cloudReconcilePersonalSyncReceipts, async (event,input:unknown) => {
    requireTrustedSender(event);
    return personalSyncService().reconcileReceipts(input);
  });
  handle(IPC_CHANNELS.cloudPersonalSyncCandidates, (event) => {
    requireTrustedSender(event);
    const ownerId=sharedCloud.currentUserId();
    return [
      ...localStore().listPersonalSyncCandidates(ownerId),
      ...fixedCalendar().listManualCalendarSyncCandidates(ownerId),
    ];
  });
  handle(IPC_CHANNELS.cloudSetPersonalTaskSync, (event,input:unknown) => {
    requireTrustedSender(event);
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid task sync preference");
    const row=input as Record<string,unknown>;
    if(Object.keys(row).sort().join(",")!=="enabled,id"||typeof row.enabled!=="boolean")
      throw Error("Invalid task sync preference");
    localStore().setTaskSyncEnabled(row.id,row.enabled,sharedCloud.currentUserId());
    return {saved:true as const};
  });
  handle(IPC_CHANNELS.cloudSetManualEventSync, (event,input:unknown) => {
    requireTrustedSender(event);
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid calendar sync preference");
    const row=input as Record<string,unknown>;
    if(Object.keys(row).sort().join(",")!=="enabled,id"||typeof row.enabled!=="boolean"||
      typeof row.id!=="string")throw Error("Invalid calendar sync preference");
    fixedCalendar().setManualEventSyncEnabled(row.id,row.enabled,sharedCloud.currentUserId());
    return {saved:true as const};
  });
  handle(IPC_CHANNELS.cloudPersonalSyncConflicts, (event) => {
    requireTrustedSender(event);
    return personalSyncService().listConflicts();
  });
  handle(IPC_CHANNELS.cloudPersonalSyncLegacyReview, (event) => {
    requireTrustedSender(event);
    // Listing is local-only; require a signed-in owner so the UI never
    // presents ownerless rows as already belonging to a selected account.
    sharedCloud.currentUserId();
    return listLegacySyncReview(localStore(),fixedCalendar());
  });
  handle(IPC_CHANNELS.cloudAdoptPersonalSyncLegacy, (event,input:unknown) => {
    requireTrustedSender(event);
    const ownerId=sharedCloud.currentUserId();
    const request=parsePersonalSyncLegacyAdoptionRequest(input);
    if(personalSyncService().hasInFlightRun())
      throw Error("Wait for personal sync to finish before re-authorizing old data");
    adoptReviewedLegacySync(localStore(),fixedCalendar(),ownerId,request);
    // Adoption creates an owner-scoped *local pending operation* only.
    // There is no network request until the user separately clicks sync.
    return {saved:true as const};
  });
  handle(IPC_CHANNELS.cloudResolvePersonalSyncConflict, async (event,input:unknown) => {
    requireTrustedSender(event);
    const choice=parsePersonalSyncResolutionRequest(input);
    const ownerId=sharedCloud.currentUserId();
    const service=personalSyncService();
    if(service.hasInFlightRun())throw Error("Personal sync is in progress; retry when idle");
    // Destructive local adoption requires an up-to-date, fully drained remote
    // pull. Keep-local is also refreshed to avoid rebase on a stale version.
    const state=await service.syncNow();
    if(state.hasMore)throw Error("More remote changes remain; sync again before resolving");
    if(sharedCloud.currentUserId()!==ownerId)
      throw Error("Cloud account changed during conflict review");
    return service.resolveConflict(choice);
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: "#f4f6fa",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });

  const focusWindow=mainWindow;
  const releaseOwnedFocus=()=>{if(mainWindow===focusWindow)releaseFocus("window");};
  focusWindow.on("unresponsive",releaseOwnedFocus);
  const clearFolderSession=()=>{mailService?.clearFolderSnapshot();mailFolderAIService?.cancel();};
  const windowOwner=focusWindow.webContents.id;
  focusWindow.webContents.on("render-process-gone",()=>{icsImportReview.clear(windowOwner);taskCSVReview.clear();releaseOwnedFocus();clearFolderSession();projectCalendarBlocks.clear();projectTeamTasks.clear();cancelProjectPermissionRequests();});
  focusWindow.webContents.on("did-start-navigation",details=>{
    if(details.isMainFrame&&!details.isSameDocument){icsImportReview.clear(windowOwner);taskCSVReview.clear();}
    if(details.isMainFrame&&!details.isSameDocument){
      releaseOwnedFocus();clearFolderSession();projectCalendarBlocks.clear();projectTeamTasks.clear();cancelProjectPermissionRequests();mailReplyService?.cancel(focusWindow.webContents.id);mailEditService?.cancel(focusWindow.webContents.id);jAccountTimetable.cancel();
    }
  });
  mainWindow.webContents.once("destroyed",()=>{
    icsImportReview.clear(windowOwner);
    releaseOwnedFocus();
    clearFolderSession();
    projectCalendarBlocks.clear();
    projectTeamTasks.clear();
    cancelProjectPermissionRequests();
    aiProjectFolders.clearOwner(windowOwner);aiFolderQuestion?.cancel(windowOwner);
    mailService?.cancelCompose(windowOwner);
    mailReplyService?.cancel(windowOwner);mailEditService?.cancel(windowOwner);jAccountTimetable.cancel();
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isTrustedSender(targetUrl)) event.preventDefault();
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
  mainWindow.on("closed", () => { taskCSVReview.clear(); releaseOwnedFocus(); if(mainWindow===focusWindow)mainWindow = null; });
}

app.whenReady().then(async () => {
  if (userDataOverrideFailure) {
    dialog.showErrorBox(
      "无法打开自定义数据目录",
      "STUDY_ANCHOR_USER_DATA_DIR（兼容旧 ATE_USER_DATA_DIR）目录无效或两项设置冲突。程序不会自动切换到其他数据目录，请核对环境变量及目录权限。",
    );
    app.quit();
    return;
  }
  // Strictly BEFORE any store, diagnostic writer, vault or background sync.
  // If migration is ambiguous, stop rather than opening a new empty profile.
  try{
    await migrateStudyAnchorProfile({
      appData:app.getPath("appData"),
      destination:app.getPath("userData"),
      inPlace:customUserData,
    });
  }catch{
    dialog.showErrorBox("Study Anchor 数据迁移已暂停",
      "检测到无法安全迁移的旧数据或目标目录冲突。旧数据未被自动删除；请关闭旧版程序、备份用户数据目录，并按仓库迁移指南检查后重试。程序不会打开空白数据库覆盖现有资料。");
    app.quit();
    return;
  }
  diagnostics=new DiagnosticLogger(app.getPath("userData"));
  report("APP_START","app");
  if(sandboxDisabled)report("SANDBOX_DISABLED","app");
  try {
    // Back up older local schemas BEFORE the constructor runs migrations.
    await backupBeforeMigration(app.getPath("userData"),"study-anchor-tasks.sqlite",LOCAL_DB_SCHEMA_VERSION);
    await backupBeforeMigration(app.getPath("userData"),"study-anchor-knowledge.sqlite",KNOWLEDGE_DB_SCHEMA_VERSION);
    await backupBeforeMigration(app.getPath("userData"),"study-anchor-calendar.sqlite",CALENDAR_DB_SCHEMA_VERSION);
    await backupBeforeMigration(app.getPath("userData"),"study-anchor-planning.sqlite",2);
    await backupBeforeMigration(app.getPath("userData"),"study-anchor-ai-projects.sqlite",AI_PROJECT_DB_SCHEMA_VERSION);
    store = new LocalStore(join(app.getPath("userData"), "study-anchor-tasks.sqlite"));
    knowledgeStore = new KnowledgeStore(join(app.getPath("userData"), "study-anchor-knowledge.sqlite"));
    // No downloads or cloud lookups. Optional models are restored only from
    // already verified assets in this application's private userData folder.
    offlineModels=new KnowledgeOfflineModels(app.getPath("userData"),knowledgeStore);
    await offlineModels.restore();
    fixedCalendarStore = new FixedCalendarStore(
      join(app.getPath("userData"),"study-anchor-calendar.sqlite"),
      ()=>planningStore?.listCommitted()??[],
      ()=>canvasSync?.scope()??null,
    );
    personalSync = new PersonalSyncService(sharedCloud,localStore(),fixedCalendar());
    // Optional file staging is independent of the five core SQLite stores.
    // No staged content is uploaded or read at application launch.
    try{
      personalFiles=new PersonalFileSyncService(sharedCloud,app.getPath("userData"));
    }catch{
      personalFiles=null;
      report("STORAGE_OPEN_FAILED","storage");
    }
    // The optional cloud history cache must never make offline tasks,
    // calendar, mail or knowledge unavailable if its file is damaged.
    try{
      // OS-backed encryption MUST exist before touching the optional cache.
      // v1/v2 plaintext records and in-progress snapshots are converted to
      // encrypted v3 in a single transaction. Prior backup copies can still
      // contain legacy plaintext and require separately reviewed disposal.
      const historyCipher=createTeamHistoryCipher(safeStorage);
      await backupBeforeMigration(app.getPath("userData"),
        "study-anchor-team-history.sqlite",3);
      workspaceHistoryStore=new WorkspaceHistoryStore(
        join(app.getPath("userData"),"study-anchor-team-history.sqlite"),historyCipher);
      workspaceHistoryService=new WorkspaceHistoryService(sharedCloud,workspaceHistoryStore);
    }catch{
      workspaceHistoryStore=null;workspaceHistoryService=null;
      report("STORAGE_OPEN_FAILED","storage");
      // Keep the file untouched. Cloud UI continues with RLS-backed 003A
      // latest-window refresh; old history pages remain disabled.
    }
    planningStore = new PlanningStore(join(app.getPath("userData"), "study-anchor-planning.sqlite"),
      ()=>fixedCalendar().busySlots(),id=>localStore().readTaskEstimate(id));
    aiLedger = new AIUsageLedger(join(app.getPath("userData"), "study-anchor-ai-usage.sqlite"));
    aiService = new AIService(
      new AIKeyVault(join(app.getPath("userData"), "study-anchor-ai.enc"), safeStorage),
      aiLedger,
    );
    // An inaccessible old key does not block offline tasks or knowledge.
    await aiService.initialize().catch(()=>report("AI_INIT_DEGRADED","ai"));
    aiReviewCards=new AIReviewCards(aiService,knowledge());
    aiGraphDrafts=new AIGraphDrafts(aiService,knowledge());
    aiGraphEdges=new AIGraphEdges(aiService,knowledge());
    try{
      aiProjectStore=new AIProjectStore(join(app.getPath("userData"),"study-anchor-ai-projects.sqlite"));
      aiPlanning = new AIPlanningCoordinator(
        aiService,planningStore,()=>localStore().listTasks(),aiProjectStore,
      );
      aiGoals=new AIGoalPlanner(aiService,aiProjectStore,localStore());
      aiContext=new AIProjectContextCoordinator(aiService,aiProjectStore,contextSources,()=>new Date(),{
        externalBlocks:()=>projectCalendarBlocks.list(),
        teamTasks:()=>projectTeamTasks.list(),
        verifyTeamTasks:ids=>projectTeamTasks.verify(ids),
        readMailBody:record=>mailAIInbox().readAIInboxBody(record),
        createLocalTask:draft=>localStore().createTask(draft),
        knowledge:knowledge(),
        search:(query,documentIds)=>localModels().search(query,documentIds),
      });
      aiProjectKnowledge = new AIProjectKnowledgeCoordinator(
        aiService,aiProjectStore,knowledge(),
        (query,documentIds)=>localModels().search(query,documentIds),
      );
    }catch{
      aiProjectStore=null;aiPlanning=null;aiProjectKnowledge=null;aiContext=null;aiGoals=null;
      // A broken optional project registry must not block offline modules.
      report("STORAGE_OPEN_FAILED","storage");
    }
    notionImportService=new NotionImportService(new NotionVault(
      join(app.getPath("userData"),"study-anchor-notion-import.enc"),safeStorage,
      ()=>process.platform!=="linux"||safeStorage.getSelectedStorageBackend()!=="basic_text"));
    googleCalendarService=new GoogleCalendarService(googleDesktopClient(process.env),
      new GoogleCalendarVault(join(app.getPath("userData"),"study-anchor-google-calendar.enc"),
        safeStorage,()=>process.platform!=="linux"||safeStorage.getSelectedStorageBackend()!=="basic_text"),
      url=>shell.openExternal(url));
    outlookService=outlookCalendarService(outlookDesktopClient(process.env),
      new GoogleCalendarVault(join(app.getPath("userData"),"study-anchor-outlook-calendar.enc"),safeStorage,
        ()=>process.platform!=="linux"||safeStorage.getSelectedStorageBackend()!=="basic_text","Outlook"),
      url=>shell.openExternal(url));
    canvasVault = new CanvasCredentialVault(join(app.getPath("userData"), "study-anchor-canvas.enc"), safeStorage);
    mailStore = new CampusMailStore(join(app.getPath("userData"), "study-anchor-mail.sqlite"));
    const mailVault = new CampusMailVault(join(app.getPath("userData"), "study-anchor-campus-mail.enc"), safeStorage);
    const mailDraftVault = new CampusMailDraftVault(join(app.getPath("userData"), "study-anchor-mail-drafts.enc"), safeStorage);
    try{
      mailSubmissions=new MailSubmissionLedger(join(app.getPath("userData"),"study-anchor-mail-submissions.sqlite"),{
        isAsyncEncryptionAvailable:async()=>await safeStorage.isAsyncEncryptionAvailable()&&
          (process.platform!=="linux"||safeStorage.getSelectedStorageBackend()!=="basic_text"),
        encryptStringAsync:value=>safeStorage.encryptStringAsync(value),
        decryptStringAsync:value=>safeStorage.decryptStringAsync(value),
      });
    }catch{report("STORAGE_OPEN_FAILED","storage");}
    mailService = new CampusMailService(mailVault, mailStore, undefined, undefined, () => {
      if(mailService?.snapshot().lastError)report("MAIL_SYNC_FAILED","mail");
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(MAIL_SYNC_UPDATED);
      }
    }, mailDraftVault, mailSubmissions,{
      isAsyncEncryptionAvailable:async()=>await safeStorage.isAsyncEncryptionAvailable()&&
        (process.platform!=="linux"||safeStorage.getSelectedStorageBackend()!=="basic_text"),
      encryptStringAsync:value=>safeStorage.encryptStringAsync(value),
      decryptStringAsync:value=>safeStorage.decryptStringAsync(value),
    });
    store.purgeExpiredHiddenCanvasTasks();
    canvasSync = new CanvasSyncService(store, selectedCanvasApi, () => {
      const state=canvasSync?.snapshot();
      if(state?.lastError)report("CANVAS_SYNC_FAILED","canvas");
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(CANVAS_SYNC_UPDATED);
      }
    },fixedCalendar());
  } catch (error) {
    // Never serialize raw SQLite errors, local paths, stacks, or input values.
    report("STORAGE_OPEN_FAILED","storage");
    await diagnostics?.flush();
    dialog.showErrorBox(
      "本地数据无法打开",
      "应用无法安全打开本地数据库。请备份用户数据目录后检查磁盘权限或数据库版本；应用不会自动覆盖已有数据。",
    );
    app.quit();
    return;
  }
  if(process.platform==="win32"&&app.isPackaged)app.setAppUserModelId("org.studyanchor.desktop");
  registerIpcHandlers();
  powerMonitor.on("suspend",()=>releaseFocus("system"));
  powerMonitor.on("lock-screen",()=>releaseFocus("system"));
  createWindow();
  desktopReminderTimer=setInterval(()=>{desktopReminder.tick();personalDesktopReminder.tick();},DESKTOP_REMINDER_POLL_MS);
  desktopReminderTimer.unref();
  report("APP_READY","app");
  coordinator().start(() => BrowserWindow.getAllWindows().length > 0);
  void coordinator().sync();
  campusMail().start(() => BrowserWindow.getAllWindows().length > 0);
  void campusMail().initialize().then(() => {
    if (mailService) void campusMail().sync().catch(()=>report("MAIL_SYNC_FAILED","mail"));
  }).catch(() => {
    // No credentials or OS encryption support: mail remains disconnected.
    report("MAIL_INIT_DEGRADED","mail");
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let waitingForPersonalSyncShutdown=false;
app.on("before-quit", (event) => {
  jAccountTimetable.cancel();
  googleCalendarService?.cancel();
  outlookService?.cancel();
  void notionImportService?.cancel();
  quitting=true;
  if(desktopReminderTimer){clearInterval(desktopReminderTimer);desktopReminderTimer=null;}
  desktopReminder.close();
  personalDesktopReminder.close();
  desktopTray.close();
  // Always relinquish focus-window elevation even if sync shutdown waits.
  releaseFocus("window");
  const activePersonalSync=personalSync;
  if(activePersonalSync?.hasInFlightRun()){
    event.preventDefault();
    if(!waitingForPersonalSyncShutdown){
      waitingForPersonalSyncShutdown=true;
      activePersonalSync.cancel();
      void activePersonalSync.waitForIdle().finally(()=>{
        waitingForPersonalSyncShutdown=false;
        app.quit();
      });
    }
    return;
  }
  workspaceRealtime.stop();
  workspaceHistoryService?.cancel();
  workspaceHistoryService=null;
  workspaceHistoryStore?.close();workspaceHistoryStore=null;
  mailAIService?.cancel();
  mailAIService=null;
  mailReplyService?.cancel();mailEditService?.cancel();mailReplyService=null;mailEditService=null;
  mailService?.cancel();
  mailService?.stop();
  mailService = null;
  mailSubmissions?.close();mailSubmissions=null;
  mailStore?.close();
  mailStore = null;
  canvasSync?.cancel();
  canvasSync?.stop();
  canvasSync = null;
  // Sync promises may be finishing; the coordinator aborts before further writes.
  aiPlanning?.cancel();
  aiGoals?.cancel();aiGoals=null;
  aiReviewCards?.cancel();aiReviewCards=null;
  aiGraphDrafts?.cancel();aiGraphDrafts=null;
  aiGraphEdges?.cancel();aiGraphEdges=null;
  aiService?.cancel();
  aiPlanning = null;
  aiContext?.cancel();aiContext=null;
  aiProjectStore?.close();aiProjectStore=null;
  aiService = null;
  aiLedger?.close();
  aiLedger = null;
  icsImportReview.clear();
  personalSync=null;
  personalFiles?.close();personalFiles=null;
  planningStore?.close();
  planningStore = null;
  fixedCalendarStore?.close();
  fixedCalendarStore=null;
  offlineModels?.close();
  offlineModels=null;
  knowledgeStore?.close();
  knowledgeStore = null;
  store?.close();
  store = null;
});

app.on("window-all-closed", () => {
  // The opt-in tray does not change the operating system’s normal close behavior.
  if (process.platform !== "darwin") app.quit();
});
