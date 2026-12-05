import {requireUuid} from "./cloud-model";
import {dayOffset,validCivilDay} from "./planning-model";

export const MAX_GOAL_MILESTONES=5;
export interface GoalInput {projectId:string;goal:string;deadline:string;weeklyHours:number}
export interface GoalMilestone {id:string;title:string;dueDate:string;reason:string}
export interface GoalDraft {id:string;projectId:string;startDate:string;deadline:string;milestones:GoalMilestone[]}
export interface GoalApplyInput {draftId:string;items:Pick<GoalMilestone,"id"|"title"|"dueDate">[]}

function record(value:unknown,fields:string):Record<string,unknown>{
  if(!value||typeof value!=="object"||Array.isArray(value)||
    Object.keys(value).sort().join(",")!==fields)throw Error("目标规划数据格式无效。");
  return value as Record<string,unknown>;
}
export function boundedGoalText(value:unknown,limit:number,multiline=false):string{
  if(typeof value!=="string"||!value.trim()||value.length>limit||
    (multiline?/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u:/[\x00-\x1f\x7f]/u).test(value))
    throw Error("目标或阶段文字无效。");
  return value.trim();
}
export function parseGoalInput(value:unknown,today:string):GoalInput{
  const x=record(value,"deadline,goal,projectId,weeklyHours");
  if(!validCivilDay(x.deadline)||x.deadline<dayOffset(today,7)||x.deadline>dayOffset(today,180)||
    !Number.isSafeInteger(x.weeklyHours)||Number(x.weeklyHours)<1||Number(x.weeklyHours)>80)
    throw Error("请选择 7–180 天内的目标期限，每周可用 1–80 小时。");
  return {projectId:requireUuid(x.projectId),goal:boundedGoalText(x.goal,400,true),
    deadline:x.deadline,weeklyHours:Number(x.weeklyHours)};
}
export function parseGoalMilestones(text:string,start:string,deadline:string):Omit<GoalMilestone,"id">[]{
  let data:unknown;
  try{if(typeof text!=="string"||text.length>8000)throw Error();data=JSON.parse(text);}
  catch{throw Error("模型未返回结构化的里程碑。");}
  const {milestones}=record(data,"milestones");
  if(!Array.isArray(milestones)||milestones.length<2||milestones.length>MAX_GOAL_MILESTONES)
    throw Error("模型必须返回 2–5 个里程碑。");
  let previous:string|null=null;
  return milestones.map(value=>{
    const x=record(value,"dueDate,reason,title");
    if(!validCivilDay(x.dueDate)||x.dueDate<start||x.dueDate>deadline||
      (previous!==null&&x.dueDate<=previous))throw Error("里程碑日期必须递增且位于目标期限内。");
    previous=x.dueDate;
    return {title:boundedGoalText(x.title,120),dueDate:x.dueDate,reason:boundedGoalText(x.reason,160)};
  });
}
export function parseGoalApply(value:unknown):GoalApplyInput{
  const x=record(value,"draftId,items");
  if(!Array.isArray(x.items)||x.items.length<1||x.items.length>MAX_GOAL_MILESTONES)
    throw Error("请选择 1–5 个阶段。");
  const items=x.items.map(value=>{
    const y=record(value,"dueDate,id,title");
    if(!validCivilDay(y.dueDate))throw Error("无效的阶段日期。");
    return {id:requireUuid(y.id),title:boundedGoalText(y.title,120),dueDate:y.dueDate};
  });
  if(new Set(items.map(m=>m.id)).size!==items.length)throw Error("每个阶段只能选择一次。");
  return {draftId:requireUuid(x.draftId),items};
}
