import {minuteString,parseMinute,type DailyRest} from "../../shared/planning-model";

function initialRest(from:string,to:string):DailyRest{
  try{
    const start=parseMinute(from),end=parseMinute(to);
    const middle=Math.max(Math.ceil(start/15)*15,
      Math.min(Math.floor((start+end)/30)*15,Math.floor(end/15)*15-15));
    if(middle+15<=end)return {start:minuteString(middle),end:minuteString(middle+15)};
  }catch{/* Let the caller correct an unfinished planning window. */}
  return {start:"19:00",end:"19:15"};
}

export default function DailyRestControl({value,from,to,disabled,onChange}:{
  value:DailyRest|undefined;from:string;to:string;disabled:boolean;
  onChange:(next:DailyRest|undefined)=>void;
}){
  return <fieldset className="planner-rest" disabled={disabled}>
    <legend>每日休息时段</legend>
    <label><input type="checkbox" checked={!!value}
      onChange={event=>onChange(event.target.checked?initialRest(from,to):undefined)}/>保留一段休息时间</label>
    {value&&<div className="planner-edit-row">
      <label>休息开始<input type="time" required step={900} value={value.start} min={from} max={to}
        onChange={event=>onChange({...value,start:event.target.value})}/></label>
      <label>休息结束<input type="time" required step={900} value={value.end} min={from} max={to}
        onChange={event=>onChange({...value,end:event.target.value})}/></label>
    </div>}
  </fieldset>;
}
