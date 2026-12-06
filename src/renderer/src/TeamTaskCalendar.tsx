import { useState } from "react";
import type { SharedMember, SharedTask } from "../../shared/cloud-model";
import { localDateKey } from "./calendar";
import { shiftCalendarDay } from "./calendar-agenda";
import { buildTeamTaskWeek } from "./team-task-calendar";
import TeamMilestones from "./TeamMilestones";
import TeamAvailability from "./TeamAvailability";

const weekdays=["周一","周二","周三","周四","周五","周六","周日"];

interface Props {
  workspaceId:string;
  userId:string;
  tasks:readonly SharedTask[];
  members:readonly SharedMember[];
  verified:boolean;
  more:boolean;
  loadingMore:boolean;
  loadMore:()=>void;
}

export default function TeamTaskCalendar({
  workspaceId,userId,tasks,members,verified,more,loadingMore,loadMore,
}: Props) {
  const [anchor,setAnchor]=useState(()=>localDateKey(new Date()));
  const [onlyMine,setOnlyMine]=useState(false);
  const week=buildTeamTaskWeek(verified?tasks:[],workspaceId,
    onlyMine?{kind:"mine",userId}:{kind:"team"},anchor);
  const names=new Map(members.filter(member=>member.workspace_id===workspaceId)
    .map(member=>[member.user_id,member.display_name]));
  return <section className="panel team-task-calendar" aria-label="小组进度与截止日历">
    <div className="eyebrow">TEAM DEADLINES</div>
    <h2>小组进度与截止日历</h2>
    <p className="privacy-note">仅显示当前小组的共享内容，绝不读取任何私人日历。</p>
    {!verified ? <p className="empty-state" role="status">小组数据暂未核对，暂不显示进度或日历。</p> : <>
      <label><input type="checkbox" checked={onlyMine} onChange={event=>setOnlyMine(event.target.checked)}/> 只看我负责或参与的事项</label>
      <p role="status">已完成 {week.completed} / {week.total} 项 · 未设置截止日期 {week.undated} 项
        （按当前筛选，仅统计已加载任务）</p>
      <div className="team-calendar-controls">
        <button type="button" className="small-button" onClick={()=>setAnchor(day=>shiftCalendarDay(day,-7))}>上一周</button>
        <button type="button" className="small-button" onClick={()=>setAnchor(localDateKey(new Date()))}>本周</button>
        <button type="button" className="small-button" onClick={()=>setAnchor(day=>shiftCalendarDay(day,7))}>下一周</button>
        <strong aria-live="polite">{week.days[0].day} 至 {week.days[6].day}</strong>
      </div>
      {week.weekTotal===0 && <p className="empty-state">已加载的任务中，本周没有符合筛选条件的截止事项。</p>}
      <ol className="team-calendar-days">{week.days.map(({day,tasks:dayTasks},i)=><li key={day}>
        <h3><time dateTime={day}>{day.slice(5)} · {weekdays[i]}</time></h3>
        {dayTasks.length===0 ? <small>无已加载事项</small> : <ul>{dayTasks.map(task=><li key={task.id}>
          <strong>{task.title}</strong>
          <small>{task.completed?"已完成":"未完成"} · {task.assigned_to===null?"未分配":
            task.assigned_to===userId?"我负责":names.get(task.assigned_to)??"其他成员"}
            {task.assigned_to!==userId&&task.participantIds?.includes(userId)?" · 我参与":""}</small>
        </li>)}</ul>}
      </li>)}</ol>
      {!onlyMine&&<TeamMilestones key={workspaceId+":"+week.days[0].day} workspaceId={workspaceId}
        weekStart={week.days[0].day} weekEnd={week.days[6].day}/>}
      {!onlyMine&&<TeamAvailability key={"availability:"+workspaceId+":"+week.days[0].day}
        workspaceId={workspaceId} userId={userId} members={members}
        weekStart={week.days[0].day} weekEnd={week.days[6].day}/>}
      {more && <button type="button" className="secondary-button" disabled={loadingMore} onClick={loadMore}>
        {loadingMore?"正在读取历史任务…":"加载更多共享任务"}
      </button>}
    </>}
  </section>;
}
