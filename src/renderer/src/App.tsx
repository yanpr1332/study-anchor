import {NATIVE_FOCUS_TARGETS,type NativeFocusTarget} from "../../shared/focus-native-model";
import JAccountTimetablePanel from "./JAccountTimetablePanel";
import NotionImportPanel from "./NotionImportPanel";
import GoogleCalendarPanel from "./GoogleCalendarPanel";
import TaskCSVPanel from "./TaskCSVPanel";
import TaskDeadlineReminders from "./TaskDeadlineReminders";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { FocusSession, FocusSummary, LocalTask, TaskPriority,
  FocusGuardMode,FocusGuardListMode,FocusGuardStatus,FocusEarlyExit } from "../../shared/local-model";
import {TASK_STATUS_LABELS,isActionableTask,taskStatus,type TaskStatus} from "../../shared/local-model";
import { formatCalendarSelection, formatCanvasDeadline, formatDueDate, localDateKey, monthCells } from "./calendar";
import { focusBudgetLeft, focusSegmentDeadline, parseFocusMinutes } from "./focus-duration";
import { focusCalendarSegments } from "./focus-calendar";
import FocusInsightsPanel from "./FocusInsightsPanel";
import FocusRewardsPanel from "./FocusRewardsPanel";
import CalendarAgenda from "./CalendarAgenda";
import CalendarSemester from "./CalendarSemester";
import {adjacentSemester,inSemester,semesterEnd,suggestedSemester,type SemesterRange} from "./calendar-semester";
import { calendarWeekDays,shiftCalendarView,type CalendarView } from "./calendar-agenda";
import CanvasConnector from "./CanvasConnector";
import CloudWorkspace,{type TeamWorkspaceTarget} from "./CloudWorkspace";
import CampusMail from "./CampusMail";
import KnowledgeBase from "./KnowledgeBase";
import StudyPlanner from "./StudyPlanner";
import FixedCalendarPanel from "./FixedCalendarPanel";
import TaskSchedulePanel from "./TaskSchedulePanel";
import TaskSubtasks from "./TaskSubtasks";
import TaskEstimate from "./TaskEstimate";
import TaskAttachments from "./TaskAttachments";
import TaskDependencies from "./TaskDependencies";
import type { CalendarDisplayEvent } from "../../shared/canvas-calendar-model";
import Workbench from "./Workbench";
import WorkbenchAppearance,{WorkbenchBackdrop} from "./WorkbenchAppearance";
import {
  APPEARANCE_KEY,loadAppearance,normalizeAppearance,type WorkbenchAppearance as Appearance,
} from "./workbench-appearance";
import GlobalSearch,{focusSearchTarget} from "./GlobalSearch";
import QuickCapture from "./QuickCapture";
import DesktopQuickPanel from "./DesktopQuickPanel";
import {isDesktopTrayCommand,type DesktopTrayCommand} from "../../shared/desktop-tray-model";
import NotificationCenter from "./NotificationCenter";
import type {NoticeTarget} from "../../shared/notification-center-model";
import type {QuickCaptureResult} from "../../shared/quick-capture-model";
import type {GlobalSearchHit} from "../../shared/global-search-model";
import AIWorkspace from "./AIWorkspace";
import { minuteString, parseMinute, type PlanBlock } from "../../shared/planning-model";

type Page = "overview" | "calendar" | "knowledge" | "focus" | "team" | "ai" | "assistant" | "connectors" | "mail";
type TaskFilter = "day" | "all" | "undated";
type RuntimeStatus = "checking" | "connected" | "unavailable";

const menu: { page: Page; icon: string; label: string; ready: boolean }[] = [
  { page: "overview", icon: "◫", label: "个人工作台", ready: true },
  { page: "calendar", icon: "▦", label: "日历与任务", ready: true },
  { page: "knowledge", icon: "◇", label: "个人知识库", ready: true },
  { page: "focus", icon: "◷", label: "专注与自律", ready: true },
  { page: "team", icon: "⌘", label: "小组协作", ready: true },
  { page: "ai", icon: "✳", label: "学习规划（规则 + AI 可选）", ready: true },
  { page: "assistant", icon: "✧", label: "AI 学习助手", ready: true },
  { page: "connectors", icon: "⇄", label: "数据接入", ready: true },
  { page: "mail", icon: "✉", label: "邮件管理", ready: true },
];

const emptySummary: FocusSummary = {
  sessions: 0, completedSessions: 0, totalMinutes: 0, points: 0,
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请稍后再试";
}

function FocusTimer({ onSaved,tasks }: { onSaved: () => Promise<void>;tasks:readonly LocalTask[] }) {
  const [minuteText, setMinuteText] = useState("25");
  const [focusTitle, setFocusTitle] = useState("专注学习");
  const [taskId,setTaskId]=useState("");
  const taskChoices=tasks.filter(task=>task.visible);
  const protectedPause=useRef(false);
  const configuredMinutes = parseFocusMinutes(minuteText);
  // Locked during a session; saving cannot use a different preset.
  const plannedMinutes = configuredMinutes ?? 25;
  const [remaining, setRemaining] = useState(25 * 60);
  const [phase, setPhase] = useState<"idle" | "running" | "paused" | "finished">("idle");
  const [saving, setSaving] = useState(false);
  const [starting,setStarting]=useState(false);
  const [guardMode,setGuardMode]=useState<FocusGuardMode>("off");
  const [listMode,setListMode]=useState<FocusGuardListMode>("block");
  const [appNames,setAppNames]=useState("");
  const [nativeTargets,setNativeTargets]=useState<NativeFocusTarget[]>([]);
  const [nativePreview,setNativePreview]=useState(false);
  const [guardStatus,setGuardStatus]=useState<FocusGuardStatus|null>(null);
  const [error, setError] = useState("");
  const deadline = useRef(0);
  const segmentBudget = useRef(0);
  const sessionId = useRef<string | null>(null);
  const startedAtRef = useRef<string | null>(null);
  const finishedAtRef = useRef<string | null>(null);

  useEffect(() => {
    if (phase !== "running") return;
    let active=true, checking=false;
    const finishAt=(epoch:number)=>{
      finishedAtRef.current=new Date(epoch).toISOString();
      segmentBudget.current=0;
      setRemaining(0);setPhase("finished");
    };
    const check=async()=>{
      if(checking||!active||guardMode==="off")return;
      checking=true;
      try{
        const status=await window.desktop.focus.guardStatus();
        if(!active)return;
        setGuardStatus(status);
        const release=status.lastRelease;
        if(status.active)return;
        if(release?.sessionId===sessionId.current && release?.reason==="expired"){
          finishAt(Math.min(deadline.current,Date.parse(release.at)));
          return;
        }
        // Use Main's release time. A sleep/wake renderer check can arrive much later.
        const releasedAt=Math.max(Date.parse(startedAtRef.current ?? "1970-01-01"),
          release?.sessionId===sessionId.current&&release?.at?Date.parse(release.at):Date.now());
        segmentBudget.current=focusBudgetLeft(deadline.current,releasedAt,segmentBudget.current);
        setRemaining(Math.max(1,Math.ceil(segmentBudget.current/1000)));
        finishedAtRef.current=new Date(releasedAt).toISOString();
        protectedPause.current=true;
        setPhase("paused");
        setError(release?.reason==="unavailable"
          ?"前台操作不可用，已解除本次保护并暂停计时。"
          :"专注保护已退出，计时已暂停，可结束并记录。");
      }catch{
        if(active){
          setGuardStatus(null);
          segmentBudget.current=focusBudgetLeft(deadline.current,Date.now(),segmentBudget.current);
          setRemaining(Math.max(1,Math.ceil(segmentBudget.current/1000)));
          protectedPause.current=true;
          setPhase("paused");
          setError("无法确认保护状态，已暂停计时。必要时可用 Ctrl/Cmd+Shift+F12 退出。");
          void window.desktop.focus.guardStop().catch(()=>{});
        }
      }finally{checking=false;}
    };
    const tick=()=>{
      const seconds=Math.ceil(focusBudgetLeft(deadline.current,Date.now(),segmentBudget.current)/1000);
      setRemaining(seconds);
      if(seconds===0){
        if(guardMode==="off")finishAt(deadline.current);
        else void check();
      }
    };
    tick();void check();
    const handle=setInterval(tick,500);
    const poll=guardMode==="off"?undefined:setInterval(()=>void check(),2000);
    return ()=>{active=false;clearInterval(handle);if(poll)clearInterval(poll);};
  }, [phase,guardMode,plannedMinutes]);

  useEffect(()=>{
    let active=true;
    void window.desktop.focus.guardStatus().then(status=>{
      if(active)setNativePreview(status.nativePreviewAvailable);
    }).catch(()=>{});
    return ()=>{active=false;void window.desktop.focus.guardStop().catch(()=>{});};
  },[]);

  function reset(): void {
    void window.desktop.focus.guardStop().then(setGuardStatus)
      .catch(()=>setGuardStatus(null));
    setPhase("idle");
    setRemaining(plannedMinutes * 60);
    segmentBudget.current=0;
    sessionId.current = null;
    startedAtRef.current = null;
    finishedAtRef.current = null;
    protectedPause.current=false;
    setTaskId("");
  }

  async function begin(): Promise<void> {
    if (phase === "idle" && focusTitle.trim().length === 0) {
      setError("请输入专注标题");
      return;
    }
    if (phase === "idle" && configuredMinutes === null) {
      setError("请输入 1–180 之间的整数分钟数");
      return;
    }
    setError("");
    setStarting(true);
    try {
      const id=sessionId.current??crypto.randomUUID();
      const budget=phase==="idle"?plannedMinutes*60_000:segmentBudget.current;
      const guardSeconds=Math.max(1,Math.ceil(budget/1000));
      let nativeEnd:number|undefined;
      if(guardMode!=="off"){
        const names=guardMode==="native"?nativeTargets:appNames.split(/[,\n]/).map(x=>x.trim()).filter(Boolean);
        const status=await window.desktop.focus.guardStart({
          sessionId:id,durationSeconds:guardSeconds,
          mode:guardMode,listMode,appNames:names,
        });
        setGuardStatus(status);
        if(status.endsAt)nativeEnd=Date.parse(status.endsAt);
      }
      const now=Date.now();
      segmentBudget.current=budget;
      deadline.current=focusSegmentDeadline(now,budget,nativeEnd,guardSeconds);
      if (phase === "idle") {
        sessionId.current=id;
        startedAtRef.current=new Date(deadline.current-budget).toISOString();
        setRemaining(plannedMinutes*60);
      }
      protectedPause.current=false;
      finishedAtRef.current=null;
      setPhase("running");
    }catch(e){setError(errorMessage(e));}
    finally{setStarting(false);}
  }

  function pause(reason:FocusEarlyExit="manual"): void {
    protectedPause.current=reason==="protection";
    void window.desktop.focus.guardStop().then(setGuardStatus)
      .catch(()=>setGuardStatus(null));
    const floor=guardMode==="off"?0:1;
    segmentBudget.current=focusBudgetLeft(deadline.current,Date.now(),segmentBudget.current);
    setRemaining(Math.max(floor,Math.ceil(segmentBudget.current/1000)));
    setPhase("paused");
  }

  async function finish(): Promise<void> {
    if (!sessionId.current || saving) return;
    setSaving(true);
    setError("");
    try {
      let endedAt=finishedAtRef.current ?? new Date().toISOString();
      let left = phase === "running"
        ? Math.ceil(focusBudgetLeft(deadline.current,Date.now(),segmentBudget.current)/1000)
        : remaining;
      let protectionExit=protectedPause.current;
      if(phase==="running"&&guardMode!=="off"){
        // Main is the authority on whether protection expired or released early.
        const status=await window.desktop.focus.guardStop();
        setGuardStatus(status);
        const release=status.lastRelease;
        if(release?.sessionId===sessionId.current){
          const releaseTime=Math.max(Date.parse(release.at),Date.parse(startedAtRef.current??endedAt));
          endedAt=new Date(releaseTime).toISOString();
          left=release.reason==="expired"?0:Math.max(1,Math.ceil(focusBudgetLeft(deadline.current,releaseTime,segmentBudget.current)/1000));
          protectionExit=release.reason!=="manual";
        }else{
          left=Math.max(1,left);
          protectionExit=true;
        }
      }
      await window.desktop.focus.finish({
        sessionId: sessionId.current,
        plannedMinutes,
        elapsedSeconds: plannedMinutes * 60 - left,
        title: focusTitle,
        ...(taskId?{taskId}:{}),
        ...(left>0?{earlyExit:protectionExit?"protection" as const:"manual" as const}:{}),
        startedAt: startedAtRef.current ?? undefined,
        endedAt,
      });
      await onSaved();
      reset();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
  const ss = String(remaining % 60).padStart(2, "0");

  return (
    <section className="panel timer-panel">
      <div className="eyebrow">FOCUS SESSION</div>
      <h2>开始一段专注时间</h2>
      <p className="help-text">完成预定时长后可获得同等分钟数的积分，提前结束不奖励积分。保存后可在日历查看实际学习时段。</p>
      <label className="focus-title-field">本次专注标题
        <input type="text" required maxLength={120} value={focusTitle}
          disabled={phase !== "idle" || saving || starting}
          onChange={(event)=>setFocusTitle(event.target.value)}
          placeholder="例如：复习线性代数" />
      </label>
      <label>关联任务（可选）
        <select value={taskId} disabled={phase!=="idle"||saving||starting}
          onChange={event=>setTaskId(event.target.value)}>
          <option value="">不关联任务</option>
          {taskId&&!taskChoices.some(task=>task.id===taskId)&&
            <option value={taskId}>任务已删除或隐藏</option>}
          {taskChoices.map(task=><option key={task.id} value={task.id}>
            {task.title}{task.completed?"（任务已完成）":""}</option>)}
        </select>
      </label>
      <div className="timer-display" role="timer" aria-live="off">{mm}:{ss}</div>
      <fieldset disabled={phase!=="idle"||saving||starting}>
        <legend>自愿专注保护（默认关闭）</legend>
        <label>模式
          <select value={guardMode} onChange={e=>setGuardMode(e.target.value as FocusGuardMode)}>
            <option value="off">不限制（仅计时）</option>
            <option value="monitor">前台应用名单提醒（不拦截）</option>
            <option value="shield">全屏专注窗口 + 前台应用提醒（可紧急退出）</option>
            {nativePreview && <option value="native">指定应用自动最小化或隐藏（预览）</option>}
          </select>
        </label>
        {guardMode!=="off"&&<>
          <label>名单规则
            <select value={listMode}
              onChange={e=>setListMode(e.target.value as FocusGuardListMode)}>
              <option value="block">{guardMode==="native"?"黑名单：限制勾选的应用":"黑名单：提醒所列应用"}</option>
              <option value="allow">{guardMode==="native"?"白名单：仅在下列应用中，限制未勾选的应用":"白名单：提醒非所列应用"}</option>
            </select>
          </label>
          {guardMode==="native" ? <fieldset><legend>仅支持以下默认路径安装的应用</legend>
            {NATIVE_FOCUS_TARGETS.map(target=><label key={target.id}>
              <input type="checkbox" checked={nativeTargets.includes(target.id)} onChange={e=>{
                const checked=e.target.checked;
                setNativeTargets(list=>checked?[...list,target.id]:list.filter(id=>id!==target.id));
              }}/>{target.label}
            </label>)}
          </fieldset> : <label>应用进程名（每行或逗号分隔，最多 20 项）
            <textarea rows={2} maxLength={1200} value={appNames}
              onChange={e=>setAppNames(e.target.value)}
              placeholder="例如 Safari, Chrome, Discord"/>
          </label>}
        </>}
      </fieldset>
      {guardMode!=="off"&&<p className="privacy-note">
        这是可随时退出的本机辅助保护，不会结束别的程序或阻止系统设置/恢复。
        全屏模式不是不可绕过的系统封锁。紧急退出：Ctrl/Cmd+Shift+F12，或下方按钮。
        全屏和原生预览需要逐次确认。原生预览只在会话期间处理名单内的前台窗口，不阻止启动，也不处理浏览器、系统或通信应用。
      </p>}
      {guardStatus?.active&&<div role="status" className="connector-notice">
        专注保护请求 · 前台检测：{guardStatus.monitor==="available"?"可用":
        guardStatus.monitor==="unavailable"?"不可用":"检测中"}。
        {guardStatus.foregroundApp&&<span>当前应用：{guardStatus.foregroundApp}。</span>}
        {guardStatus.nativeState==="watching"?" 正在检查名单应用的前台状态。":""}
        {guardStatus.distraction&&guardStatus.mode!=="native"?" 检测到名单偏离。":""}
        {guardStatus.warning&&<span>{guardStatus.warning}</span>}
      </div>}
      {guardStatus?.active&&<button type="button" className="secondary-button"
        onClick={()=>{
          if(phase==="running")pause("protection");
          else void window.desktop.focus.guardStop().then(setGuardStatus)
            .catch(e=>setError(errorMessage(e)));
        }}>
        紧急解除专注保护</button>}
      <div className="timer-presets">
        {[1, 15, 25, 50].map((minutes) => (
          <button
            className={minutes === plannedMinutes ? "chip selected" : "chip"}
            key={minutes}
            disabled={phase !== "idle" || saving || starting}
            onClick={() => { setMinuteText(String(minutes)); setRemaining(minutes * 60); }}
          >{minutes} 分钟</button>
        ))}
      </div>
      <label className="focus-duration-field">
        自定义专注时长（1–180 分钟）
        <input type="number" min={1} max={180} step={1} inputMode="numeric"
          value={minuteText} disabled={phase !== "idle" || saving || starting}
          aria-invalid={configuredMinutes === null}
          onChange={(event) => {
            const next = event.target.value;
            setMinuteText(next);
            const duration = parseFocusMinutes(next);
            if (duration !== null) setRemaining(duration * 60);
          }} />
      </label>
      {configuredMinutes === null && <p className="error-message" role="alert">请输入 1–180 之间的整数分钟数</p>}
      <div className="button-row centered">
        {phase === "idle" && <button className="primary-button" disabled={starting||configuredMinutes === null || focusTitle.trim().length === 0} onClick={()=>void begin()}>开始专注</button>}
        {phase === "running" && <button className="secondary-button" onClick={()=>pause()}>暂停</button>}
        {phase === "paused" && <button className="primary-button" disabled={starting} onClick={()=>void begin()}>继续计时</button>}
        {phase === "finished" && <span className="success-text">计时完成，可以保存并领取积分</span>}
        {phase !== "idle" && (
          <button className={phase === "finished" ? "primary-button" : "secondary-button"} disabled={saving||starting} onClick={() => void finish()}>
            {saving ? "保存中…" : phase === "finished" ? "记录完成" : "结束并记录"}
          </button>
        )}
        {phase !== "idle" && <button className="ghost-button" disabled={saving||starting} onClick={reset}>取消本次</button>}
      </div>
      {error && <p className="error-message" role="alert">{error}</p>}
      <p className="privacy-note">计时、标题和实际起止时间仅保存在本机。暂停时间包含在日历时段中，但不计入有效专注分钟。历史估算时间不自动写入日历。提醒和全屏窗口不会拦截其他应用或网站，程序退出后立即解除，不会自动恢复限制。</p>
    </section>
  );
}

function TaskRow({
  task, onToggle, onEdit, onRemove, onRestore, busy, searched,
}: {
  task: LocalTask;
  onToggle: (task: LocalTask) => void;
  onEdit: (task: LocalTask) => void;
  onRemove: (task: LocalTask) => void;
  onRestore: (task: LocalTask) => void;
  busy: boolean;
  searched?:boolean;
}) {
  return (
    <li className={task.completed ? "task-item completed" : "task-item"}
      data-global-search-target={searched||undefined} tabIndex={searched?-1:undefined}
      ref={searched?focusSearchTarget:undefined}>
      <label className="task-complete-toggle">
        <input type="checkbox" aria-label={`${task.completed ? "取消完成" : "标记完成"}：${task.title}`}
          checked={task.completed} disabled={busy || !task.visible}
          onChange={() => onToggle(task)} />
        <span>{task.completed ? "已完成 · 点击撤销" : "标记完成"}</span>
      </label>
      <div className="task-copy">
        <strong>{task.title}</strong>
        <div className="task-meta">
          <span>{formatDueDate(task.dueDate)}{task.dueMinute!==undefined?" "+minuteString(task.dueMinute):""}</span>
          <span className="muted-tag">{TASK_STATUS_LABELS[taskStatus(task)]}</span>
          {task.hasUnmetDependencies&&!task.completed&&<span className="muted-tag">前置任务未就绪</span>}
          <span className={`priority ${task.priority}`}>{task.priority === "high" ? "高优先级" : task.priority === "normal" ? "普通" : "低优先级"}</span>
        </div>
        {task.source?.officialDueAt&&<p className="source-mark">{formatCanvasDeadline(task.source.officialDueAt)}</p>}
        {task.source && <p className="source-mark">Canvas 来源：${task.source.instanceUrl} · 课程 ${task.source.courseId} · 作业 ${task.source.assignmentId}</p>}
        {task.description && <p>{task.description}</p>}
        {!task.visible && <p className="hidden-expiry">已隐藏 · 本机保留至 {task.retentionExpiresAt ? new Date(task.retentionExpiresAt).toLocaleDateString("zh-CN") : "尚未设置"}</p>}
      </div>
      <div className="task-actions">
        {task.visible ? <>
          <button disabled={busy} onClick={() => onEdit(task)} aria-label={`编辑${task.title}`}>编辑</button>
          <button disabled={busy} onClick={() => onRemove(task)} aria-label={`${task.source ? "隐藏" : "删除"}${task.title}`}>{task.source ? "隐藏" : "删除"}</button>
        </> : <button disabled={busy} onClick={() => onRestore(task)} aria-label={`恢复显示${task.title}`}>恢复显示</button>}
      </div>
    </li>
  );
}

export default function App() {
  const today = localDateKey(new Date());
  const [page, setPage] = useState<Page>("overview");
  const [teamTarget,setTeamTarget]=useState<TeamWorkspaceTarget|null>(null);
  const [searchOpen,setSearchOpen]=useState(false);
  const [captureOpen,setCaptureOpen]=useState(false);
  const [noticesOpen,setNoticesOpen]=useState(false);
  const [desktopPanelOpen,setDesktopPanelOpen]=useState(false);
  const [desktopIntent,setDesktopIntent]=useState<DesktopTrayCommand|null>(null);
  const [knowledgeRefreshSignal,setKnowledgeRefreshSignal]=useState(0);
  const [searchHit,setSearchHit]=useState<GlobalSearchHit|null>(null);
  const [runtime, setRuntime] = useState<RuntimeStatus>("checking");
  const [workbenchRefreshSignal,setWorkbenchRefreshSignal]=useState(0);
  const [version, setVersion] = useState("—");
  const [tasks, setTasks] = useState<LocalTask[]>([]);
  const [sessions, setSessions] = useState<FocusSession[]>([]);
  const [renamingFocusId, setRenamingFocusId] = useState<string | null>(null);
  const [renamingFocusTitle, setRenamingFocusTitle] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [focusExport, setFocusExport] = useState({busy:false,message:""});
  const [summary, setSummary] = useState<FocusSummary>(emptySummary);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState(today);
  const [dueTime,setDueTime]=useState("");
  const [reminderMinutes,setReminderMinutes]=useState<number[]>([]);
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [selectedDate, setSelectedDate] = useState(today);
  const [calendarView, setCalendarView] = useState<CalendarView|"semester">("month");
  const [semester,setSemester]=useState(()=>suggestedSemester(today));
  const [filter, setFilter] = useState<TaskFilter>("day");
  const [plannedBlocks,setPlannedBlocks]=useState<PlanBlock[]>([]);
  const [fixedEvents,setFixedEvents]=useState<CalendarDisplayEvent[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [retentionNotice, setRetentionNotice] = useState("");
  const [theme, setTheme] = useState<"system" | "light" | "dark">(() => {
    try{
      const stored=window.localStorage.getItem("ate.theme");
      return stored==="light"||stored==="dark"?stored:"system";
    }catch{return "system";}
  });

  const [appearance,setAppearance]=useState(()=>{
    try{return loadAppearance(window.localStorage.getItem(APPEARANCE_KEY));}
    catch{return loadAppearance(null);}
  });
  const [appearanceOpen,setAppearanceOpen]=useState(false);
  const [appearanceStorageWarning,setAppearanceStorageWarning]=useState("");
  const appearanceTrigger=useRef<HTMLButtonElement>(null);
  const hasWorkbenchBackground=page==="overview"&&appearance.opacity>0&&appearance.kind!=="none";
  useEffect(()=>{
    document.documentElement.dataset.palette=appearance.palette;
    try{
      window.localStorage.setItem(APPEARANCE_KEY,JSON.stringify(appearance));
      setAppearanceStorageWarning("");
    }catch{setAppearanceStorageWarning("无法保存当前配色与背景；重启后将载入上次成功保存的设置。");}
  },[appearance]);
  function changeAppearance(patch:Partial<Appearance>){
    setAppearance(current=>normalizeAppearance({...current,...patch}));
  }

  useEffect(() => {
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (systemTheme.matches ? "dark" : "light") : theme;
    };
    apply();
    try{window.localStorage.setItem("ate.theme",theme);}catch{/* The active theme still applies. */}
    if (theme === "system") systemTheme.addEventListener("change", apply);
    return () => systemTheme.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    let active = true;
    Promise.all([
      window.desktop.ping(), window.desktop.getVersion(),
      window.desktop.tasks.list(), window.desktop.focus.list(), window.desktop.focus.summary(),
    ]).then(([, appVersion, localTasks, localSessions, localSummary]) => {
      if (!active) return;
      setVersion(appVersion);
      setTasks(localTasks);
      setSessions(localSessions);
      setSummary(localSummary);
      setRuntime("connected");
    }).catch((reason: unknown) => {
      if (!active) return;
      setError(errorMessage(reason));
      setRuntime("unavailable");
    });
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const [localTasks, localSessions, localSummary] = await Promise.all([
      window.desktop.tasks.list(), window.desktop.focus.list(), window.desktop.focus.summary(),
    ]);
    setTasks(localTasks);
    setSessions(localSessions);
    setSummary(localSummary);
  }, []);

  async function exportFocusCSV(): Promise<void> {
    if(focusExport.busy)return;
    setFocusExport({busy:true,message:""});
    try {
      const result=await window.desktop.focus.exportCSV();
      setFocusExport({busy:false,message:result.kind==="saved"?`已导出 ${result.count} 条专注记录。`
        :result.kind==="too-many"?"超过 10,000 条，未生成不完整的 CSV。可改用本机备份。"
        :result.kind==="empty"?"暂无可导出的记录。":""});
    }catch{
      setFocusExport({busy:false,message:"未导出。请确认目录可写，并选一个新的 .csv 文件名。"});
    }
  }

  async function saveFocusTitle(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!renamingFocusId || renameBusy) return;
    setRenameBusy(true);
    setError("");
    try {
      await window.desktop.focus.rename({id:renamingFocusId,title:renamingFocusTitle});
      await refresh();
      setRenamingFocusId(null);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setRenameBusy(false);
    }
  }

  const refreshCalendar=useCallback(async():Promise<void>=>{
    setFixedEvents(await window.desktop.calendar.list());
    setWorkbenchRefreshSignal(n=>n+1);
  },[]);
  useEffect(()=>{void refreshCalendar().catch(()=>{});},[refreshCalendar,page]);

  const refreshPlanning=useCallback(async():Promise<void>=>{
    setPlannedBlocks(await window.desktop.planning.blocks());
  },[]);
  useEffect(()=>{
    void refreshPlanning().catch(()=>{});
  },[refreshPlanning,page]);

  // Main-process scheduled syncs must refresh the workbench even if the
  // connection settings page is not currently open.
  useEffect(() => window.desktop.canvas.onSyncUpdated(() => {
    void refresh().catch(() => {});
    void refreshCalendar().catch(() => {});
    setWorkbenchRefreshSignal(n=>n+1);
  }), [refresh,refreshCalendar]);

  // Accepted mail candidates create ordinary personal tasks in the same local
  // SQLite authority and must refresh the calendar immediately.
  useEffect(() => window.desktop.mail.onSyncUpdated(() => {
    void refresh().catch(() => {});
    void refreshCalendar().catch(() => {});
    setWorkbenchRefreshSignal(n=>n+1);
  }), [refresh,refreshCalendar]);

  function resetTaskForm(): void {
    setEditingId(null);
    setTitle("");
    setDescription("");
    setDueDate(selectedDate);setDueTime("");setReminderMinutes([]);
    setPriority("normal");
  }

  function openNewTask(): void {
    if (editingId && !window.confirm("当前任务的编辑内容尚未保存，确定切换为新建任务？")) return;
    resetTaskForm();
    setEditorOpen(true);
  }

  function editTask(task: LocalTask): void {
    setEditorOpen(true);
    setPage("calendar");
    setEditingId(task.id);
    setTitle(task.title);
    setDescription(task.description);
    setDueDate(task.dueDate ?? "");
    setDueTime(task.dueMinute!==undefined?minuteString(task.dueMinute):"");
    setReminderMinutes(task.reminderMinutes??[]);
    setPriority(task.priority);
  }

  async function saveTask(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const minute=dueDate&&dueTime?parseMinute(dueTime):null;
      const timePatch=editedTask?.source?{}:{dueMinute:minute,reminderMinutes:minute===null?[]:reminderMinutes};
      if (editingId) {
        await window.desktop.tasks.update({
          id: editingId, title, description, dueDate: dueDate || null, priority,...timePatch,
        });
      } else {
        await window.desktop.tasks.create({
          title, description, dueDate: dueDate || null, priority,...timePatch,
        });
      }
      await refresh();
      resetTaskForm();
      setEditorOpen(false);
      setWorkbenchRefreshSignal(n=>n+1);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function changeTaskStatus(task:LocalTask,status:TaskStatus):Promise<void>{
    if(busy||status===taskStatus(task))return;
    setBusy(true);
    setError("");
    try {
      await window.desktop.tasks.setStatus({id:task.id,status,expectedStatus:taskStatus(task)});
      await refresh();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function removeTask(task: LocalTask): Promise<void> {
    const prompt = task.source
      ? `隐藏「${task.title}」？该任务及其本机子任务和附件将在本机保留六个月后自动清理，期间可从「隐藏任务」中恢复。Canvas 原始作业不会被删除。`
      : `确定永久删除「${task.title}」及本机子任务和附件？删除后无法撤销。`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setError("");
    try {
      await window.desktop.tasks.remove(task.id);
      await refresh();
      if (task.source) setRetentionNotice("已隐藏 Canvas 任务。它将在本机保留六个月，可随时从「隐藏任务」恢复；到期前 30 天会提醒。");
      if (editingId === task.id) { resetTaskForm(); setEditorOpen(false); }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function restoreCanvasTask(task: LocalTask): Promise<void> {
    if (!task.source) return;
    setBusy(true);
    setError("");
    try {
      await window.desktop.tasks.visibility(task.id, true);
      await refresh();
      setRetentionNotice("该 Canvas 任务已恢复显示。");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const focusSegments = focusCalendarSegments(sessions);
  const focusDays = new Set(focusSegments.map(segment => segment.day));
  const selectedFocusSegments = focusSegments.filter(segment => segment.day === selectedDate);
  const shownTasks = tasks.filter((task) => task.visible);
  const hiddenTasks = tasks.filter((task) => !task.visible && task.source);
  const expiringSoon = hiddenTasks.filter((task) => task.retentionExpiresAt &&
    Date.parse(task.retentionExpiresAt) - Date.now() <= 30 * 86400000).length;
  const pendingTasks = shownTasks.filter(isActionableTask);
  const editedTask=shownTasks.find(task=>task.id===editingId);
  const visibleTasks = showHidden ? hiddenTasks : shownTasks.filter((task) =>
    filter === "all" || (filter === "day" && task.dueDate === selectedDate) ||
    (filter === "undated" && task.dueDate === null),
  );
  const [selectedYear,selectedMonth]=selectedDate.split("-").map(Number);
  const calendar=monthCells(selectedYear,selectedMonth-1);
  const viewHeading=calendarView==="month" ? `${selectedYear} 年 ${selectedMonth} 月` :
    calendarView==="day" ? formatDueDate(selectedDate) :
    calendarView==="semester" ? `学期 · ${semester.start} 至 ${semesterEnd(semester)}` :
    (()=>{const week=calendarWeekDays(selectedDate);
      return `${week[0]} — ${week[6]}`;})();
  const prevLabel=calendarView==="month"?"上个月":calendarView==="week"?"上一周":calendarView==="semester"?"上一学期":"前一天";
  const nextLabel=calendarView==="month"?"下个月":calendarView==="week"?"下一周":calendarView==="semester"?"下一学期":"后一天";
  function selectCalendarDate(date:string):void{
    setSearchHit(null);
    setSelectedDate(date);setFilter("day");setShowHidden(false);
    if(!editingId)setDueDate(date);
  }
  function moveCalendar(direction:-1|1):void{
    if(calendarView==="semester"){
      const next=adjacentSemester(semester,direction);
      setSemester(next);selectCalendarDate(next.start);
    }else selectCalendarDate(shiftCalendarView(selectedDate,calendarView,direction));
  }
  function chooseCalendarView(view:CalendarView|"semester"){
    if(view==="semester"&&!inSemester(semester,selectedDate))setSemester(suggestedSemester(selectedDate));
    setCalendarView(view);
  }
  function goToToday(){
    if(calendarView==="semester"&&!inSemester(semester,today))setSemester(suggestedSemester(today));
    selectCalendarDate(today);
  }
  function changeSemesterRange(next:SemesterRange){
    setSemester(next);
    if(!inSemester(next,selectedDate))selectCalendarDate(next.start);
  }
  const selectedModule = menu.find((item) => item.page === page)!;
  useEffect(()=>{
    function shortcut(event:KeyboardEvent){
      if(event.repeat||event.isComposing||event.altKey||
        !(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=="k")return;
      if(searchOpen||captureOpen||noticesOpen||desktopPanelOpen)return;
      if(event.shiftKey){
        if(runtime!=="connected")return;
        event.preventDefault();setCaptureOpen(true);
      }else{event.preventDefault();setSearchOpen(true);}
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  },[searchOpen,captureOpen,noticesOpen,desktopPanelOpen,runtime]);
  useEffect(()=>{
    if(runtime!=="connected")return;
    let active=true;
    const take=()=>{
      void window.desktop.tray.takeIntent().then(value=>{
        if(active&&isDesktopTrayCommand(value))setDesktopIntent(value);
      }).catch(()=>{});
    };
    const stop=window.desktop.tray.onIntentAvailable(take);
    take(); // Native clicks queued during a newly created renderer are not lost.
    return ()=>{active=false;stop();};
  },[runtime]);
  useEffect(()=>{
    if(!desktopIntent)return;
    setDesktopIntent(null);
    // A tray click may restore the window, but must never discard an open draft
    // or stack another modal over a current confirmation.
    if(searchOpen||captureOpen||noticesOpen)return;
    if(desktopIntent==="panel"){setDesktopPanelOpen(true);return;}
    setDesktopPanelOpen(false);
    if(desktopIntent==="capture"&&runtime==="connected")setCaptureOpen(true);
    else if(desktopIntent==="notifications"&&runtime==="connected")setNoticesOpen(true);
    else if(desktopIntent==="search")setSearchOpen(true);
    else if(desktopIntent==="overview"){setSearchHit(null);setPage("overview");}
  },[desktopIntent,searchOpen,captureOpen,noticesOpen,runtime]);
  function navigate(target:Page){
    setTeamTarget(null);setSearchHit(null);setPage(target);
  }
  function openSearchHit(hit:GlobalSearchHit){
    setSearchHit(hit);
    if(hit.kind==="knowledge"){setPage("knowledge");return;}
    if(hit.kind==="mail"){setPage("mail");return;}
    setPage("calendar");
    setShowHidden(false);
    if(hit.day)setSelectedDate(hit.day);
    setFilter(hit.day?"day":"undated");
    if(hit.kind==="calendar")setCalendarView("day");
  }
  function openNotice(target:NoticeTarget){
    if(target.kind==="record")openSearchHit(target.hit);
    else navigate(target.page);
  }
  function onCaptured(result:QuickCaptureResult){
    if(result.kind==="task")setTasks(items=>[...items.filter(item=>item.id!==result.item.id),result.item]);
    else if(result.kind==="event")setFixedEvents(items=>[...items.filter(item=>item.id!==result.item.id),result.item]);
    else setKnowledgeRefreshSignal(n=>n+1);
    setWorkbenchRefreshSignal(n=>n+1);
  }
  function openCaptured(result:QuickCaptureResult){
    const {id,title}=result.item;
    if(result.kind==="task")openSearchHit({kind:"tasks",id,title,day:result.item.dueDate,detail:null});
    else if(result.kind==="event")openSearchHit({
      kind:"calendar",eventKind:"fixed",id,title,day:result.item.day,detail:null,
    });
    else openSearchHit({kind:"knowledge",id,title,ordinal:null,revision:result.item.revision,detail:null});
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">S</div><div><strong>Study Anchor</strong><span>个人学习与协作空间</span></div></div>
        <div className="workspace-switch"><span className="workspace-dot" />个人工作空间 <span className="chevron">⌄</span></div>
        <div className="nav-label">工作空间</div>
        <nav aria-label="应用导航">
          {menu.map((item) => (
            <button
              key={item.page}
              className={page === item.page ? "nav-item active" : "nav-item"}
              onClick={() => navigate(item.page)}
              aria-current={page === item.page ? "page" : undefined}
            ><span className="nav-icon">{item.icon}</span><span>{item.label}</span>{!item.ready && <span className="nav-pending">·</span>}</button>
          ))}
        </nav>
        <div className="sidebar-bottom"><div className="avatar">U</div><div><strong>本地用户</strong><span>个人数据只保存在本机</span></div></div>
        <button className="small-button desktop-panel-entry" type="button" aria-haspopup="dialog"
          onClick={()=>setDesktopPanelOpen(true)}>桌面快捷面板</button>
        <div className="sidebar-theme">
          <label htmlFor="ate-theme-select">外观主题</label>
          <select id="ate-theme-select" value={theme}
            onChange={(event) => setTheme(event.target.value as "system" | "light" | "dark")}>
            <option value="system">跟随系统</option>
            <option value="light">浅色主题</option>
            <option value="dark">深色主题</option>
          </select>
        </div>
        <button type="button" className="small-button wb-appearance-entry" ref={appearanceTrigger}
          aria-expanded={page==="overview"&&appearanceOpen}
          aria-controls={page==="overview"&&appearanceOpen?"wb-appearance":undefined}
          onClick={()=>{
            if(page==="overview"&&appearanceOpen){setAppearanceOpen(false);return;}
            navigate("overview");setAppearanceOpen(true);
          }}>工作台外观</button>
      </aside>

      <DesktopQuickPanel enabled={runtime==="connected"} open={desktopPanelOpen}
        pendingToday={pendingTasks.filter(task=>task.source===null&&task.dueDate===today).length}
        onClose={()=>setDesktopPanelOpen(false)} onCommand={setDesktopIntent}/>
      {searchOpen&&<GlobalSearch onClose={()=>setSearchOpen(false)} onOpen={openSearchHit}/>}
      {captureOpen&&<QuickCapture today={today} onClose={()=>setCaptureOpen(false)}
        onSaved={onCaptured} onOpen={openCaptured}/>}
      <main className="main-area" data-wb-background={hasWorkbenchBackground?appearance.kind:undefined}>
        {hasWorkbenchBackground&&<WorkbenchBackdrop appearance={appearance}/>}
        <header className="topbar">
          <div className="breadcrumb">个人工作空间 <span>/</span> {selectedModule.label}</div>
          <div className="top-actions">
            <button type="button" className="small-button" onClick={()=>setSearchOpen(true)}
              aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" title="快捷键：Ctrl / ⌘ + K">全局搜索</button>
            <button type="button" className="small-button" onClick={()=>setCaptureOpen(true)} disabled={runtime!=="connected"}
              aria-haspopup="dialog" aria-keyshortcuts="Control+Shift+K Meta+Shift+K"
              title="快捷键：Ctrl / ⌘ + Shift + K">快速新建</button>
            <NotificationCenter enabled={runtime==="connected"} isOpen={noticesOpen}
              onOpenChange={setNoticesOpen} onNavigate={openNotice} refreshSignal={workbenchRefreshSignal}/>
            <span className="local-label">◈ 本地优先</span><div className="avatar small">U</div>
          </div>
        </header>
        <div className="content">
          {error && <div className="error-banner" role="alert"><strong>操作未完成：</strong> {error}<button onClick={() => setError("")}>关闭</button></div>}

          {page==="overview"&&appearanceOpen&&<WorkbenchAppearance appearance={appearance}
            onChange={changeAppearance} storageWarning={appearanceStorageWarning}
            onClose={()=>{setAppearanceOpen(false);appearanceTrigger.current?.focus();}}/>}
          {page === "overview" && <Workbench
            tasks={tasks} summary={summary} plannedBlocks={plannedBlocks}
            fixedEvents={fixedEvents} runtime={runtime} version={version}
            refreshSignal={workbenchRefreshSignal} busy={busy}
            onNavigate={navigate}
            onOpenSharedTask={task=>{
              navigate("team");setTeamTarget({workspaceId:task.workspaceId,taskId:task.id});
            }}
            onEditTask={editTask}
            onCompleteTask={task=>{void changeTaskStatus(task,task.completed?"todo":"completed");}}
          />}

          {page === "calendar" && (
            <>
              <div className="page-heading"><div><div className="eyebrow">PERSONAL CALENDAR</div><h1>日历与任务</h1><p>创建和安排个人任务，所有变更保存在本机 SQLite。</p></div>
                <div className="calendar-page-actions"><span className="count-chip">{shownTasks.length} 条展示中的任务</span>
                  <button className="primary-button" type="button" onClick={() => {
                    if (!editorOpen && (editingId !== null || title.trim() !== "" || description.trim() !== "")) {
                      setEditorOpen(true);
                    } else {
                      openNewTask();
                    }
                  }}>{!editorOpen && (editingId !== null || title.trim() !== "" || description.trim() !== "") ? "继续编辑任务" : "+ 新建任务"}</button></div>
              </div>
              <div className={editorOpen ? "calendar-layout" : "calendar-layout editor-collapsed"}>
                <div className="calendar-column">
                  <section className="panel calendar-panel">
                    <div className="calendar-header">
                      <div className="calendar-heading"><h2>{viewHeading}</h2>
                        <p className="calendar-selection" role="status">当前选中：<strong>{formatCalendarSelection(selectedDate)}</strong>
                          {selectedDate === today && <span className="calendar-today-note"> · 今天</span>}
                        </p>
                      </div>
                      <div className="button-row calendar-nav">
                        <button className="icon-button" aria-label={prevLabel} onClick={()=>moveCalendar(-1)}>‹</button>
                        <button className="small-button" onClick={goToToday} aria-label="回到今天">回到今天</button>
                        <button className="icon-button" aria-label={nextLabel} onClick={()=>moveCalendar(1)}>›</button>
                      </div>
                    </div>
                    <div className="calendar-view-tabs" role="group" aria-label="切换日历视图">
                      {([["month","月"],["week","周"],["day","日"],["semester","学期"]] as const).map(([mode,label])=>
                        <button key={mode} className={calendarView===mode?"chip selected":"chip"}
                          aria-pressed={calendarView===mode} onClick={()=>chooseCalendarView(mode)}>
                          {label}视图
                        </button>)}
                    </div>
                    {calendarView==="month"?<>
                      <div className="weekday-row">{["一","二","三","四","五","六","日"].map(day=><span key={day}>{day}</span>)}</div>
                      <div className="calendar-grid">{calendar.map(day=>{
                        const hasTasks=shownTasks.some(task=>task.dueDate===day.key) || focusDays.has(day.key) ||
                          plannedBlocks.some(block=>block.day===day.key) ||
                          fixedEvents.some(event=>event.day===day.key &&
                            (event.source!=="canvas"||(event.visible&&!event.missing)));
                        return <button key={day.key} className={["calendar-day",
                            day.currentMonth?"":"muted-day",day.key===selectedDate?"selected-day":"",
                            day.key===today?"today-day":""].join(" ")}
                          onClick={()=>selectCalendarDate(day.key)} aria-label={day.key}
                          aria-pressed={day.key===selectedDate} aria-current={day.key===today?"date":undefined}>
                          <span>{day.day}</span>{day.key===today&&<small className="calendar-today-tag">今天</small>}{hasTasks&&<i className="day-dot"/>}
                        </button>;
                      })}</div>
                    </>:calendarView==="semester"?<CalendarSemester range={semester} selectedDay={selectedDate}
                      today={today} tasks={tasks} blocks={plannedBlocks} events={fixedEvents} sessions={sessions}
                      onChangeRange={changeSemesterRange} onReset={()=>changeSemesterRange(suggestedSemester(selectedDate))}
                      onOpenWeek={day=>{selectCalendarDate(day);setCalendarView("week");}}
                      onOpenDay={day=>{selectCalendarDate(day);setCalendarView("day");}}/>:
                    <CalendarAgenda view={calendarView} selectedDay={selectedDate}
                      today={today} tasks={tasks} blocks={plannedBlocks} events={fixedEvents} sessions={sessions}
                      onSelectDate={selectCalendarDate} onEditTask={editTask}
                      onMoveBlock={input=>window.desktop.planning.editBlock(input)} onReloadBlocks={refreshPlanning}
                      searchHit={searchHit?.kind==="calendar"?searchHit:undefined}/>}
                  </section>
                  <section className="panel planned-day-panel">
                    <div className="eyebrow">CONFIRMED STUDY SCHEDULE</div>
                    <h2>{formatDueDate(selectedDate)} · 学习时间块</h2>
                    <TaskSchedulePanel day={selectedDate} tasks={tasks} blocks={plannedBlocks} onChanged={refreshPlanning}/>
                    <p className="privacy-note">计划执行时间、任务截止日期和真实专注记录彼此独立。</p>
                    <div className="actual-focus-list">
                      <h3>{formatDueDate(selectedDate)} · 实际专注记录 ({selectedFocusSegments.length})</h3>
                      {selectedFocusSegments.length ? <ul className="planned-day-list">
                        {selectedFocusSegments.map(segment=><li key={segment.id}>
                          <span>{minuteString(segment.startMinute)} – {minuteString(segment.startMinute+segment.durationMinutes)}</span>
                          <strong>{segment.title}</strong>
                          <small>整段有效专注 {Math.floor(segment.elapsedSeconds/60)} 分钟 · {segment.completed ? "已完成" : "提前结束"}</small>
                        </li>)}
                      </ul> : <p className="empty-state">这一天没有新记录的实际专注。保存专注后会自动出现在这里。</p>}
                    </div>
                  </section>
                  <GoogleCalendarPanel day={selectedDate} openConnections={()=>setPage("connectors")}/>
                  <GoogleCalendarPanel provider="Outlook" day={selectedDate} openConnections={()=>setPage("connectors")}/>
                  <FixedCalendarPanel day={selectedDate} events={fixedEvents} studyBlocks={plannedBlocks} onChanged={refreshCalendar}/>
                  <section className="panel task-list-panel"><div className="panel-heading"><div><div className="eyebrow">MY TASKS</div><h2>{showHidden ? "隐藏的 Canvas 任务" : filter === "day" ? formatDueDate(selectedDate) : filter === "undated" ? "未安排日期" : "全部任务"}</h2></div><span className="muted-tag">{visibleTasks.length} 条</span></div>
                    <div className="filter-tabs">
                      <button className={!showHidden && filter === "day" ? "chip selected" : "chip"} onClick={() => { setShowHidden(false); setFilter("day"); }}>选中日期</button>
                      <button className={!showHidden && filter === "all" ? "chip selected" : "chip"} onClick={() => { setShowHidden(false); setFilter("all"); }}>全部</button>
                      <button className={!showHidden && filter === "undated" ? "chip selected" : "chip"} onClick={() => { setShowHidden(false); setFilter("undated"); }}>无日期</button>
                      <button className={showHidden ? "chip selected" : "chip"} onClick={() => setShowHidden(true)}>隐藏任务 ({hiddenTasks.length})</button>
                    </div>
                    {runtime==="connected"&&<TaskCSVPanel disabled={busy}
                      onImported={()=>{void refresh().catch(()=>{});setWorkbenchRefreshSignal(n=>n+1);}}/>}
                    {retentionNotice && <p className="retention-banner" role="status">{retentionNotice}</p>}
                    {expiringSoon > 0 && <p className="retention-warning" role="status">有 {expiringSoon} 条隐藏的 Canvas 任务将在 30 天内到期清理。可在「隐藏任务」中恢复。</p>}
                    {showHidden && <p className="privacy-note">隐藏的 Canvas 任务在本机数据库保留六个月，到期后自动清理。显示每条任务的预计清理日期；隐藏不会删除 Canvas 原始作业。</p>}
                    {visibleTasks.length ? <ul className="task-list">{visibleTasks.map((task) => <TaskRow key={task.id} task={task} busy={busy} onToggle={t=>void changeTaskStatus(t,t.completed?"todo":"completed")} onEdit={editTask} onRemove={(t) => void removeTask(t)} onRestore={(t) => void restoreCanvasTask(t)}
                      searched={searchHit?.kind==="tasks"&&searchHit.id===task.id} />)}</ul> : <p className="empty-state">{showHidden ? "没有隐藏的 Canvas 任务。" : "这里还没有任务。点击上方「+ 新建任务」创建一条。"}</p>}
                  </section>
                </div>
                {editorOpen && <section className="panel task-editor"><div className="task-editor-heading"><div><div className="eyebrow">TASK EDITOR</div><h2>{editingId ? "编辑任务" : "新建任务"}</h2></div>
                  <button className="small-button" type="button" onClick={() => setEditorOpen(false)}>收起面板</button></div>
                  <form onSubmit={(event) => void saveTask(event)}>
                    <label>任务名称<input required maxLength={120} autoComplete="off" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：完成项目报告" /></label>
                    <label>备注<textarea rows={4} maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="补充信息（可选）" /></label>
                    <label>{editedTask?.source?"个人截止日期":"截止日期"}<input type="date" value={dueDate} onChange={event=>{
                      setDueDate(event.target.value);if(!event.target.value){setDueTime("");setReminderMinutes([]);}
                    }}/></label>
                    {!editedTask?.source&&<label>截止时刻（可选，仅本机）
                      <input type="time" step={60} value={dueTime} disabled={!dueDate||busy}
                        onChange={event=>{setDueTime(event.target.value);if(!event.target.value)setReminderMinutes([]);}}/>
                    </label>}
                    {!editedTask?.source&&<TaskDeadlineReminders day={dueDate} minute={dueTime?parseMinute(dueTime)??undefined:undefined}
                      minutes={reminderMinutes} busy={busy} onChange={setReminderMinutes}/>}
                    {editedTask?.source?.officialDueAt&&<p className="privacy-note">{formatCanvasDeadline(editedTask.source.officialDueAt)}。编辑个人日期不会更改 Canvas 截止时间。</p>}
                    <label>优先级<select value={priority} onChange={(event) => setPriority(event.target.value as TaskPriority)}><option value="low">低</option><option value="normal">普通</option><option value="high">高</option></select></label>
                    <button className="primary-button full-width" disabled={busy || runtime !== "connected"} type="submit">{busy ? "保存中…" : editingId ? "保存修改" : "创建任务"}</button>
                    {editingId && <button className="secondary-button full-width" type="button" onClick={resetTaskForm}>取消编辑</button>}
                  </form>
                  {editingId&&runtime==="connected"&&tasks.some(task=>task.id===editingId&&task.visible)&&
                    <div key={editingId}>
                      {editedTask&&<label className="task-subtasks task-status-field">任务状态
                        <select value={taskStatus(editedTask)} disabled={busy}
                          onChange={event=>void changeTaskStatus(editedTask,event.target.value as TaskStatus)}>
                          {Object.entries(TASK_STATUS_LABELS).map(([value,label])=>
                            <option key={value} value={value}>{label}</option>)}
                        </select>
                        <small>变更即时保存。延期或取消不会改截止日，也不会自动移除已确认的学习时间。</small>
                      </label>}
                      <TaskDependencies taskId={editingId} tasks={tasks} disabled={busy} onChanged={refresh}/>
                      <TaskEstimate taskId={editingId} disabled={busy}/>
                      <TaskSubtasks taskId={editingId} disabled={busy}/>
                      <TaskAttachments taskId={editingId} disabled={busy}/>
                    </div>}
                  <p className="privacy-note">截止日期不等于学习执行时段；计划时间可在「学习规划」中安排。任务仅保存在此设备。</p>
                </section>}
              </div>
            </>
          )}

          {page === "focus" && (
            <div className="page-heading"><div><div className="eyebrow">FOCUS & REWARD</div><h1>专注与自律</h1><p>按自己的节奏执行计划，完成或提前结束后点击「记录」即可在本机日历查询实际学习时间。</p></div><span className="count-chip">{summary.points} 积分</span></div>
          )}
          {/* Keep the timer mounted while navigating between modules. */}
          <div className="focus-layout" hidden={page !== "focus"}><FocusTimer onSaved={refresh} tasks={tasks} />
            <div className="focus-side"><section className="panel"><div className="eyebrow">YOUR PROGRESS</div><h2>累计成绩</h2>
              <div className="focus-summary"><div><strong>{summary.completedSessions}</strong><span>完成场次</span></div><div><strong>{summary.totalMinutes}</strong><span>专注分钟</span></div><div><strong>{summary.points}</strong><span>已获积分</span></div></div>
            </section>
            <section className="panel"><div className="eyebrow">HISTORY</div><h2>最近记录</h2>
              <button className="small-button" type="button" disabled={focusExport.busy||sessions.length===0}
                onClick={()=>void exportFocusCSV()}>{focusExport.busy?"导出中…":"导出专注记录 CSV"}</button>
              {focusExport.message&&<p role="status">{focusExport.message}</p>}
              {sessions.length ? <ul className="history-list">{sessions.slice(0, 8).map((session) => <li key={session.id}>
                <div className="history-copy">
                  {renamingFocusId === session.id ? (
                    <form className="focus-rename-form" onSubmit={(event)=>void saveFocusTitle(event)}>
                      <label>修改专注标题<input required maxLength={120} value={renamingFocusTitle}
                        disabled={renameBusy} onChange={(event)=>setRenamingFocusTitle(event.target.value)} /></label>
                      <div className="button-row"><button type="submit" className="small-button"
                        disabled={renameBusy || renamingFocusTitle.trim().length===0}>保存名称</button>
                        <button type="button" className="small-button" disabled={renameBusy}
                          onClick={()=>setRenamingFocusId(null)}>取消</button></div>
                    </form>
                  ) : (
                    <>
                      <strong>{session.title}</strong>
                      <small>{session.completed ? "已完成" : "提前结束"} · 有效 {Math.floor(session.elapsedSeconds / 60)} 分钟</small>
                      <small>{new Date(session.startedAt).toLocaleString("zh-CN")} — {new Date(session.endedAt).toLocaleString("zh-CN")}</small>
                      {session.timeSource === "estimated" && <small>旧版记录：开始时间为估算，不展示为真实日历时段</small>}
                      <button className="small-button" type="button" onClick={()=>{
                        setRenamingFocusId(session.id);setRenamingFocusTitle(session.title);
                      }}>修改标题</button>
                    </>
                  )}
                </div><span>+{session.points}</span>
              </li>)}</ul> : <p className="empty-state">暂无专注记录。</p>}
            </section>
            <FocusInsightsPanel active={page==="focus"} refreshKey={summary.sessions}/>
            <FocusRewardsPanel active={page==="focus"} refreshKey={summary.sessions}/>
            </div>
          </div>

          {page === "knowledge" && <KnowledgeBase searchHit={searchHit?.kind==="knowledge"?searchHit:undefined}
            refreshSignal={knowledgeRefreshSignal} onTasksChanged={refresh}/>}
          {page === "ai" && <StudyPlanner onChanged={refreshPlanning} />}
          {page === "assistant" && <AIWorkspace onTaskCreated={task=>{
            setTasks(items=>[...items.filter(item=>item.id!==task.id),task]);
            setWorkbenchRefreshSignal(signal=>signal+1);
          }}/>}
          {page === "connectors" && <><CanvasConnector onTasksChanged={refresh} /><JAccountTimetablePanel /><GoogleCalendarPanel /><GoogleCalendarPanel provider="Outlook" /><NotionImportPanel onImported={()=>{
            void refresh().catch(()=>{});setKnowledgeRefreshSignal(n=>n+1);setWorkbenchRefreshSignal(n=>n+1);
          }}/></>}
          {page === "team" && <CloudWorkspace entry={teamTarget} onEntryConsumed={()=>setTeamTarget(null)} />}
          {page === "mail" && <CampusMail searchHit={searchHit?.kind==="mail"?searchHit:undefined} />}

          {!selectedModule.ready && (
            <div className="placeholder-panel"><span className="placeholder-icon">{selectedModule.icon}</span><div className="eyebrow">NEXT DEVELOPMENT SLICE</div><h1>{selectedModule.label}</h1><p>该模块属于 V0.1 开发范围，但本次工程切片尚未实现真实功能。这里不会使用模拟数据冒充已接入。</p><div className="placeholder-actions"><button className="primary-button" onClick={() => setPage("overview")}>返回工作台</button><button className="secondary-button" onClick={() => setPage("calendar")}>使用任务管理</button></div></div>
          )}
          <footer>Study Anchor · Local-first by design · 内部开发原型</footer>
        </div>
      </main>
    </div>
  );
}
