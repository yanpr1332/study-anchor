import {parseTaskReminderMinutes} from "./task-reminder-model";

/**
 * Local-only DTOs and input validation shared between main, preload and renderer.
 * All write requests are validated again in the main process.
 */
export type TaskPriority = "low" | "normal" | "high";

export const TASK_STATUS_LABELS={
  todo:"待办",in_progress:"进行中",completed:"已完成",deferred:"延期",cancelled:"已取消",
} as const;
export type TaskStatus=keyof typeof TASK_STATUS_LABELS;
export type LocalTaskProgress=Exclude<TaskStatus,"todo"|"completed">;

export function taskStatus(task:Pick<LocalTask,"completed"|"localProgress">):TaskStatus{
  return task.completed?"completed":task.localProgress??"todo";
}

export function isActiveTask(task:Pick<LocalTask,"visible"|"completed"|"localProgress">):boolean{
  const status=taskStatus(task);
  return task.visible&&(status==="todo"||status==="in_progress");
}

export function isActionableTask(task:Pick<LocalTask,"visible"|"completed"|"localProgress"|"hasUnmetDependencies">):boolean{
  return isActiveTask(task)&&!task.hasUnmetDependencies;
}

export interface TaskStatusUpdate {
  id:string;
  status:TaskStatus;
  expectedStatus:TaskStatus;
}

export const TASK_STATUS_CHANGED="任务状态已改变，请重新载入后再试。";

export interface CanvasTaskSource {
  provider: "canvas";
  instanceUrl: string;
  accountId: number;
  courseId: number;
  assignmentId: number;
  sourceUrl: string | null;
  lastSyncedAt: string;
  /** Last observed official instant. Independent of the personal due date. */
  officialDueAt?: string;
}

export interface LocalTask {
  id: string;
  title: string;
  description: string;
  dueDate: string | null;
  /** Optional personal local civil time, minutes after midnight. Not synced. */
  dueMinute?:number;
  /** Opt-in, device-local advance reminders for a timed personal task. */
  reminderMinutes?:number[];
  priority: TaskPriority;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
  source: CanvasTaskSource | null;
  /** Auxiliary planning status stays on this device; completion uses the existing boolean. */
  localProgress?:LocalTaskProgress;
  /** Local-only view flag; task details and sync payloads do not include edge IDs. */
  hasUnmetDependencies?:true;
  /** Hidden items remain in SQLite but are omitted from ordinary calendar/workbench views. */
  visible: boolean;
  hiddenAt: string | null;
  retentionExpiresAt: string | null;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  dueDate?: string | null;
  dueMinute?:number|null;
  reminderMinutes?:number[];
  priority?: TaskPriority;
}

export interface UpdateTaskInput {
  id: string;
  title?: string;
  description?: string;
  dueDate?: string | null;
  dueMinute?:number|null;
  reminderMinutes?:number[];
  priority?: TaskPriority;
  completed?: boolean;
}

export const LOCAL_DB_SCHEMA_VERSION=22;
export type FocusEarlyExit="manual"|"protection";
export type FocusOutcome="completed"|FocusEarlyExit|"unknown";
export interface FocusCompletionInput {
  sessionId: string;
  plannedMinutes: number;
  elapsedSeconds: number;
  taskId?:string;
  earlyExit?:FocusEarlyExit;
  /** Optional for compatibility with clients from before ALPHA-TIME-002. */
  title?: string;
  /** The actual wall-clock bounds, distinct from effective focus duration. */
  startedAt?: string;
  endedAt?: string;
}

export interface ParsedFocusCompletion {
  sessionId: string;
  plannedMinutes: number;
  elapsedSeconds: number;
  title: string;
  startedAt: string | null;
  endedAt: string | null;
  taskId:string|null;
  earlyExit:FocusEarlyExit|null;
}

export interface FocusTitleUpdate {
  id: string;
  title: string;
}

/** Short-lived, explicit focus guard. Never blocks OS recovery or kills apps.
 * "shield" only controls this application's full-screen window. */
export type FocusGuardMode="off"|"monitor"|"shield"|"native";
export type FocusGuardListMode="block"|"allow";
export interface FocusGuardStartInput {
  sessionId:string;
  durationSeconds:number;
  mode:FocusGuardMode;
  listMode:FocusGuardListMode;
  appNames:string[];
}
export type FocusGuardReleaseReason = "manual" | "emergency" | "expired" | "system" | "window" | "unavailable";
export interface FocusGuardRelease {
  sessionId: string;
  reason: FocusGuardReleaseReason;
  at: string;
}
export interface FocusGuardStatus {
  active:boolean;
  mode:FocusGuardMode;
  endsAt:string|null;
  monitor:"idle"|"checking"|"available"|"unavailable";
  distraction:boolean;
  foregroundApp:string|null;
  warning:string|null;
  safeExitShortcut:string;
  lastRelease: FocusGuardRelease | null;
  nativePreviewAvailable: boolean;
  nativeState: "idle"|"checking"|"watching"|"interrupted";
}
export interface FocusSession {
  id: string;
  title: string;
  plannedMinutes: number;
  elapsedSeconds: number;
  completed: boolean;
  points: number;
  startedAt: string;
  endedAt: string;
  /** Legacy sessions have a derived start time and are not actual calendar events. */
  timeSource: "recorded" | "estimated";
}

/** Virtual, user-defined rewards: never an actual purchase or entitlement. */
export interface FocusReward {
  id:string;
  title:string;
  description:string;
  cost:number;
  active:boolean;
  createdAt:string;
  updatedAt:string;
}
export interface FocusRewardCreateInput {
  title:string;description:string;cost:number;
}
export interface FocusRewardEditInput extends FocusRewardCreateInput {
  id:string;active:boolean;expectedUpdatedAt:string;
}
export interface FocusRewardRedeemInput {
  /** Unique client idempotency key, reused only for a retry of this reward. */
  redemptionId:string;rewardId:string;
}
export interface FocusRewardRedemption {
  id:string;rewardId:string;
  rewardTitle:string;cost:number;redeemedAt:string;
}
export interface FocusRewardOverview {
  earned:number;spent:number;available:number;
  level:number;badge:string;
  rewards:FocusReward[];
  recentRedemptions:FocusRewardRedemption[];
}

export interface FocusSummary {
  sessions: number;
  completedSessions: number;
  totalMinutes: number;
  points: number;
}

/** A local day is the date when the session ENDED in the selected timezone. */
export interface FocusInsightsTotals {
  sessions:number;
  completedSessions:number;
  minutes:number;
  points:number;
}
export interface FocusInsightsDay extends FocusInsightsTotals {
  day:string;recordedSessions:number;estimatedSessions:number;
}
export type FocusOutcomeCounts=Record<FocusOutcome,number>;
export interface FocusTaskBreakdown {
  taskId:string|null;
  taskTitle:string|null;
  minutes:number;
  outcomes:FocusOutcomeCounts;
}
export interface FocusPeriodBreakdown {
  outcomes:FocusOutcomeCounts;
  tasks:FocusTaskBreakdown[];
}
export interface FocusInsights {
  timeZone:string;
  asOf:string;
  days:FocusInsightsDay[];
  last7:FocusInsightsTotals;
  previous7:FocusInsightsTotals;
  last30:FocusInsightsTotals;
  breakdown7:FocusPeriodBreakdown;
  breakdown30:FocusPeriodBreakdown;
  currentStreakDays:number;
  bestStreakDays:number;
  estimatedSessions:number;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(input: unknown): UnknownRecord {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid payload");
  }
  return input as UnknownRecord;
}

function onlyKeys(record: UnknownRecord, allowed: readonly string[]): void {
  if (Object.keys(record).some((key) => !allowed.includes(key))) {
    throw new Error("Unexpected input field");
  }
}

function parseTitle(value: unknown): string {
  if (typeof value !== "string") throw new Error("Task title must be text");
  const title = value.trim();
  if (title.length === 0 || title.length > 120) {
    throw new Error("Task title must contain 1–120 characters");
  }
  return title;
}

function parseDescription(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) {
    throw new Error("Task description must contain at most 2000 characters");
  }
  return value.trim();
}

function parsePriority(value: unknown): TaskPriority {
  if (value !== "low" && value !== "normal" && value !== "high") {
    throw new Error("Invalid task priority");
  }
  return value;
}

function parseDueDate(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Invalid due date");
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error("Invalid due date");
  }
  return value;
}

export function parseTaskId(input: unknown): string {
  if (typeof input !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input)) {
    throw new Error("Invalid task id");
  }
  return input;
}

export function parseTaskStatusUpdate(input:unknown):TaskStatusUpdate{
  const raw=asRecord(input);
  onlyKeys(raw,["id","expectedStatus","status"]);
  function status(value:unknown):TaskStatus{
    if(typeof value!=="string"||!Object.hasOwn(TASK_STATUS_LABELS,value))
      throw Error("Invalid task status");
    return value as TaskStatus;
  }
  return {id:parseTaskId(raw.id),status:status(raw.status),expectedStatus:status(raw.expectedStatus)};
}

function parseTaskDueMinute(value:unknown):number|null{
  if(value===null)return null;
  if(typeof value!=="number"||!Number.isSafeInteger(value)||value<0||value>=1440)
    throw Error("截止时刻必须是当天有效的分钟数。");
  return value;
}

export function parseCreateTask(input: unknown): Required<Omit<CreateTaskInput,"dueMinute"|"reminderMinutes">>&Pick<CreateTaskInput,"dueMinute"|"reminderMinutes"> {
  const record = asRecord(input);
  onlyKeys(record, ["title", "description", "dueDate", "dueMinute", "reminderMinutes", "priority"]);
  const dueDate=record.dueDate===undefined?null:parseDueDate(record.dueDate);
  const dueMinute=Object.hasOwn(record,"dueMinute")?parseTaskDueMinute(record.dueMinute):null;
  if(dueMinute!==null&&!dueDate)throw Error("请先为具体截止时刻选择日期。");
  const reminderMinutes=Object.hasOwn(record,"reminderMinutes")?parseTaskReminderMinutes(record.reminderMinutes):[];
  if(reminderMinutes.length&&dueMinute===null)throw Error("提前提醒需要具体截止时刻。");
  return {
    title: parseTitle(record.title),
    description: record.description === undefined ? "" : parseDescription(record.description),
    dueDate,...(dueMinute!==null?{dueMinute}:{}),...(reminderMinutes.length?{reminderMinutes}:{}),
    priority: record.priority === undefined ? "normal" : parsePriority(record.priority),
  };
}

export function parseUpdateTask(input: unknown): UpdateTaskInput {
  const record = asRecord(input);
  onlyKeys(record, ["id", "title", "description", "dueDate", "dueMinute", "reminderMinutes", "priority", "completed"]);
  const id = parseTaskId(record.id);
  const patch: UpdateTaskInput = { id };
  if (Object.hasOwn(record, "title")) patch.title = parseTitle(record.title);
  if (Object.hasOwn(record, "description")) patch.description = parseDescription(record.description);
  if (Object.hasOwn(record, "dueDate")) patch.dueDate = parseDueDate(record.dueDate);
  if (Object.hasOwn(record,"dueMinute")) patch.dueMinute=parseTaskDueMinute(record.dueMinute);
  if(Object.hasOwn(record,"reminderMinutes"))patch.reminderMinutes=parseTaskReminderMinutes(record.reminderMinutes);
  if(patch.dueDate===null&&patch.dueMinute!=null)throw Error("请先为具体截止时刻选择日期。");
  if (Object.hasOwn(record, "priority")) patch.priority = parsePriority(record.priority);
  if (Object.hasOwn(record, "completed")) {
    if (typeof record.completed !== "boolean") throw new Error("Invalid task completion flag");
    patch.completed = record.completed;
  }
  if (Object.keys(patch).length === 1) throw new Error("Empty task update");
  return patch;
}

/** User-controlled titles never become HTML or executable source. */
export function parseFocusTitle(input: unknown): string {
  if (typeof input !== "string") throw new Error("Invalid focus title");
  const title = input.trim();
  if (title.length < 1 || title.length > 120) throw new Error("Focus title must contain 1–120 characters");
  return title;
}

function parseFocusInstant(input: unknown): string {
  if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input))
    throw new Error("Invalid focus timestamp");
  const date = new Date(input);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== input) throw new Error("Invalid focus timestamp");
  return input;
}

export function parseFocusTitleUpdate(input: unknown): FocusTitleUpdate {
  const record = asRecord(input);
  onlyKeys(record, ["id", "title"]);
  return { id: parseTaskId(record.id), title: parseFocusTitle(record.title) };
}

export function parseFocusCompletion(input: unknown): ParsedFocusCompletion {
  const record = asRecord(input);
  onlyKeys(record, ["sessionId", "plannedMinutes", "elapsedSeconds", "title", "startedAt", "endedAt", "taskId", "earlyExit"]);
  const sessionId = parseTaskId(record.sessionId);
  const { plannedMinutes, elapsedSeconds } = record;
  if (typeof plannedMinutes !== "number" || !Number.isInteger(plannedMinutes) || plannedMinutes < 1 || plannedMinutes > 180) {
    throw new Error("Focus length must be 1–180 minutes");
  }
  if (typeof elapsedSeconds !== "number" || !Number.isInteger(elapsedSeconds) || elapsedSeconds < 0 || elapsedSeconds > plannedMinutes * 60) {
    throw new Error("Invalid focus duration");
  }
  const taskId=record.taskId===undefined?null:parseTaskId(record.taskId);
  const earlyExit=record.earlyExit;
  if(earlyExit!==undefined&&(elapsedSeconds===plannedMinutes*60||
    (earlyExit!=="manual"&&earlyExit!=="protection")))throw Error("Invalid focus exit reason");
  // Both bounds must be provided together; old clients may omit both.
  if ((record.startedAt === undefined) !== (record.endedAt === undefined)) {
    throw new Error("Focus timestamps must be paired");
  }
  const startedAt = record.startedAt === undefined ? null : parseFocusInstant(record.startedAt);
  const endedAt = record.endedAt === undefined ? null : parseFocusInstant(record.endedAt);
  if (startedAt !== null && endedAt !== null) {
    const wallMilliseconds = Date.parse(endedAt) - Date.parse(startedAt);
    if (wallMilliseconds < 0 || wallMilliseconds > 48 * 3600000 ||
        wallMilliseconds + 1500 < elapsedSeconds * 1000) {
      throw new Error("Invalid focus wall-clock interval");
    }
  }
  return {
    sessionId, plannedMinutes, elapsedSeconds,
    title: record.title === undefined ? "专注学习" : parseFocusTitle(record.title),
    startedAt, endedAt, taskId, earlyExit:earlyExit??null,
  };
}
