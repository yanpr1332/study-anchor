import {useState,type FormEvent} from "react";
import type {KnowledgeSnapshot} from "../../shared/knowledge-model";
import {MAX_TRANSCRIPT_CUE_CHARS,parseTimedTranscript,transcriptTimestamp,type TranscriptCue} from "../../shared/timed-transcript";

export default function TranscriptCorrectionEditor({snapshot,disabled,perform,onSaved}:{
  snapshot:KnowledgeSnapshot;
  disabled:boolean;
  perform:(fn:()=>Promise<void>)=>Promise<void>;
  onSaved:()=>void;
}){
  const [cues,setCues]=useState<TranscriptCue[]|null>(null);
  const [at,setAt]=useState(0);
  const [drafts,setDrafts]=useState<Record<number,string>>({});
  const format=snapshot.format;
  if(format!=="srt"&&format!=="vtt")return null;
  function close(){
    setCues(null);setAt(0);setDrafts({});
  }
  if(!cues)return <button className="small-button" type="button" disabled={disabled}
    onClick={()=>void perform(async()=>setCues(parseTimedTranscript(snapshot.text,format)))}>
    校正字幕正文
  </button>;

  const cue=cues[at];
  const edits=Object.entries(drafts).flatMap(([key,text])=>{
    const index=Number(key);
    return text.trim()===cues[index].text?[]:[{index,text}];
  });
  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||!edits.length)return;
    void perform(async()=>{
      const result=await window.desktop.knowledge.exportTranscript({
        id:snapshot.id,expectedRevision:snapshot.revision,edits,
      });
      if(result.saved){close();onSaved();}
    });
  }

  return <form className="kb-card-form" aria-label="校正字幕正文" onSubmit={save}>
    <p className="privacy-note">只改正文，时间码不变。另存副本不包含样式或元数据；
      切换资料或取消编辑会丢弃尚未保存的修改。</p>
    <label>字幕段落<select value={at} disabled={disabled} onChange={e=>setAt(Number(e.target.value))}>
      {cues.map((item,index)=><option key={index} value={index}>
        {"第 "+(index+1)+" 段 · "+transcriptTimestamp(item.startMs)}
        {Object.hasOwn(drafts,index)?" · 已编辑":""}
      </option>)}
    </select></label>
    <div className="button-row">
      <button className="small-button" type="button" disabled={disabled||at===0}
        onClick={()=>setAt(at-1)}>上一段</button>
      <button className="small-button" type="button" disabled={disabled||at===cues.length-1}
        onClick={()=>setAt(at+1)}>下一段</button>
    </div>
    <p role="status">{transcriptTimestamp(cue.startMs)} 至 {transcriptTimestamp(cue.endMs)}
      {" · "+edits.length+" 段待保存"}</p>
    <label>本段正文<textarea value={drafts[at]??cue.text} disabled={disabled}
      maxLength={MAX_TRANSCRIPT_CUE_CHARS} rows={5}
      onChange={e=>{
        const value=e.target.value;
        setDrafts(previous=>{
          const next={...previous};
          if(value===cue.text)delete next[at];
          else next[at]=value;
          return next;
        });
      }}/></label>
    <div className="button-row">
      <button className="primary-button" type="submit" disabled={disabled||!edits.length||edits.some(e=>!e.text.trim())}>
        另存校正副本
      </button>
      <button className="secondary-button" type="button" disabled={disabled} onClick={close}>取消编辑</button>
    </div>
  </form>;
}
