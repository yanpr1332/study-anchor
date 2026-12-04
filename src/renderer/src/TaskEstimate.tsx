import {useEffect,useRef,useState,type FormEvent} from "react";
import {MAX_TASK_ESTIMATE_MINUTES,TASK_ESTIMATE_STEP} from "../../shared/task-estimate-model";

function errorText(reason:unknown):string{
  return reason instanceof Error?reason.message:"无法读取或保存预计耗时，请重试。";
}

export default function TaskEstimate({taskId,disabled}:{taskId:string;disabled:boolean}){
  const [saved,setSaved]=useState<number|null|undefined>(undefined);
  const [value,setValue]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const inFlight=useRef(false);

  useEffect(()=>{
    let active=true;
    void window.desktop.tasks.estimate(taskId).then(minutes=>{
      if(active){setSaved(minutes);setValue(minutes===null?"":String(minutes));}
    }).catch(reason=>{if(active)setError(errorText(reason));});
    return()=>{active=false;};
  },[taskId,attempt]);

  async function save(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(disabled||inFlight.current||saved===undefined)return;
    inFlight.current=true;setBusy(true);setError("");setNotice("");
    const minutes=value===""?null:Number(value);
    try{
      const result=await window.desktop.tasks.updateEstimate({taskId,minutes,expectedMinutes:saved});
      setSaved(result);setValue(result===null?"":String(result));
      setNotice(result===null?"已清除预计耗时。":"已保存预计耗时。");
    }catch(reason){setError(errorText(reason));}
    finally{inFlight.current=false;setBusy(false);}
  }

  const locked=disabled||busy;
  return <section className="task-subtasks" aria-label="本机预计耗时">
    <h3>本机预计耗时</h3>
    <p className="privacy-note">只用于新生成的离线学习规划，不同步或提交给 Canvas。留空时使用规划默认时长。</p>
    {error&&<div className="error-message" role="alert">{error}{" "}
      <button type="button" className="small-button" disabled={locked} onClick={()=>{
        setError("");setNotice("");setSaved(undefined);setAttempt(n=>n+1);
      }}>重新载入耗时</button>
    </div>}
    {notice&&<p className="success-text" role="status">{notice}</p>}
    {saved===undefined?!error&&<p role="status">正在加载预计耗时…</p>:
      <form onSubmit={event=>void save(event)}>
        <label>预计耗时（分钟）
          <input type="number" min={TASK_ESTIMATE_STEP} max={MAX_TASK_ESTIMATE_MINUTES}
            step={TASK_ESTIMATE_STEP} inputMode="numeric" placeholder="留空使用默认时长"
            value={value} disabled={locked} onChange={event=>{setValue(event.target.value);setNotice("");}}/>
        </label>
        <button type="submit" className="small-button"
          disabled={locked||value===(saved===null?"":String(saved))}>保存耗时</button>
      </form>}
  </section>;
}
