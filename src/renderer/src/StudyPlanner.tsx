import { useEffect, useState, type FormEvent } from "react";
import type {
  AppliedPlanBatch, PlanBlock, PlanProposal, PlanningSettings,
} from "../../shared/planning-model";
import { dayOffset, MAX_PLAN_SELECTION, minuteString, parseMinute } from "../../shared/planning-model";
import { localDateKey } from "./calendar";
import DailyRestControl from "./DailyRestControl";

function readable(e:unknown):string{
  return e instanceof Error?e.message:"无法完成规划操作，请重新生成建议";
}
const currentDay=()=>localDateKey(new Date());

function pendingGroups(proposal:PlanProposal|null):PlanBlock[][]{
  const groups=new Map<string,PlanBlock[]>();
  for(const block of proposal?.blocks??[]){
    if(block.state!=="proposed")continue;
    const group=groups.get(block.taskId)??[];
    group.push(block);
    groups.set(block.taskId,group);
  }
  return [...groups.values()];
}

function defaultSelection(proposal:PlanProposal):string[]{
  // Legacy drafts may contain more than the per-apply limit.
  const ids:string[]=[];
  for(const group of pendingGroups(proposal)){
    if(ids.length+group.length<=MAX_PLAN_SELECTION)ids.push(...group.map(b=>b.id));
  }
  return ids;
}

export default function StudyPlanner({onChanged}:{
  onChanged:()=>Promise<void>;
}){
  const [settings,setSettings]=useState<PlanningSettings>({
    startDate:currentDay(),days:7,dailyStart:"18:00",dailyEnd:"21:00",minutesPerTask:45,
  });
  const [proposal,setProposal]=useState<PlanProposal|null>(null);
  const [selected,setSelected]=useState<string[]>([]);
  const [edits,setEdits]=useState<Record<string,{day:string;startMinute:number}>>({});
  const [blocks,setBlocks]=useState<PlanBlock[]>([]);
  const [batches,setBatches]=useState<AppliedPlanBatch[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  async function reload():Promise<void>{
    const [nextBlocks,nextBatches]=await Promise.all([
      window.desktop.planning.blocks(),window.desktop.planning.batches(),
    ]);
    setBlocks(nextBlocks);setBatches(nextBatches);
  }
  useEffect(()=>{
    let active=true;
    void Promise.all([
      window.desktop.planning.blocks(),window.desktop.planning.batches(),
      window.desktop.planning.proposals(),
    ]).then(([loaded,history,proposals])=>{
      if(!active)return;
      setBlocks(loaded);setBatches(history);
      const pending=proposals.find(p=>p.blocks.some(b=>b.state==="proposed"));
      if(pending){
        setProposal(pending);
        setSettings({...pending.settings,
          startDate:pending.settings.startDate<currentDay()?currentDay():pending.settings.startDate});
        setSelected(defaultSelection(pending));
      }
    }).catch(e=>{if(active)setError(readable(e));});
    return()=>{active=false;};
  },[]);



  async function run(callback:()=>Promise<void>):Promise<void>{
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try{await callback();}catch(e){setError(readable(e));}
    finally{setBusy(false);}
  }
  async function generate(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(Object.keys(edits).length>0&&
      !window.confirm("放弃尚未确认的调整，按最新任务和日程重新生成？已确认的安排不会改变。"))return;
    await run(async()=>{
      const next=await window.desktop.planning.generate(settings);
      setProposal(next);
      setSelected(defaultSelection(next));
      setEdits({});
      setNotice(`生成 ${next.blocks.length} 个候选时间块，另外 ${next.skipped.length} 个任务暂未安排。所有候选均未应用。`);
    });
  }
  async function apply():Promise<void>{
    if(!proposal || selected.length===0)return;
    if(!window.confirm(`确认只应用选中的 ${selected.length} 个时间块？任务截止日期和完成状态不会改变。`))return;
    await run(async()=>{
      const batch=await window.desktop.planning.apply({
        proposalId:proposal.id,blockIds:selected,
        edits:Object.entries(edits).filter(([id])=>selected.includes(id))
          .map(([blockId,values])=>({blockId,...values})),
      });
      const current=await window.desktop.planning.proposals();
      setProposal(current.find(p=>p.id===proposal.id)??null);
      setSelected([]);
      setEdits({});
      await reload();
      await onChanged();
      setNotice(`成功应用 ${batch.blocks.length} 段学习时间。可以通过下方「撤销整批」恢复。`);
    });
  }
  async function undo(batchId:string):Promise<void>{
    if(!window.confirm("撤销本次规划写入的全部时间块？不会删除任务或更改截止日期。"))return;
    await run(async()=>{
      const success=await window.desktop.planning.undo(batchId);
      if(!success)throw Error("批次已撤销或不存在");
      const current=await window.desktop.planning.proposals();
      setProposal(current.find(p=>p.id===proposal?.id)??
        current.find(p=>p.blocks.some(b=>b.state==="proposed"))??null);
      setSelected([]);
      setEdits({});
      await reload();await onChanged();
      setNotice("已撤销整批学习时间块，个人任务未变化。");
    });
  }

  function patch(id:string,update:Partial<{day:string;startMinute:number}>,original:PlanBlock):void{
    setEdits(previous=>({
      ...previous,[id]:{day:previous[id]?.day??original.day,
        startMinute:previous[id]?.startMinute??original.startMinute,...update},
    }));
  }
  const groups=pendingGroups(proposal);
  const remaining=groups.reduce((total,group)=>total+group.length,0);

  return <section className="planner-page">
    <div className="page-heading">
      <div>
        <div className="eyebrow">LOCAL SCHEDULE PROPOSALS</div>
        <h1>学习规划 · 人工审核</h1>
        <p>基于当前个人任务生成时间建议，支持修改、部分应用和批次撤销</p>
      </div>
      <span className="count-chip">{blocks.length} 段已确认计划</span>
    </div>
    <div className="connector-warning" role="note">
      <strong>本页的自动排程完全使用本地离线规则，不调用 AI，也不会发送个人资料。</strong>
      如需 AI 辅助规划，请前往「AI 学习助手」的 AI 项目空间，分别授权个人任务的本机读取与模型服务端点发送，
      预览完整提示词并明确确认。AI 生成的建议会保存为待审核草稿，并在本页显示；只有你手工选择应用后才会写入日历。
      排程会避开本机已有的固定日程和学习时间，请另行核对尚未导入的日程。时间按照当前设备的本地日历日期显示。
    </div>
    {error&&<div className="error-banner" role="alert"><span>{error}</span>
      <button onClick={()=>setError("")}>关闭</button></div>}
    {notice&&<div className="connector-notice" role="status">{notice}</div>}
    <div className="planner-layout">
      <section className="panel">
        <div className="eyebrow">PLANNING WINDOW</div>
        <h2>生成学习时间建议</h2>
        <form className="planner-form" onSubmit={event=>void generate(event)}>
          <label>从哪一天开始
            <input type="date" required min={currentDay()} value={settings.startDate}
              onChange={event=>setSettings({...settings,startDate:event.target.value})}/>
          </label>
          <label>规划未来天数（1–21）
            <input type="number" required min={1} max={21} value={settings.days}
              onChange={event=>setSettings({...settings,days:Number(event.target.value)})}/>
          </label>
          <label>每日最早开始
            <input type="time" required step={900} value={settings.dailyStart}
              onChange={event=>setSettings({...settings,dailyStart:event.target.value})}/>
          </label>
          <label>每日最晚结束
            <input type="time" required step={900} value={settings.dailyEnd}
              onChange={event=>setSettings({...settings,dailyEnd:event.target.value})}/>
          </label>
          <label>未设置预计耗时的任务默认时长
            <select value={settings.minutesPerTask}
              onChange={event=>setSettings({...settings,minutesPerTask:Number(event.target.value)})}>
              {[15,30,45,60,75,90,105,120].map(n=><option key={n} value={n}>{n} 分钟</option>)}
            </select>
          </label>
          <DailyRestControl value={settings.dailyRest} from={settings.dailyStart}
            to={settings.dailyEnd} disabled={busy} onChange={next=>setSettings(current=>{
              const {dailyRest:_,...base}=current;
              return next?{...base,dailyRest:next}:base;
            })}/>
          <button className="primary-button full-width" disabled={busy} type="submit">
            {busy?"规划中…":proposal?"按最新任务和日程重新生成":"生成候选（不会修改正式日历）"}
          </button>
        </form>
        <p className="privacy-note">只为前置任务均已完成的待办或进行中任务生成建议，优先安排一整段；连续空档不足时，只有能排满总耗时才会拆分。已设置的本机预计耗时优先；修改后重新生成候选，不会改动已确认的时间块。</p>
      </section>
      <section className="panel planner-proposal">
        <div className="panel-heading">
          <div><div className="eyebrow">SELECTIVE REVIEW</div><h2>预览与选择性应用</h2></div>
          <span className="muted-tag">{selected.length}/{remaining} 段已选</span>
        </div>
        {!proposal?<p className="empty-state">尚未生成计划。先在左侧选择日期、每天空闲时间及估计时长。</p>:
        <>
          {proposal.settings.dailyRest&&<p className="privacy-note">
            本份候选每天保留 {proposal.settings.dailyRest.start}–{proposal.settings.dailyRest.end}。修改设置后需重新生成。
          </p>}
          {remaining===0?<p className="empty-state">当前建议已全部应用。可重新生成新规划。</p>:
          <ul className="planner-candidates">
            {groups.map(group=>{
              const first=group[0];
              const ids=group.map(b=>b.id);
              const checked=ids.every(id=>selected.includes(id));
              const until=dayOffset(proposal.settings.startDate,proposal.settings.days-1);
              const deadline=first.taskDueDate;
              const lastDay=deadline && deadline>=proposal.settings.startDate && deadline<until
                ? deadline : until;
              return <li key={first.taskId} className="planner-candidate">
                <label className="planner-select">
                  <input type="checkbox" checked={checked} disabled={busy}
                    onChange={event=>{
                      const select=event.target.checked;
                      if(select && selected.length+ids.length>MAX_PLAN_SELECTION){
                        setError(`每次最多应用 ${MAX_PLAN_SELECTION} 段，请先取消其他任务或分批确认。`);
                        return;
                      }
                      setSelected(previous=>select
                        ? [...new Set([...previous,...ids])] : previous.filter(id=>!ids.includes(id)));
                    }}/>
                  <strong>{first.taskTitle}{group.length>1?`（${group.length} 段一起应用）`:""}</strong>
                </label>
                <p>{first.rationale}</p>
                {group.map((block,index)=>{
                  const edited=edits[block.id];
                  const day=edited?.day??block.day;
                  const time=edited?.startMinute??block.startMinute;
                  const prefix=group.length>1?`第 ${index+1} 段`:"";
                  return <div className="planner-edit-row" key={block.id}>
                    <label>{prefix}日期
                      <input type="date" value={day} min={proposal.settings.startDate}
                        max={lastDay} disabled={busy}
                        onChange={event=>{
                          if(event.target.value)patch(block.id,{day:event.target.value},block);
                        }}/>
                    </label>
                    <label>{prefix}开始时间
                      <input type="time" step={900} value={minuteString(time)} disabled={busy}
                        onChange={event=>{
                          if(event.target.value)patch(block.id,{
                            startMinute:parseMinute(event.target.value)},block);
                        }}/>
                    </label>
                    <span className="muted-tag">{block.durationMinutes} 分钟</span>
                  </div>;
                })}
              </li>;
            })}
          </ul>}
          {proposal.skipped.length>0&&<details className="planner-skipped">
            <summary>{proposal.skipped.length} 项任务尚未安排（查看原因）</summary>
            <ul>{proposal.skipped.map(x=><li key={x.taskId}>{x.reason}</li>)}</ul>
          </details>}
          <button className="primary-button" disabled={busy||selected.length===0}
            onClick={()=>void apply()}>确认应用选中的 {selected.length} 段时间</button>
          <p className="privacy-note">按任务勾选，同一任务的多个分段一起确认。确认时重新核验任务状态、截止日、时间窗与日程冲突。任一项冲突则整体拒绝写入，避免部分错误应用。</p>
        </>}
      </section>
    </div>

    <section className="panel">
      <div className="eyebrow">COMMITTED SCHEDULE</div><h2>已确认学习时间</h2>
      <p className="help-text">要修改单个已确认的任务执行时间，请到「日历与任务」选中对应日期，使用「修改时间 / 删除本段」。撤销整批仍然保留在下方。</p>
      {blocks.length?<ul className="planner-committed">{blocks.map(b=>
        <li key={b.id}><strong>{b.taskTitle}</strong><span>{b.day} · {minuteString(b.startMinute)} – {minuteString(b.startMinute+b.durationMinutes)}</span></li>
      )}</ul>:<p className="empty-state">还没有确认的学习时间块。预览候选不会修改这里。</p>}
      {batches.length>0&&<div className="planner-history">
        <div className="eyebrow">UNDO HISTORY</div>
        {batches.map(batch=><div className="planner-batch" key={batch.id}>
          <span>{new Date(batch.appliedAt).toLocaleString("zh-CN")} · {batch.blocks.length} 段</span>
          <button className="secondary-button" disabled={busy}
            onClick={()=>void undo(batch.id)}>撤销这一批</button>
        </div>)}
      </div>}
    </section>
  </section>;
}
