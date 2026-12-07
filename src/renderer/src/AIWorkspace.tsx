import AIProjectFolderPanel from "./AIProjectFolderPanel";
import { useEffect,useState,type FormEvent } from "react";
import {
  AI_DEFAULT_MODEL, AI_MODEL_DEFAULTS, AI_MAX_PROMPT_CHARS,
  type AIProvider,
  type AIAnswer, type AIPreview, type AIStatus,
} from "../../shared/ai-model";
import "./AIContextTasks.css";
import DailyRestControl from "./DailyRestControl";
import type {DailyRest} from "../../shared/planning-model";
import {localDateKey} from "./calendar";
import {dayOffset} from "../../shared/planning-model";
import type {GoalDraft,GoalMilestone} from "../../shared/ai-goal-model";
import AIContextTaskCandidate from "./AIContextTaskCandidate";
import { isActionableTask,type LocalTask } from "../../shared/local-model";
import type {KnowledgeDocument} from "../../shared/knowledge-model";
import type {SharedWorkspace} from "../../shared/cloud-model";
import {contextKey,eligibleForSingleContext,type ContextSource,type ContextAccepted,type ContextTaskCreateInput} from "../../shared/ai-project-context-model";
function projectSourceDate(source:ContextSource):string{
  if(source.externalTime){
    const {start,end,allDay}=source.externalTime;
    return allDay?`${start} 至 ${end}（全天，不含结束日）`:
      new Date(start).toLocaleString("zh-CN")+" 至 "+new Date(end).toLocaleString("zh-CN")+"（本机显示时间）";
  }
  if(!source.calendarTime)return source.date??"无日期";
  const minutes=(value:number)=>String(Math.floor(value/60)).padStart(2,"0")+":"+String(value%60).padStart(2,"0");
  return (source.date??"")+" · "+minutes(source.calendarTime.startMinute)+"–"+
    minutes(source.calendarTime.startMinute+source.calendarTime.durationMinutes)+"（本机时间）";
}

import type {AIProjectKnowledgeAccepted} from "../../shared/ai-project-knowledge-model";
import {eligibleAIPlanTasks,type AIPlanSuggestion} from "../../shared/ai-planning";
import type {AIProject,AIProjectSourceGrant,AIProjectActionGrant,AIProjectAuditEvent} from "../../shared/ai-project-model";

const empty:AIStatus={
  connected:false,running:false,provider:null,model:null,keySource:null,configurationWarning:null,usedToday:0,
  remainingToday:12,dailyRequestLimit:12,maxOutputTokens:512,lastRequestAt:null,
};
type Entry={id:number;question:string;answer:AIAnswer};
const projectAuditNames:Record<AIProjectAuditEvent["kind"],string>={
  "project.created":"创建项目","project.renamed":"修改项目资料","project.archived":"归档项目",
  "source.grant.updated":"更新资料授权","source.grant.revoked":"撤销资料授权",
  "action.grant.updated":"更新动作授权","source.access":"来源授权检查",
  "action.access":"动作授权检查","context.once":"仅本次分析授权",
};

function describeError(error:unknown):string{
  return error instanceof Error?error.message:"AI 服务未完成本次操作";
}

/** No automatic network calls: this page only asks on explicit confirmation. */
export default function AIWorkspace({onTaskCreated}:{onTaskCreated:(task:LocalTask)=>void}){
  const [status,setStatus]=useState<AIStatus>(empty);
  const [apiKey,setApiKey]=useState("");
  const [model,setModel]=useState(AI_DEFAULT_MODEL);
  const [provider,setProvider]=useState<AIProvider>("openai");
  const [endpoint,setEndpoint]=useState("");
  const [question,setQuestion]=useState("");
  const [preview,setPreview]=useState<AIPreview|null>(null);
  const [answers,setAnswers]=useState<Entry[]>([]);
  const [busy,setBusy]=useState(false);
  const [sending,setSending]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [tasks,setTasks]=useState<LocalTask[]>([]);
  const [knowledgeDocuments,setKnowledgeDocuments]=useState<KnowledgeDocument[]>([]);
  const [selectedKnowledgeIds,setSelectedKnowledgeIds]=useState<string[]>([]);
  const [knowledgeQuestion,setKnowledgeQuestion]=useState("");
  const [knowledgeAnswer,setKnowledgeAnswer]=useState<AIProjectKnowledgeAccepted|null>(null);
  const [contextSources,setContextSources]=useState<ContextSource[]>([]);
  const [contextSelected,setContextSelected]=useState<string[]>([]);
  const [contextQuestion,setContextQuestion]=useState("");
  const [includeTaskCandidates,setIncludeTaskCandidates]=useState(false);
  const [singleContext,setSingleContext]=useState(false);
  const [contextTeams,setContextTeams]=useState<SharedWorkspace[]>([]);
  const [contextTeamId,setContextTeamId]=useState("");
  const [contextAnswer,setContextAnswer]=useState<ContextAccepted|null>(null);
  const [projects,setProjects]=useState<AIProject[]>([]);
  const [activeProjectId,setActiveProjectId]=useState("");
  useEffect(()=>{setContextTeams([]);setContextTeamId("");},[activeProjectId]);
  const [projectGrants,setProjectGrants]=useState<AIProjectSourceGrant[]>([]);
  const [projectActions,setProjectActions]=useState<AIProjectActionGrant[]>([]);
  const [projectAudit,setProjectAudit]=useState<AIProjectAuditEvent[]>([]);
  const [newProjectName,setNewProjectName]=useState("");
  const [newProjectPurpose,setNewProjectPurpose]=useState("");
  const [editProjectName,setEditProjectName]=useState("");
  const [editProjectPurpose,setEditProjectPurpose]=useState("");
  const [grantDuration,setGrantDuration]=useState<"session"|"30m"|"1d"|"7d"|"30d"|"never">("7d");
  const [chosen,setChosen]=useState<string[]>([]);
  const [planMinutes,setPlanMinutes]=useState(45);
  const [planRest,setPlanRest]=useState<DailyRest|undefined>(undefined);
  const [planStart,setPlanStart]=useState(()=>new Date().toLocaleDateString("en-CA"));
  const [previewMode,setPreviewMode]=useState<"chat"|"plan"|"goal"|"knowledge"|"context">("chat");
  const [planDraft,setPlanDraft]=useState<AIPlanSuggestion[]|null>(null);
  const [planNames,setPlanNames]=useState<Record<string,string>>({});
  const [goal,setGoal]=useState("");
  const [goalDeadline,setGoalDeadline]=useState(()=>dayOffset(localDateKey(new Date()),21));
  const [goalHours,setGoalHours]=useState(5);
  const [goalDraft,setGoalDraft]=useState<GoalDraft|null>(null);
  const [goalReview,setGoalReview]=useState<(GoalMilestone&{selected:boolean})[]>([]);
  useEffect(()=>{
    if(preview&&previewMode==="goal")
      document.getElementById("ai-outbound-preview")?.scrollIntoView?.({block:"center"});
  },[preview,previewMode]);
  useEffect(()=>{
    if(goalDraft)document.getElementById("ai-goal-draft")?.scrollIntoView?.({block:"start"});
  },[goalDraft]);


  const activeProject=projects.find(item=>item.id===activeProjectId&&!item.archivedAt)??null;
  const planningAction=projectActions.find(item=>item.action==="planning.propose");
  const knowledgeAction=projectActions.find(item=>item.action==="knowledge.answer");
  const contextAction=projectActions.find(item=>item.action==="context.analyze");
  function newGrantTime():{expiresAt:string|null;lifetime?:"session"}{
    if(grantDuration==="session")return {expiresAt:null,lifetime:"session"};
    const duration=grantDuration==="30m"?30*60_000:grantDuration==="1d"?86_400_000:
      grantDuration==="7d"?7*86_400_000:
      grantDuration==="30d"?30*86_400_000:0;
    return {expiresAt:duration?new Date(Date.now()+duration).toISOString():null};
  }
  function grantTime(current?:{expiresAt:string|null;lifetime?:"session"}):{expiresAt:string|null;lifetime?:"session"}{
    if(!current)return newGrantTime();
    return {expiresAt:current.expiresAt,...(current.lifetime==="session"?{lifetime:"session" as const}:{})};
  }
  function grantTimeLabel(grant?:{expiresAt:string|null;lifetime?:"session"}):string{
    if(grant?.lifetime==="session")return "仅本次应用运行";
    if(grant?.expiresAt)return "授权到期："+new Date(grant.expiresAt).toLocaleString("zh-CN");
    return grant?"持续有效，直至撤销":"";
  }
  async function reloadProjectDetails(id:string):Promise<void>{
    const [grants,actions,audit]=await Promise.all([
      window.desktop.ai.projects.sourceGrants(id),
      window.desktop.ai.projects.actionGrants(id),
      window.desktop.ai.projects.audit(id),
    ]);
    if(id===activeProjectId){
      setProjectGrants(grants);setProjectActions(actions);setProjectAudit(audit);
    }
  }

  useEffect(()=>{
    let active=true;
    void window.desktop.ai.status().then(next=>{
      if(active){setStatus(next);if(next.model)setModel(next.model);
        if(next.provider)setProvider(next.provider);}
    }).catch(e=>{if(active)setError(describeError(e));});
    void window.desktop.tasks.list().then(value=>{if(active)setTasks(value);})
      .catch(e=>{if(active)setError(describeError(e));});
    void window.desktop.knowledge.documents().then(value=>{if(active)setKnowledgeDocuments(value);})
      .catch(e=>{if(active)setError(describeError(e));});
    void window.desktop.ai.projects.list().then(value=>{
      if(!active)return;
      setProjects(value);
      const first=value.find(item=>!item.archivedAt);
      if(first)setActiveProjectId(first.id);
    }).catch(e=>{if(active)setError(describeError(e));});
    return()=>{active=false;void window.desktop.ai.context.cancel().catch(()=>{});};
  },[]);

  useEffect(()=>{
    let active=true;
    if(!activeProjectId){
      setProjectGrants([]);setProjectActions([]);setProjectAudit([]);
      return()=>{active=false;};
    }
    const project=projects.find(item=>item.id===activeProjectId);
    if(project){setEditProjectName(project.name);setEditProjectPurpose(project.purpose);}
    void Promise.all([
      window.desktop.ai.projects.sourceGrants(activeProjectId),
      window.desktop.ai.projects.actionGrants(activeProjectId),
      window.desktop.ai.projects.audit(activeProjectId),
    ]).then(([grants,actions,audit])=>{
      if(active){setProjectGrants(grants);setProjectActions(actions);setProjectAudit(audit);}
    }).catch(e=>{if(active)setError(describeError(e));});
    return()=>{active=false;};
  },[activeProjectId,projects]);

  async function cancelActivePreview():Promise<void>{
    if(!preview)return;
    if(previewMode==="plan")await window.desktop.ai.planCancel();
    else if(previewMode==="goal")await window.desktop.ai.goal.cancel();
    else if(previewMode==="knowledge")await window.desktop.ai.knowledge.cancel();
    else if(previewMode==="context")await window.desktop.ai.context.cancel();
    else setStatus(await window.desktop.ai.cancel());
    setPreview(null);
  }

  async function createProject(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(busy||sending)return;
    setBusy(true);setError("");setNotice("");
    try{
      await cancelActivePreview();
      const created=await window.desktop.ai.projects.create({
        name:newProjectName,purpose:newProjectPurpose,
      });
      const next=await window.desktop.ai.projects.list();
      setProjects(next);setActiveProjectId(created.id);
      setNewProjectName("");setNewProjectPurpose("");
      setChosen([]);setSelectedKnowledgeIds([]);setContextSelected([]);setContextAnswer(null);setContextSources([]);setContextQuestion("");setIncludeTaskCandidates(false);setSingleContext(false);setPlanDraft(null);setKnowledgeAnswer(null);setPreview(null);
      setNotice("已创建仅保存在本机的 AI 项目空间。项目没有自动读取任何资料。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function saveProject():Promise<void>{
    if(!activeProject||busy||sending)return;
    setBusy(true);setError("");setNotice("");
    try{
      const saved=await window.desktop.ai.projects.rename({
        id:activeProject.id,name:editProjectName,purpose:editProjectPurpose,
      });
      setProjects(items=>items.map(item=>item.id===saved.id?saved:item));
      setNotice("项目名称和用途已保存。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function archiveProject():Promise<void>{
    if(!activeProject||busy||sending)return;
    if(!window.confirm("归档此 AI 项目？所有资料读取、模型服务端点发送和动作授权将立即撤销。审计记录会保留；不会删除原始任务。"))return;
    setBusy(true);setError("");setNotice("");
    try{
      await cancelActivePreview();
      await window.desktop.ai.projects.archive(activeProject.id);
      const next=await window.desktop.ai.projects.list();
      setProjects(next);setActiveProjectId(next.find(item=>!item.archivedAt)?.id??"");
      setChosen([]);setSelectedKnowledgeIds([]);setContextSelected([]);setContextAnswer(null);setContextSources([]);setContextQuestion("");setIncludeTaskCandidates(false);setSingleContext(false);setPlanDraft(null);setKnowledgeAnswer(null);setPreview(null);
      setNotice("项目已归档，所有项目授权已撤销；原始任务和日历数据未删除。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function switchProject(id:string):Promise<void>{
    if(id===activeProjectId||busy||sending)return;
    try{await cancelActivePreview();await window.desktop.ai.context.cancel();await window.desktop.ai.goal.cancel();}catch(e){setError(describeError(e));return;}
    setGoalDraft(null);setGoalReview([]);setPlanDraft(null);setPlanRest(undefined);setChosen([]);setSelectedKnowledgeIds([]);setContextSelected([]);setContextAnswer(null);setContextSources([]);setContextQuestion("");setIncludeTaskCandidates(false);setSingleContext(false);setKnowledgeAnswer(null);
    setActiveProjectId(id);
  }

  async function setTaskPermission(taskId:string,permission:"local"|"remote",enabled:boolean):Promise<void>{
    if(!activeProject||busy||sending)return;
    setBusy(true);setError("");setNotice("");
    try{
      const current=projectGrants.find(item=>item.sourceType==="task"&&item.sourceId===taskId);
      const currentStillActive=!!current&&current.revokedAt===null&&
        (!current.expiresAt||Date.parse(current.expiresAt)>Date.now());
      const canReadLocal=permission==="local"?enabled:currentStillActive&&!!current?.canReadLocal;
      // Re-authorizing local access never silently restores an expired/revoked
      // cloud-transfer consent. That permission needs its own fresh click.
      const canSendRemote=permission==="remote"?enabled&&canReadLocal:
        (enabled&&currentStillActive?!!current?.canSendRemote:false);
      if(!canReadLocal&&!canSendRemote){
        await window.desktop.ai.projects.revokeSourceGrant({
          projectId:activeProject.id,sourceType:"task",sourceId:taskId,
        });
        setChosen(items=>items.filter(id=>id!==taskId));
      }else{
        await window.desktop.ai.projects.setSourceGrant({
          projectId:activeProject.id,sourceType:"task",sourceId:taskId,
          canReadLocal,canSendRemote,
          // Editing one permission must not silently extend another active grant.
          ...grantTime(currentStillActive?current:undefined),
        });
        if(!canSendRemote)setChosen(items=>items.filter(id=>id!==taskId));
      }
      if(preview&&previewMode==="plan")await cancelActivePreview();
      await reloadProjectDetails(activeProject.id);
      setNotice("项目资料授权已更新。读取权限与模型端点发送权限彼此独立；已有规划预览已取消，需要重新审查。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function refreshKnowledgeDocuments():Promise<void>{
    setBusy(true);setError("");
    try{
      const items=await window.desktop.knowledge.documents();
      setKnowledgeDocuments(items);
      setSelectedKnowledgeIds(current=>current.filter(id=>items.some(doc=>doc.id===id)));
      setKnowledgeAnswer(current=>current&&current.citations.some(citation=>{
        const document=items.find(item=>item.id===citation.documentId);
        return !document||document.revision!==citation.documentRevision;
      })?null:current);
      setNotice("已刷新本机知识库文档清单；没有读取或发送任何文档内容。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function setKnowledgePermission(documentId:string,permission:"local"|"remote",enabled:boolean):Promise<void>{
    if(!activeProject||busy||sending)return;
    setBusy(true);setError("");setNotice("");
    try{
      const current=projectGrants.find(item=>
        item.sourceType==="knowledge-document"&&item.sourceId===documentId);
      const currentStillActive=!!current&&current.revokedAt===null&&
        (!current.expiresAt||Date.parse(current.expiresAt)>Date.now());
      const canReadLocal=permission==="local"?enabled:currentStillActive&&!!current?.canReadLocal;
      const canSendRemote=permission==="remote"?enabled&&canReadLocal:
        (enabled&&currentStillActive?!!current?.canSendRemote:false);
      if(!canReadLocal&&!canSendRemote){
        await window.desktop.ai.projects.revokeSourceGrant({
          projectId:activeProject.id,sourceType:"knowledge-document",sourceId:documentId,
        });
        setSelectedKnowledgeIds(items=>items.filter(id=>id!==documentId));
      }else{
        await window.desktop.ai.projects.setSourceGrant({
          projectId:activeProject.id,sourceType:"knowledge-document",sourceId:documentId,
          canReadLocal,canSendRemote,
          ...grantTime(currentStillActive?current:undefined),
        });
        if(!canSendRemote)setSelectedKnowledgeIds(items=>items.filter(id=>id!==documentId));
      }
      if(preview&&previewMode==="knowledge")await cancelActivePreview();
      await reloadProjectDetails(activeProject.id);
      setKnowledgeAnswer(null);
      setNotice("知识库文档授权已更新。读取权限与模型服务端点发送权限分别控制；已有问答预览已取消，需要重新审查。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function setKnowledgeAction(enabled:boolean):Promise<void>{
    if(!activeProject||busy||sending)return;
    setBusy(true);setError("");setNotice("");
    try{
      await window.desktop.ai.projects.setActionGrant({
        projectId:activeProject.id,action:"knowledge.answer",
        enabled,...(enabled?newGrantTime():{expiresAt:null}),
      });
      if(preview&&previewMode==="knowledge")await cancelActivePreview();
      await reloadProjectDetails(activeProject.id);
      if(!enabled)setKnowledgeAnswer(null);
      setNotice(enabled?"已允许此项目执行有来源引用的知识问答。":"已撤销此项目的知识问答动作权限。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function prepareKnowledge(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(busy||sending||preview)return;
    setBusy(true);setError("");setNotice("");setKnowledgeAnswer(null);
    try{
      if(!activeProjectId)throw Error("请先创建或选择一个 AI 项目空间");
      if(selectedKnowledgeIds.length<1||selectedKnowledgeIds.length>5)
        throw Error("本次知识问答请选择 1–5 份已授权文档");
      if(!knowledgeAction?.enabled)throw Error("请先单独允许此项目进行知识问答");
      const grants=new Map(projectGrants.map(item=>[item.sourceType+":"+item.sourceId,item]));
      if(selectedKnowledgeIds.some(id=>{
        const grant=grants.get("knowledge-document:"+id);
        return !grant?.canReadLocal||!grant.canSendRemote||grant.revokedAt!==null||
          (!!grant.expiresAt&&Date.parse(grant.expiresAt)<=Date.now());
      }))throw Error("所选文档必须分别授予本机读取和模型服务端点发送权限");
      const next=await window.desktop.ai.knowledge.prepare({
        projectId:activeProjectId,documentIds:selectedKnowledgeIds,question:knowledgeQuestion,
      });
      setPreview(next);setPreviewMode("knowledge");
      void reloadProjectDetails(activeProjectId).catch(e=>setError(describeError(e)));
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  function contextGrant(source:ContextSource){
    return projectGrants.find(g=>g.sourceType===source.sourceType&&g.sourceId===source.sourceId&&
      !g.revokedAt&&(!g.expiresAt||Date.parse(g.expiresAt)>Date.now()));
  }
  async function refreshContext(external=false,team:string|null=null):Promise<void>{
    if(busy||sending||preview)return;
    setBusy(true);setError("");setNotice("");setContextAnswer(null);setContextSelected([]);
    try{
      const sources=await window.desktop.ai.context.catalog(external,team);
      setContextSources(sources);
      if(external&&!sources.some(x=>x.sourceType==="external-calendar-block"))
        setNotice("没有可用的外部日历时段。请先在日历页连接并同步；这里不会自动联网。");
      else if(team&&!sources.some(x=>x.sourceType==="team-task-window"))
        setNotice("该小组没有当前账号作为主负责人的任务，或已失去访问权。");
    }
    catch(e){setContextSources([]);setError(describeError(e));}
    finally{setBusy(false);}
  }
  async function listContextTeams():Promise<void>{
    if(busy||sending||preview||!singleContext)return;
    setBusy(true);setError("");setNotice("");setContextTeamId("");setContextSelected([]);
    setContextSources(rows=>rows.filter(x=>x.sourceType!=="team-task-window"));
    try{
      await window.desktop.ai.context.cancel();
      const teams=await window.desktop.cloud.workspaces();
      setContextTeams(teams);
      if(!teams.length)setNotice("当前云账号没有可访问的小组。");
    }catch(e){setContextTeams([]);setError(describeError(e));}
    finally{setBusy(false);}
  }
  async function changeContextGrant(source:ContextSource,permission:"local"|"remote",enabled:boolean):Promise<void>{
    if(!activeProject||busy||sending||preview||
      source.sourceType==="external-calendar-block"||source.sourceType==="team-task-window")return;
    setBusy(true);setError("");setContextAnswer(null);
    try{
      await window.desktop.ai.context.cancel();
      const current=contextGrant(source);
      const local=permission==="local"?enabled:!!current?.canReadLocal;
      const remote=local&&(permission==="remote"?enabled:!!current?.canSendRemote);
      const key={projectId:activeProject.id,sourceType:source.sourceType,sourceId:source.sourceId};
      if(!local)await window.desktop.ai.projects.revokeSourceGrant(key);
      else await window.desktop.ai.projects.setSourceGrant({...key,canReadLocal:local,
        canSendRemote:remote,...grantTime(current)});
      if(!remote)setContextSelected(old=>old.filter(id=>id!==contextKey(source)));
      await reloadProjectDetails(activeProject.id);
    }catch(e){setError(describeError(e));}finally{setBusy(false);}
  }
  async function changeContextAction(enabled:boolean):Promise<void>{
    if(!activeProject||busy||sending||preview)return;
    setBusy(true);setError("");setContextAnswer(null);
    try{
      await window.desktop.ai.context.cancel();
      await window.desktop.ai.projects.setActionGrant({projectId:activeProject.id,action:"context.analyze",
        enabled,...(enabled?newGrantTime():{expiresAt:null})});
      await reloadProjectDetails(activeProject.id);
    }catch(e){setError(describeError(e));}finally{setBusy(false);}
  }
  async function prepareContext(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(!activeProject||busy||sending||preview)return;
    setBusy(true);setError("");setContextAnswer(null);
    try{
      const sources=contextSources.filter(s=>contextSelected.includes(contextKey(s)))
        .map(s=>({sourceType:s.sourceType,sourceId:s.sourceId}));
      const next=await window.desktop.ai.context.prepare({projectId:activeProject.id,sources,question:contextQuestion,
        ...(singleContext?{singleRequest:true}:{includeTaskCandidates})});
      setPreview(next);setPreviewMode("context");
    }catch(e){setError(describeError(e));}finally{setBusy(false);}
  }

  async function createContextTask(input:ContextTaskCreateInput):Promise<LocalTask|null>{
    if(busy||sending||preview||activeProjectId!==input.projectId)throw Error("请打开对应的项目分析结果后重试。");
    setBusy(true);setNotice("");
    try{
      const task=await window.desktop.ai.context.createTask(input);
      if(!task)return null;
      onTaskCreated(task);
      setTasks(items=>[...items,task]);
      setContextSources(items=>[...items,{sourceType:"task",sourceId:task.id,title:task.title,
        date:task.dueDate,priority:task.priority}]);
      return task;
    }finally{setBusy(false);}
  }

  async function setPlanningPermission(enabled:boolean):Promise<void>{
    if(!activeProject||busy||sending)return;
    setBusy(true);setError("");setNotice("");
    try{
      await window.desktop.ai.projects.setActionGrant({
        projectId:activeProject.id,action:"planning.propose",
        enabled,...(enabled?newGrantTime():{expiresAt:null}),
      });
      if(preview&&(previewMode==="plan"||previewMode==="goal"))await cancelActivePreview();
      await reloadProjectDetails(activeProject.id);
      if(!enabled){await window.desktop.ai.goal.cancel();setGoalDraft(null);setGoalReview([]);setChosen([]);setPlanDraft(null);}
      setNotice(enabled?"已允许此项目生成待审查的学习计划草稿。":"已撤销此项目生成学习计划草稿的权限。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function connect(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(busy||sending)return;
    setBusy(true);setError("");setNotice("");
    try{
      const next=await window.desktop.ai.connect({
        apiKey,model,provider,endpoint:provider==="compatible"?endpoint:null,
      });
      setStatus(next);
      setPreview(null);setGoalDraft(null);setGoalReview([]);
      setNotice("API Key 已加密保存在此设备，并优先于环境变量。尚未发起付费测试请求，密钥可用性将在首次确认提问时验证。");
    }catch(e){setError(describeError(e));}
    finally{setApiKey("");setBusy(false);}
  }

  async function disconnect():Promise<void>{
    if(!window.confirm("删除此设备加密保存的 API Key？如果 OPENAI_API_KEY 环境变量已设置，删除后会自动切换使用它；否则 AI 将断开。这不会撤销服务商中的 Key。"))return;
    if(busy||sending)return;
    setBusy(true);setError("");
    try{
      const next=await window.desktop.ai.disconnect();
      setStatus(next);
      setPreview(null);setQuestion("");setAnswers([]);setPlanDraft(null);setGoalDraft(null);setGoalReview([]);
      setNotice(next.keySource==="environment"
        ?"本机加密 Key 已清除，当前已切换为 OPENAI_API_KEY 环境变量。每日请求次数不会重置。"
        :"本机加密 Key 已清除，AI 已断开。每日请求次数不会重置。");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function prepare(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(busy||sending||preview)return;
    setBusy(true);setError("");setNotice("");
    try{
      setPreview(await window.desktop.ai.prepare(question));
      setPreviewMode("chat");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function preparePlan():Promise<void>{
    if(busy||sending||preview)return;
    setBusy(true);setError("");setNotice("");setPlanDraft(null);
    try{
      if(!activeProjectId)throw Error("请先创建或选择一个 AI 项目空间");
      const latest=await window.desktop.tasks.list();
      setTasks(latest);
      const eligible=eligibleAIPlanTasks(latest,chosen);
      const grants=new Map(projectGrants.map(item=>[item.sourceId,item]));
      if(eligible.some(task=>!grants.get(task.id)?.canReadLocal||
        !grants.get(task.id)?.canSendRemote))
        throw Error("本次所选任务必须分别授予项目本地读取和模型服务端点发送权限");
      if(!projectActions.find(item=>item.action==="planning.propose"&&item.enabled))
        throw Error("请先单独允许此项目生成学习时间草稿");
      const next=await window.desktop.ai.planPrepare({
        projectId:activeProjectId,taskIds:chosen,
        settings:{startDate:planStart,days:7,dailyStart:"18:00",
          dailyEnd:"21:00",minutesPerTask:planMinutes,...(planRest?{dailyRest:planRest}:{})},
      });
      setPlanNames(Object.fromEntries(eligible.map(t=>[t.id,t.title])));
      setPreview(next);setPreviewMode("plan");
      void reloadProjectDetails(activeProjectId).catch(e=>setError(describeError(e)));
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function prepareGoal(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(busy||sending||preview||!activeProjectId)return;
    setBusy(true);setError("");setNotice("");
    try{
      const next=await window.desktop.ai.goal.prepare({
        projectId:activeProjectId,goal,deadline:goalDeadline,weeklyHours:goalHours,
      });
      setGoalDraft(null);setGoalReview([]);
      setPreview(next);setPreviewMode("goal");
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  function patchGoal(id:string,patch:Partial<GoalMilestone&{selected:boolean}>):void{
    setGoalReview(rows=>rows.map(row=>row.id===id?{...row,...patch}:row));
  }

  async function saveGoal(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(busy||sending||preview||!goalDraft||goalDraft.projectId!==activeProjectId)return;
    const items=goalReview.filter(m=>m.selected).map(({id,title,dueDate})=>({id,title,dueDate}));
    if(!items.length)return;
    setBusy(true);setError("");setNotice("");
    try{
      const batch=await window.desktop.ai.goal.apply({draftId:goalDraft.id,items});
      setGoalDraft(null);setGoalReview([]);
      for(const task of batch)onTaskCreated(task);
      setNotice(`已将 ${batch.length} 个阶段加入个人待办。可去「学习规划」另行选择时间，不会覆盖已确认安排。`);
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function discardGoal():Promise<void>{
    if(busy||sending||preview)return;
    setBusy(true);setError("");
    try{await window.desktop.ai.goal.cancel();setGoalDraft(null);setGoalReview([]);}
    catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function discard():Promise<void>{
    if(sending)return;
    setBusy(true);
    try{await cancelActivePreview();
    }catch(e){setError(describeError(e));}
    finally{setBusy(false);}
  }

  async function confirm():Promise<void>{
    if(!preview||busy||sending)return;
    const accepted=preview;
    setSending(true);setError("");setNotice("");
    try{
      if(previewMode==="plan"){
        const acceptedPlan=await window.desktop.ai.planConfirm(accepted.approvalId);
        const result:AIPlanSuggestion[]=acceptedPlan.proposal.blocks.map(block=>{
          const hour=String(Math.floor(block.startMinute/60)).padStart(2,"0");
          const minute=String(block.startMinute%60).padStart(2,"0");
          return {taskId:block.taskId,day:block.day,start:hour+":"+minute,
            minutes:block.durationMinutes,reason:block.rationale};
        });
        setPlanDraft(result);
        setNotice("项目授权已在发送前复核；AI 草稿已通过主进程时间窗、截止日期和冲突校验，尚未应用到正式日历。");
      }else if(previewMode==="goal"){
        const result=await window.desktop.ai.goal.confirm(accepted.approvalId);
        setGoalDraft(result);setGoalReview(result.milestones.map(m=>({...m,selected:true})));
        setNotice("里程碑建议已就绪。可编辑或取消勾选；尚未创建待办。");
      }else if(previewMode==="knowledge"){
        const result=await window.desktop.ai.knowledge.confirm(accepted.approvalId);
        setKnowledgeAnswer(result);
        setKnowledgeQuestion("");
        setNotice(result.status==="answered"
          ?"已完成项目知识问答。引用已绑定到本机知识库的当前文档版本；回答不会自动写回知识库。"
          :"所选资料中没有足够证据回答此问题；没有生成无来源结论。");
      }else if(previewMode==="context"){
        setContextAnswer(await window.desktop.ai.context.confirm(accepted.approvalId));
        setNotice("联合分析已完成，未修改任务、日历或邮件。");
      }else{
        const answer=await window.desktop.ai.confirm(accepted.approvalId);
        setAnswers(items=>[...items,{id:Date.now(),question:accepted.prompt,answer}].slice(-12));
        setQuestion("");
        setNotice("已收到本次单轮回答。回答未自动写入日历、任务、知识库或邮件。");
      }
    }catch(e){setError(describeError(e));}
    finally{
      setPreview(null);setSending(false);
      if((previewMode==="plan"||previewMode==="goal"||previewMode==="knowledge"||previewMode==="context")&&activeProjectId)
        void reloadProjectDetails(activeProjectId).catch(e=>setError(describeError(e)));
      void window.desktop.ai.status().then(setStatus).catch(()=>{});
    }
  }

  async function cancelRequest():Promise<void>{
    try{
      if(previewMode==="plan"){
        await window.desktop.ai.planCancel();
        setStatus(await window.desktop.ai.status());
      }else if(previewMode==="goal"){
        await window.desktop.ai.goal.cancel();
        setStatus(await window.desktop.ai.status());
      }else if(previewMode==="knowledge"){
        await window.desktop.ai.knowledge.cancel();
        setStatus(await window.desktop.ai.status());
      }else if(previewMode==="context"){
        await window.desktop.ai.context.cancel();
        setStatus(await window.desktop.ai.status());
      }else setStatus(await window.desktop.ai.cancel());
      setPreview(null);setNotice("已尝试中止当前 AI 请求。服务商可能仍已处理或计费，请在平台核对用量；不会自动重试。");
    }catch(e){setError(describeError(e));}
  }

  return <section className="ai-page">
    <div className="page-heading">
      <div><div className="eyebrow">EXPLICIT AI PROVIDER</div>
        <h1>AI 学习助手 · 单轮问答</h1>
        <p>自行配置 AI 服务商与个人 API Key，预览并确认后才发送单次请求</p>
      </div>
      <span className="count-chip" role="status">{sending?"请求处理中":status.connected
        ?status.keySource==="environment"?"使用环境变量 API Key":"使用本机加密 API Key"
        :"尚未连接"}</span>
    </div>
    <div className="connector-warning" role="note">
      <strong>付费与隐私告知</strong>
      每次确认后，你输入的问题将通过 HTTPS 发送给当前选择的 AI 服务商，并可能按该服务商的计价产生费用。
      每日最多 {status.dailyRequestLimit} 次请求、每次最多 {status.maxOutputTokens} 个输出 token；
      这是软件端限额，<strong>不是费用金额上限</strong>，其他设备和平台用量不受此限额控制。
      API 请求指定不保存响应供模型会话使用，但服务商仍会依其 API 数据处理政策处理请求。
      普通提问不会自动读取个人数据；项目规划必须先在本机项目空间逐项授权个人任务读取，再单独允许向模型服务端点发送。主进程会在付费请求前复核授权并完整展示实际提示词，只发送所选个人任务的标题、截止日、优先级和标识，不发送描述、Canvas 链接、邮箱或知识库。模型不能调用工具或写入日历。
      请勿在聊天或 GitHub 中分享 API Key。
    </div>
    {error&&<div className="error-banner" role="alert"><span>{error}</span>
      <button onClick={()=>setError("")}>关闭</button></div>}
    {notice&&<div className="connector-notice" role="status">{notice}</div>}
    {status.configurationWarning==="invalid_environment_key"&&<div className="error-banner" role="alert">
      检测到环境变量 OPENAI_API_KEY，但格式无效。请检查变量值，或在下方手动输入有效的个人项目 Key。
    </div>}
    <div className="ai-layout">
      <section className="panel ai-model-panel">
        <div className="eyebrow">PERSONAL KEY / ENVIRONMENT</div>
        <h2>模型连接</h2>
        {status.connected&&<div className="ai-connection">
          <p>服务商：{status.provider==="openai"?"OpenAI":status.provider==="anthropic"?"Anthropic Claude":
            status.provider==="gemini"?"Google Gemini":status.provider==="deepseek"?"DeepSeek":"OpenAI-compatible 第三方接口"}</p>
          <p>已设置模型：<strong>{status.model}</strong></p>
          <p>Key 来源：<strong>{status.keySource==="environment"?"环境变量 OPENAI_API_KEY":"本机系统凭据加密存储"}</strong></p>
          {status.keySource==="environment"&&<p className="privacy-note">
            环境变量仅由 Electron 主进程读取，不会保存到应用凭据库或暴露给页面。
            如需停用，请在操作系统中移除该变量并重启应用。
          </p>}
          {status.keySource==="saved"&&<p className="privacy-note">
            本机保存的 Key 优先于环境变量。删除它后，如环境变量存在会自动切换使用环境变量。
          </p>}
          <p>当前 UTC 日请求：<strong>{status.usedToday}/{status.dailyRequestLimit}</strong></p>
          <p>剩余请求：<strong>{status.remainingToday}</strong></p>
          <p className="privacy-note">已配置不代表密钥或模型一定有效；第一次明确确认提问才会连接服务商。</p>
          {status.keySource==="saved"&&<button className="secondary-button" disabled={busy||sending}
            onClick={()=>void disconnect()}>删除本机保存的 Key</button>}
        </div>}
        <form className="ai-config-form" onSubmit={event=>void connect(event)}>
          <label>API 服务商
            <select value={provider} disabled={busy||sending} onChange={event=>{
              const next=event.target.value as AIProvider;
              setProvider(next);
              if(next!=="compatible")setModel(AI_MODEL_DEFAULTS[next]);
              else setModel("");
            }}>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic Claude</option>
              <option value="gemini">Google Gemini</option>
              <option value="deepseek">DeepSeek</option>
              <option value="compatible">其他 OpenAI-compatible API</option>
            </select>
          </label>
          {provider==="compatible"&&<label>可信服务商的 HTTPS Chat Completions 完整地址
            <input value={endpoint} required maxLength={300} autoComplete="off"
              placeholder="https://api.example.com/v1/chat/completions"
              onChange={event=>setEndpoint(event.target.value)}/>
          </label>}
          <label>模型 ID（以你的服务商账号可调用的型号为准）
            <input value={model} required maxLength={68} autoComplete="off"
              onChange={event=>setModel(event.target.value)} placeholder="模型的完整 ID"/>
          </label>
          <label>手动输入个人项目 API Key（保存到本机安全凭据库）
            <input value={apiKey} required type="password" autoComplete="off"
              placeholder="sk-…" onChange={event=>setApiKey(event.target.value)}/>
          </label>
          <button type="submit" className="primary-button" disabled={busy||sending}>
            {status.connected?(status.keySource==="environment"?"保存并切换到手动 Key":"替换本地模型配置与 Key"):"加密保存配置（不进行付费测试）"}
          </button>
          <p className="privacy-note">
            OpenAI、Anthropic、Gemini、DeepSeek 使用厂商官方 API，其他服务商需提供兼容 Chat Completions 的 HTTPS 接口，
            不能保证任何专有 API Key 直接通用。确认调用前请审核实际服务商及提示词；
            第三方服务商的数据处理、计费规则由你选择的服务商决定。
            手动输入会使用系统凭据加密；如果安全加密不可用，会拒绝保存，不退回明文存储。
            也可用 <code>OPENAI_API_KEY</code>、<code>ANTHROPIC_API_KEY</code>、
            <code>GEMINI_API_KEY</code>、<code>DEEPSEEK_API_KEY</code>，或为其他兼容接口设置
            <code>STUDY_ANCHOR_AI_PROVIDER</code>、<code>STUDY_ANCHOR_AI_MODEL</code>、
            <code>STUDY_ANCHOR_AI_ENDPOINT</code>、<code>STUDY_ANCHOR_AI_API_KEY</code>。
            本机加密 Key 优先；删除本机 Key 后才会回退到环境变量。环境变量不写入应用数据库或凭据文件。
            兼容接口要求公网 HTTPS URL，不允许本地或内网地址。
          </p>
        </form>
      </section>

      <section className="panel ai-chat">
        <div className="eyebrow">APPROVED SINGLE REQUEST</div>
        <h2>单轮提问</h2>
        <p className="privacy-note">对话仅在当前页面内存中展示，关闭页面不会保留聊天记录；每次只发送本次明确确认的问题，不包含此前对话或其他模块数据。</p>
        {answers.length>0&&<div className="ai-answer-list">{answers.map(item=>
          <article className="ai-answer" key={item.id}>
            <div className="eyebrow">YOU ASKED</div><p>{item.question}</p>
            <div className="eyebrow">MODEL ANSWER · {item.answer.model}</div>
            <div className="ai-answer-text">{item.answer.text}</div>
            <small>输入 token：{item.answer.usage.inputTokens??"未提供"} · 输出 token：{item.answer.usage.outputTokens??"未提供"}</small>
          </article>
        )}</div>}
        {preview ? <div className="ai-preview" id="ai-outbound-preview" role="region" aria-label="付费 AI 请求确认">
          <strong className="review-stage-label">待确认 · 发送前最后核对</strong>
          <p>将向 <strong>{preview.endpointLabel}</strong>（{preview.provider}）发送以下文字，模型为 <strong>{preview.model}</strong>：</p>
          <div className="ai-question-preview">{preview.prompt}</div>
          <p className="privacy-note">单次输出最多 {preview.maxOutputTokens} token；确认有效至 {new Date(preview.expiresAt).toLocaleString("zh-CN")}。
            一次性确认后不能自动重试，可能产生计费。</p>
          <div className="button-row">
            <button className="primary-button" disabled={sending||busy}
              onClick={()=>void confirm()}>{sending?"正在请求…":"确认发送至所选 AI 服务商"}</button>
            <button className="secondary-button" disabled={sending||busy}
              onClick={()=>void discard()}>取消，继续编辑</button>
          </div>
        </div> : <form className="ai-config-form" onSubmit={event=>void prepare(event)}>
          <label>你要提交的具体问题
            <textarea rows={7} value={question} required maxLength={AI_MAX_PROMPT_CHARS}
              placeholder="例如：解释为什么导数可以表示瞬时变化率，并给一个直观例子。"
              onChange={event=>setQuestion(event.target.value)}/>
          </label>
          <div className="ai-char-count">{question.length}/{AI_MAX_PROMPT_CHARS} 字符</div>
          <button className="primary-button" type="submit"
            disabled={busy||sending||!status.connected||status.remainingToday===0}>
            预览外发内容（不产生 API 请求）
          </button>
        </form>}
        {sending&&<button className="secondary-button"
          onClick={()=>void cancelRequest()}>尝试中止当前请求（可能仍产生费用）</button>}
      </section>
    </div>
    <section className="panel ai-draft-panel">
      <div className="eyebrow">LOCAL AI PROJECTS · EXPLICIT PERMISSIONS</div>
      <h2>AI 项目空间与权限</h2>
      <p className="privacy-note">
        项目及授权记录仅保存在此设备，不会自动同步到团队空间。当前支持个人任务、已同步 Canvas 作业、本机知识库文档、逐封邮件头和单独授权的按需 IMAP 正文；正文不缓存、不读取附件；正文自身可能包含个人信息，必须检查完整 Prompt 后再确认。也可单独选择本机文件夹进行预览；文件夹授权与模型外发权限完全分开。项目权限不会自动赋予 AI 写入、发信或使用外部工具的能力。
      </p>
      {projects.some(item=>!item.archivedAt)&&<div className="ai-config-form">
        <label>当前 AI 项目
          <select value={activeProjectId} disabled={busy||sending}
            onChange={event=>void switchProject(event.target.value)}>
            {projects.filter(item=>!item.archivedAt).map(item=>
              <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {activeProject&&<>
          <label>项目名称
            <input value={editProjectName} maxLength={80} disabled={busy||sending}
              onChange={event=>setEditProjectName(event.target.value)}/>
          </label>
          <label>项目目的
            <textarea rows={2} value={editProjectPurpose} maxLength={300} disabled={busy||sending}
              onChange={event=>setEditProjectPurpose(event.target.value)}/>
          </label>
          <div className="button-row">
            <button className="secondary-button" disabled={busy||sending}
              onClick={()=>void saveProject()}>保存项目资料</button>
            <button className="secondary-button" disabled={busy||sending}
              onClick={()=>void archiveProject()}>归档并撤销全部授权</button>
          </div>
          <AIProjectFolderPanel key={activeProject.id} projectId={activeProject.id}/>
          <label>新授权默认有效期
            <select value={grantDuration} disabled={busy||sending}
              onChange={event=>setGrantDuration(event.target.value as typeof grantDuration)}>
              <option value="session">仅本次应用运行（退出后失效）</option>
              <option value="30m">30 分钟</option>
              <option value="1d">1 天</option>
              <option value="7d">7 天</option>
              <option value="30d">30 天</option>
              <option value="never">持续有效，直到手动撤销</option>
            </select>
          </label>
          <p className="privacy-note">有效期只用于新授权，不会延长已有授权。应用运行期间的授权仅存在于内存；退出或重启即失效。每次发送给模型仍需预览并确认。</p>
          <div className="planner-select">
            <label>
              <input type="checkbox" checked={!!planningAction?.enabled}
                disabled={busy||sending||!planningAction?.available}
                onChange={event=>void setPlanningPermission(event.target.checked)}/>
              <span>允许 AI 在此项目生成学习计划草稿（只生成待审查建议，不写入正式日历）</span>
            </label>
          </div>
          {planningAction?.enabled&&<p className="privacy-note">规划草稿权限：{grantTimeLabel(planningAction)}</p>}
          <div className="planner-select">
            <label>
              <input type="checkbox" checked={!!knowledgeAction?.enabled}
                disabled={busy||sending||!knowledgeAction?.available}
                onChange={event=>void setKnowledgeAction(event.target.checked)}/>
              <span>允许 AI 在此项目基于已授权知识库片段回答问题，并返回可核对的来源引用</span>
            </label>
          </div>
          {knowledgeAction?.enabled&&<p className="privacy-note">知识问答权限：{grantTimeLabel(knowledgeAction)}</p>}
          <h3>项目资料访问权限</h3>
          <p className="privacy-note">
            本地读取与模型服务端点发送必须分别授权。发送前仍会完整预览实际提示词并要求你再次确认；
            撤销或过期的授权会在主进程阻止新请求。
          </p>
          <div className="planner-candidates ai-draft-candidates" aria-label="项目个人任务授权">
            {tasks.filter(task=>isActionableTask(task)&&task.source===null).slice(0,50).map(task=>{
              const grant=projectGrants.find(item=>item.sourceType==="task"&&item.sourceId===task.id);
              const local=!!grant?.canReadLocal&&grant.revokedAt===null&&
                (!grant.expiresAt||Date.parse(grant.expiresAt)>Date.now());
              const remote=local&&!!grant?.canSendRemote;
              return <div key={task.id} className="planner-select ai-project-resource">
                <strong>{task.title}</strong>
                <span>截止 {task.dueDate??"未设置"} · {task.priority}</span>
                <label>
                  <input type="checkbox" checked={local} disabled={busy||sending}
                    onChange={event=>void setTaskPermission(task.id,"local",event.target.checked)}/>
                  允许项目在本机读取此任务摘要
                </label>
                <label>
                  <input type="checkbox" checked={remote} disabled={busy||sending||!local}
                    onChange={event=>void setTaskPermission(task.id,"remote",event.target.checked)}/>
                  允许将此任务标题、截止日期和优先级发送给当前模型服务端点（通常为云端）
                </label>
                <label>
                  <input type="checkbox" checked={chosen.includes(task.id)}
                    disabled={busy||sending||!!preview||!local||!remote||!planningAction?.enabled}
                    onChange={event=>setChosen(items=>event.target.checked
                      ?items.length<8?[...items,task.id]:items
                      :items.filter(id=>id!==task.id))}/>
                  选入本次学习计划请求
                </label>
                {grant?.canReadLocal&&<small>{grantTimeLabel(grant)}</small>}
              </div>;
            })}
            {!tasks.some(task=>isActionableTask(task)&&task.source===null)&&<p>当前没有可授权的个人任务。</p>}
          </div>
          <p className="privacy-note">项目已授权 {projectGrants.filter(item=>item.sourceType==="task"&&item.canReadLocal&&item.revokedAt===null&&
            (!item.expiresAt||Date.parse(item.expiresAt)>Date.now())).length} 项任务；
            已选择 {chosen.length}/8 项用于本次规划。任务描述、Canvas 链接和其他任务不会发送。</p>
          <h3>知识库文档授权</h3>
          <p className="privacy-note">
            只允许选中的文档参与本次检索。每份文档都要分别授权本机读取和发送到当前模型服务端点；
            仅检索到的少量片段会进入预览，不会发送整份文件、原始文件路径或未选中的文档。
          </p>
          <div className="button-row">
            <button className="secondary-button" type="button" disabled={busy||sending}
              onClick={()=>void refreshKnowledgeDocuments()}>刷新本机知识库清单</button>
            <small>{knowledgeDocuments.length} 份本机文档 · 最多选择 5 份</small>
          </div>
          <div className="planner-candidates ai-draft-candidates" aria-label="项目知识库文档授权">
            {knowledgeDocuments.slice(0,80).map(doc=>{
              const grant=projectGrants.find(item=>
                item.sourceType==="knowledge-document"&&item.sourceId===doc.id);
              const local=!!grant?.canReadLocal&&grant.revokedAt===null&&
                (!grant.expiresAt||Date.parse(grant.expiresAt)>Date.now());
              const remote=local&&!!grant?.canSendRemote;
              return <div key={doc.id} className="planner-select ai-project-resource">
                <strong>{doc.title}</strong>
                <span>{doc.format.toUpperCase()} · {doc.chunkCount} 个检索片段 · 版本 {doc.revision} · {doc.byteLength.toLocaleString()} 字节</span>
                <label>
                  <input type="checkbox" checked={local} disabled={busy||sending}
                    onChange={event=>void setKnowledgePermission(doc.id,"local",event.target.checked)}/>
                  允许此项目在本机读取这份文档
                </label>
                <label>
                  <input type="checkbox" checked={remote} disabled={busy||sending||!local}
                    onChange={event=>void setKnowledgePermission(doc.id,"remote",event.target.checked)}/>
                  允许将本次检索到的片段发送给当前模型服务端点
                </label>
                <label>
                  <input type="checkbox" checked={selectedKnowledgeIds.includes(doc.id)}
                    disabled={busy||sending||!!preview||!local||!remote||!knowledgeAction?.enabled}
                    onChange={event=>setSelectedKnowledgeIds(items=>event.target.checked
                      ?items.length<5?[...items,doc.id]:items
                      :items.filter(id=>id!==doc.id))}/>
                  选入本次知识问答
                </label>
                {grant?.canReadLocal&&<small>{grantTimeLabel(grant)}</small>}
              </div>;
            })}
            {knowledgeDocuments.length===0&&<p>本机知识库尚无文档。请先在知识库模块导入资料。</p>}
            {knowledgeDocuments.length>80&&<p>当前仅显示最近更新的 80 份文档，请先整理知识库范围。</p>}
          </div>
          <p className="privacy-note">已授权知识库文档：{projectGrants.filter(item=>
            item.sourceType==="knowledge-document"&&item.canReadLocal&&item.revokedAt===null&&
            (!item.expiresAt||Date.parse(item.expiresAt)>Date.now())).length} 份；
            本次已选 {selectedKnowledgeIds.length}/5 份。</p>
          <h3>项目知识问答</h3>
          <form className="ai-config-form" onSubmit={event=>void prepareKnowledge(event)}>
            <label>针对已选知识库资料提出问题
              <textarea rows={4} maxLength={1500} required value={knowledgeQuestion}
                disabled={busy||sending||!!preview}
                placeholder="例如：比较两份资料对间隔重复学习的建议，并指出各自依据。"
                onChange={event=>setKnowledgeQuestion(event.target.value)}/>
            </label>
            <div className="ai-char-count">{knowledgeQuestion.length}/1,500 字符 · 仅检索本次已选文档</div>
            <button className="primary-button" type="submit"
              disabled={busy||sending||!!preview||!status.connected||status.remainingToday===0||
                !activeProject||!knowledgeAction?.enabled||selectedKnowledgeIds.length===0}>
              检索授权资料并预览将发送的片段
            </button>
          </form>
          {knowledgeAnswer&&<div className="ai-answer ai-project-knowledge-answer" role="region" aria-label="项目知识问答结果">
            <h3>{knowledgeAnswer.status==="answered"?"有来源支持的回答":"证据不足"}</h3>
            <p className="ai-answer-text">{knowledgeAnswer.answer}</p>
            <small>模型：{knowledgeAnswer.providerModel} · 输入 token：{knowledgeAnswer.usage.inputTokens??"未提供"} · 输出 token：{knowledgeAnswer.usage.outputTokens??"未提供"}</small>
            {knowledgeAnswer.citations.length>0&&<>
              <strong>已核验的本机来源</strong>
              <ol>{knowledgeAnswer.citations.map(citation=><li key={citation.evidenceId}>
                <strong>[{citation.evidenceId}] {citation.documentTitle}</strong>
                <small>{citation.pageNumber!==null?"第 "+citation.pageNumber+" 页 · ":""}片段 {citation.ordinal+1} · 文档版本 {citation.documentRevision}</small>
                <p>{citation.excerpt}</p>
              </li>)}</ol>
            </>}
          </div>}

          <h3>项目跨来源联合分析</h3>
          <p className="privacy-note">可联合选择个人任务、手动日历事项、当前账号 Canvas 作业、邮件头、按需读取的邮件纯文本正文和知识库检索片段。手动日历每项仅提供标题及时间，不读取备注、地点或其他日历。每项分别授权应用读取与模型外传；正文仅在点击预览时通过只读 IMAP 按需读取，不缓存、不读取附件；正文内容可能包含邮箱地址或签名等个人信息，须检查完整 Prompt。最多显示最近更新的 80 份知识文档；每轮最多 6 项来源、2 封正文、3 份知识文档和 6 条证据，并限制输入预算（估算输入不超过 5000 tokens）；不读取附件或整门课程，不自动联网获取其他资料。邮件日期是发送时间，不是截止时间。</p>
          <button type="button" disabled={busy||sending||!!preview} onClick={()=>void refreshContext()}>刷新可选本机来源</button>
          <label className="planner-select"><input type="checkbox" checked={singleContext}
            disabled={busy||sending||!!preview} onChange={e=>{
              setSingleContext(e.target.checked);setContextSelected([]);setContextAnswer(null);setIncludeTaskCandidates(false);
              if(!e.target.checked)void window.desktop.ai.context.cancel().catch(()=>undefined);
            }}/>
            仅授权本次分析</label>
          {singleContext&&<>
            <p className="privacy-note">可选个人任务、手动日历、或单独加载已同步的 Google/Outlook 日历时段。外部日历只提供日期与时间，不读取原始标题，不联网。先通过系统弹窗授权所选资料，再核对外发内容。不会更改长期授权或提出任务候选。</p>
            <button type="button" className="secondary-button" disabled={busy||sending||!!preview}
              onClick={()=>void refreshContext(true)}>加载外部日历本机时段（5 分钟）</button>
            <button type="button" className="secondary-button" disabled={busy||sending||!!preview}
              onClick={()=>void listContextTeams()}>查找当前云账号的小组</button>
            {contextTeams.length>0&&<>
              <label>选择一个小组
                <select disabled={busy||sending||!!preview} value={contextTeamId} onChange={e=>{
                  void window.desktop.ai.context.cancel().catch(()=>undefined);
                  setContextTeamId(e.target.value);
                  setContextSelected([]);
                  setContextSources(rows=>rows.filter(x=>x.sourceType!=="team-task-window"));
                }}>
                  <option value="">请选择</option>
                  {contextTeams.map(team=><option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
              </label>
              <button type="button" className="secondary-button" disabled={busy||sending||!!preview||!contextTeamId}
                onClick={()=>void refreshContext(false,contextTeamId)}>从所选小组读取我主负责的任务</button>
              <p className="privacy-note">小组任务需联网复核权限。只向模型提供你选中的任务截止日和完成状态，任务及小组名称仅在本机显示，不读取小组聊天或文件。</p>
            </>}
          </>}
          <label className="planner-select"><input type="checkbox" checked={!!contextAction?.enabled}
            disabled={busy||sending||!!preview||singleContext} onChange={e=>void changeContextAction(e.target.checked)}/>
            单独允许项目联合分析（只读建议）</label>
          {contextAction?.enabled&&<p className="privacy-note">联合分析权限：{grantTimeLabel(contextAction)}</p>}
          {contextSources.length===0&&<p className="privacy-note">尚无可选来源，或未刷新；请先连接并完成现有模块同步。</p>}
          <div className="planner-candidates">
            {contextSources.filter(source=>singleContext?eligibleForSingleContext(source.sourceType):
              source.sourceType!=="external-calendar-block"&&source.sourceType!=="team-task-window").map(source=>{
              const key=contextKey(source),grant=contextGrant(source);
              const counterpart=contextSources.find(candidate=>candidate.sourceId===source.sourceId&&
                ((source.sourceType==="mail-header"&&candidate.sourceType==="mail-body")||
                 (source.sourceType==="mail-body"&&candidate.sourceType==="mail-header")));
              const mailConflict=!!counterpart&&contextSelected.includes(contextKey(counterpart));
              const selectedBodyCount=contextSelected.filter(selected=>contextSources.find(x=>contextKey(x)===selected)?.sourceType==="mail-body").length;
              const selectedDocumentCount=contextSelected.filter(selected=>contextSources.find(x=>contextKey(x)===selected)?.sourceType==="knowledge-document").length;
              const sourceTypeLimitConflict=!contextSelected.includes(key)&&
                ((source.sourceType==="mail-body"&&selectedBodyCount>=2)||
                 (source.sourceType==="knowledge-document"&&selectedDocumentCount>=3));
              const kind=source.sourceType==="task"?"个人任务":source.sourceType==="canvas-assignment"?"Canvas 作业":source.sourceType==="mail-header"?"邮件头":source.sourceType==="mail-body"?"邮件正文（按需读取）":source.sourceType==="manual-calendar-event"?"本机手动日历事项":source.sourceType==="external-calendar-block"?"外部日历（仅时段）":source.sourceType==="team-task-window"?"小组任务（不外发名称）":"知识库文档（本机检索）";
              return <div key={key} className="planner-select">
                <div><strong>{kind} · {source.title}</strong><small>{projectSourceDate(source)}{source.sourceType==="team-task-window"?" · "+(source.teamCompleted?"已完成":"未完成"):""}</small>{grant?.canReadLocal&&<small>{grantTimeLabel(grant)}</small>}</div>
                {!singleContext&&<><label><input type="checkbox" checked={!!grant?.canReadLocal} disabled={busy||sending||!!preview}
                  onChange={e=>void changeContextGrant(source,"local",e.target.checked)}/>{source.sourceType==="mail-body"?"允许应用读取正文（IMAP）":"允许本机读取"}</label>
                <label><input type="checkbox" checked={!!grant?.canSendRemote} disabled={busy||sending||!!preview||!grant?.canReadLocal}
                  onChange={e=>void changeContextGrant(source,"remote",e.target.checked)}/>模型外传</label></>}
                <label><input type="checkbox" checked={contextSelected.includes(key)}
                  disabled={busy||sending||!!preview||(!singleContext&&(!grant?.canReadLocal||!grant?.canSendRemote))||mailConflict||sourceTypeLimitConflict||
                    (!contextSelected.includes(key)&&contextSelected.length>=6)}
                  onChange={e=>setContextSelected(old=>e.target.checked?[...old,key]:old.filter(x=>x!==key))}/>本轮选择</label>
              </div>;
            })}
          </div>
          {projectGrants.filter(g=>(g.sourceType==="canvas-assignment"||g.sourceType==="mail-header"||g.sourceType==="mail-body"||g.sourceType==="knowledge-document"||g.sourceType==="manual-calendar-event")&&!g.revokedAt&&
            !contextSources.some(s=>s.sourceType===g.sourceType&&s.sourceId===g.sourceId)).map(g=>
              <button key={g.sourceType+g.sourceId} type="button" disabled={busy||sending||!!preview}
                onClick={()=>void changeContextGrant({sourceType:g.sourceType,sourceId:g.sourceId,title:"",date:null,priority:null},"local",false)}>
                撤销未列出的 {g.sourceType==="knowledge-document"?"知识库":g.sourceType==="mail-body"?"邮件正文":g.sourceType==="mail-header"?"邮件头":g.sourceType==="manual-calendar-event"?"手动日历事项":"Canvas"} 来源授权 · {g.sourceId.slice(0,8)}
              </button>)}
          <form className="ai-config-form" onSubmit={e=>void prepareContext(e)}>
            <label>联合分析问题<textarea value={contextQuestion} maxLength={1500} required
              disabled={busy||sending||!!preview} onChange={e=>setContextQuestion(e.target.value)}
              placeholder="例如：综合作业、邮件正文和课程资料，建议我先完成哪些事项？"/></label>
            {!singleContext&&<label className="ai-context-task-opt-in"><input type="checkbox" checked={includeTaskCandidates}
              disabled={busy||sending||!!preview} onChange={e=>setIncludeTaskCandidates(e.target.checked)}/>
              同时给出最多 3 个待审核的个人任务候选</label>}
            <button className="primary-button" type="submit" disabled={busy||sending||!!preview||!status.connected||
              (!singleContext&&!contextAction?.enabled)||!contextSelected.length||status.remainingToday===0}>
              {singleContext?"系统确认本次授权，再预览外发内容":"预览本轮将外传的摘要"}</button>
          </form>
          {contextAnswer&&<div className="ai-answer">
            <h3>{contextAnswer.status==="answered"?"联合分析建议（非已执行事项）":"证据不足"}</h3>
            <p className="ai-answer-text">{contextAnswer.answer}</p>
            <ol>{contextAnswer.citations.map(c=><li key={c.evidenceId}>[{c.evidenceId}] {c.sourceType} · {c.title} · {projectSourceDate(c)}{c.pageNumber!==undefined&&c.pageNumber!==null?" · 第 "+c.pageNumber+" 页":""}{c.excerpt&&<p>{c.excerpt}</p>}</li>)}</ol>
            <small>仅核验引用 ID 和本机摘要，不保证模型推理正确。模型：{contextAnswer.providerModel}</small>
            {activeProject&&contextAnswer.taskCandidates.length>0&&<section className="ai-context-tasks" aria-label="个人任务候选">
              <h4>个人任务候选</h4>
              <p className="privacy-note">候选仅在本轮保留 15 分钟。请核对依据，补充需要的截止日期，再逐条确认。AI 不会自行建任务，也不会将编辑发给服务商。</p>
              {contextAnswer.taskCandidates.map(candidate=><AIContextTaskCandidate key={candidate.candidateId}
                candidate={candidate} projectId={activeProject.id} disabled={busy||sending||!!preview}
                onCreate={createContextTask}/>)}
            </section>}
          </div>}

          <h3>尚未开放的高影响动作（默认拒绝）</h3>
          <div className="planner-candidates">
            {projectActions.filter(action=>action.action!=="planning.propose"&&action.action!=="knowledge.answer"&&action.action!=="context.analyze").map(action=><label key={action.action} className="planner-select">
              <input type="checkbox" checked={action.enabled}
                disabled={!action.available||busy||sending}
                onChange={event=>void setPlanningPermission(event.target.checked)}/>
              <span>{action.action} · 尚未实现，保持禁止</span>
            </label>)}
          </div>
          <p className="privacy-note">
            AI 没有任务、日历、邮件、文件或外部工具的写入权限。上面的候选只能由你审核后手动创建为新的本机个人任务。
            知识问答只返回带本地证据锚点的答案，不会自动改写原始文档；规划草稿也不会自动应用。
          </p>
          <h3>最近权限审计</h3>
          {projectAudit.length===0?<p className="privacy-note">尚无授权或访问记录。</p>:
            <ul>{projectAudit.slice(0,8).map(event=><li key={event.id}>
              {projectAuditNames[event.kind]} ·
              {event.result==="allowed"?"授权检查通过":event.result==="denied"?"授权检查拒绝":"已记录"} ·
              {event.destination==="configured-model"?"模型服务端点":event.destination==="local"?"本机":"本地操作"} ·
              {new Date(event.occurredAt).toLocaleString("zh-CN")}
            </li>)}</ul>}
        </>}
      </div>}
      <form className="ai-config-form" onSubmit={event=>void createProject(event)}>
        <h3>新建个人 AI 项目</h3>
        <label>项目名称
          <input value={newProjectName} required maxLength={80} disabled={busy||sending}
            placeholder="例如：微积分期末复习"
            onChange={event=>setNewProjectName(event.target.value)}/>
        </label>
        <label>项目目的（可选）
          <textarea rows={2} value={newProjectPurpose} maxLength={300} disabled={busy||sending}
            placeholder="描述这个项目要完成的工作"
            onChange={event=>setNewProjectPurpose(event.target.value)}/>
        </label>
        <button className="primary-button" type="submit" disabled={busy||sending}>
          创建本机 AI 项目空间
        </button>
      </form>
    </section>
    <section className="panel ai-draft-panel">
      <div className="eyebrow">OPT-IN GOAL MILESTONES</div>
      <h2>长期学习目标</h2>
      <p className="privacy-note">当前项目：{activeProject?.name??"未选择"}。只发送你在此输入的目标、期限和每周可用时间，不读取任务、课表或文档。需要项目的规划草稿权限。</p>
      <form className="ai-config-form" onSubmit={event=>void prepareGoal(event)}>
        <label>目标<textarea value={goal} maxLength={400} required rows={3}
          disabled={busy||sending||!!preview} onChange={event=>setGoal(event.target.value)}
          placeholder="例如：三周内复习完植物育种学并完成两次自测"/></label>
        <label>目标截止日<input type="date" value={goalDeadline} required
          min={dayOffset(localDateKey(new Date()),7)} max={dayOffset(localDateKey(new Date()),180)}
          disabled={busy||sending||!!preview} onChange={event=>setGoalDeadline(event.target.value)}/></label>
        <label>每周可用小时<input type="number" value={goalHours} min={1} max={80} required
          disabled={busy||sending||!!preview} onChange={event=>setGoalHours(Number(event.target.value))}/></label>
        <button type="submit" className="primary-button" disabled={busy||sending||!!preview||
          !goal.trim()||!status.connected||status.remainingToday===0||!activeProject||!planningAction?.enabled}>
          预览目标拆解请求
        </button>
      </form>
      {goalDraft&&goalDraft.projectId===activeProjectId&&<form className="ai-config-form" onSubmit={e=>void saveGoal(e)}
        id="ai-goal-draft" aria-label="审核长期目标里程碑">
        <h3>审核里程碑</h3>
        <p className="privacy-note">草稿仅在本次会话内有效。确认只创建选中的个人待办，不会占用日历。</p>
        {goalReview.map((m,index)=><fieldset key={m.id} disabled={busy||sending||!!preview}>
          <legend>第 {index+1} 阶段</legend>
          <label><input type="checkbox" checked={m.selected}
            onChange={event=>patchGoal(m.id,{selected:event.target.checked})}/>加入待办</label>
          <label>任务名称<input value={m.title} required={m.selected} maxLength={120} disabled={!m.selected}
            onChange={event=>patchGoal(m.id,{title:event.target.value})}/></label>
          <label>截止日期<input type="date" value={m.dueDate} required={m.selected} disabled={!m.selected}
            min={localDateKey(new Date())} max={goalDraft.deadline}
            onChange={event=>patchGoal(m.id,{dueDate:event.target.value})}/></label>
          <p>{m.reason}</p>
        </fieldset>)}
        <div className="button-row">
          <button className="primary-button" type="submit" disabled={busy||sending||!!preview||
            !planningAction?.enabled||!goalReview.some(m=>m.selected)}>确认创建所选待办</button>
          <button className="secondary-button" type="button" disabled={busy||sending||!!preview}
            onClick={()=>void discardGoal()}>放弃草稿</button>
        </div>
      </form>}
    </section>
    <section className="panel ai-draft-panel">
      <div className="eyebrow">OPT-IN STRUCTURED PLANNING DRAFT</div>
      <h2>AI 学习时间草稿（不自动应用）</h2>
      <p className="privacy-note">只选择你愿意外传的任务。预览会完整展示实际发送内容；AI 结果会在本机核验时长、截止日期和日程冲突，不会自动写入日历。课表不会发送给模型。请不要勾选包含敏感信息的标题。</p>
      <label>建议开始日期（连续七天）
        <input type="date" value={planStart} min={new Date().toLocaleDateString("en-CA")}
          disabled={busy||sending||!!preview} onChange={event=>setPlanStart(event.target.value)}/>
      </label>
      <label>本次每项任务计划的总时长（可拆分）
        <select value={planMinutes} disabled={busy||sending||!!preview}
          onChange={event=>setPlanMinutes(Number(event.target.value))}>
          {[15,30,45,60,75,90,105,120].map(n=><option key={n} value={n}>{n} 分钟</option>)}
        </select>
      </label>
      <DailyRestControl value={planRest} from="18:00" to="21:00" disabled={busy||sending||!!preview}
        onChange={setPlanRest}/>
      {planRest&&<p className="privacy-note">只有确认外发预览时，才向所选模型发送这段休息设置，不发送其他日程。</p>}
      <p className="privacy-note">当前项目：{activeProject?.name??"未选择"} · 已选 {chosen.length}/8 项。
        只有分别授予本地读取和模型服务端点发送权限的任务才可加入本次请求。</p>
      <button className="primary-button" disabled={busy||sending||!!preview||!status.connected||
        status.remainingToday===0||!activeProject||!planningAction?.enabled||chosen.length===0}
        onClick={()=>void preparePlan()}>预览项目授权范围内的 AI 规划请求</button>
      {planDraft!==null&&<div className="ai-answer-list ai-draft-result" role="region" aria-label="AI 学习草稿">
        <h3>待人工核对的 AI 建议 · {planDraft.length} 段</h3>
        {planDraft.length===0?<p>模型未安排任何时间块。</p>:
          <ul>{planDraft.map((block,i)=><li key={i}>
            <strong>{planNames[block.taskId]}</strong> · {block.day} {block.start} · {block.minutes} 分钟
            <p>{block.reason}</p>
          </li>)}</ul>}
        <p className="privacy-note">当前仅供阅读，不会静默创建任务、修改截止日期或写入计划；前往「学习规划」审核；同一任务的分段需一起确认。</p>
      </div>}
    </section>
  </section>;
}
