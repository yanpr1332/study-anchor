import {useCallback,useEffect,useRef,useState,type ChangeEvent,type SyntheticEvent} from "react";
import type {KnowledgePassage,KnowledgeSnapshot} from "../../shared/knowledge-model";
import {transcriptTimestamp} from "../../shared/timed-transcript";
import {currentTranscriptRange,MEDIA_ACCEPT,mediaSeekTarget,selectedMediaKind} from "./transcript-media";

type MediaSelection={file:File;kind:"audio"|"video"};

export default function TranscriptMediaPlayer({snapshot,passage,disabled}:{
  snapshot:KnowledgeSnapshot;passage:KnowledgePassage|null;disabled:boolean;
}){
  const [selected,setSelected]=useState<MediaSelection|null>(null);
  const [source,setSource]=useState<{selection:MediaSelection;url:string}|null>(null);
  const [duration,setDuration]=useState<number|null>(null);
  const [error,setError]=useState("");
  const player=useRef<HTMLMediaElement|null>(null);
  const bindPlayer=useCallback((node:HTMLMediaElement|null)=>{
    // A removed media element may keep playing while its reference is alive.
    if(!node)player.current?.pause();
    player.current=node;
  },[]);
  const active=source?.selection===selected?source:null;
  const range=currentTranscriptRange(snapshot,passage);
  const target=range&&duration!==null?mediaSeekTarget(range.startMs,duration):null;

  useEffect(()=>{
    if(!selected)return;
    // The opaque URL is scoped to the picker-selected File, not a subtitle path or URL.
    const url=URL.createObjectURL(selected.file);
    setSource({selection:selected,url});
    return ()=>URL.revokeObjectURL(url);
  },[selected]);

  function select(event:ChangeEvent<HTMLInputElement>){
    const file=event.currentTarget.files?.item(0);
    event.currentTarget.value="";
    if(!file)return;
    try{
      const kind=selectedMediaKind(file);
      player.current?.pause();
      setDuration(null);setError("");setSelected({file,kind});
    }catch(reason){setError(reason instanceof Error?reason.message:"无法选择媒体文件。");}
  }

  function clear(){
    player.current?.pause();
    setSelected(null);setSource(null);setDuration(null);setError("");
  }

  function metadata(event:SyntheticEvent<HTMLMediaElement>){
    if(player.current!==event.currentTarget)return;
    const value=event.currentTarget.duration;
    setDuration(Number.isFinite(value)&&value>0?value:null);
  }

  function mediaError(event:SyntheticEvent<HTMLMediaElement>){
    if(player.current!==event.currentTarget)return;
    clear();
    setError("无法读取或解码该文件。请试试 WAV 录音或其他受支持的音视频。");
  }

  function seek(){
    const element=player.current;
    if(!element||!range||!active||disabled||element.readyState<1)return;
    const start=mediaSeekTarget(range.startMs,element.duration);
    if(start===null)return;
    try{
      element.pause();
      element.currentTime=start;
      setError("");
    }catch{setError("当前媒体无法跳转。请确认文件可读并支持拖动进度。");}
  }

  const mediaProps=active?{
    src:active.url,preload:"metadata",controls:true,disableRemotePlayback:true,
    onLoadedMetadata:metadata,onDurationChange:metadata,onError:mediaError,
    controlsList:"nodownload noremoteplayback",className:"kb-local-media",
    "aria-label":"所选本机媒体",
  }:null;
  return <section className="kb-card-form" aria-label="按字幕定位本机媒体">
    <label>选择配套的本机录音或视频<input type="file" accept={MEDIA_ACCEPT} onChange={select} disabled={disabled}/></label>
    <p className="privacy-note">选取与字幕时间轴对应的文件。只在此处播放，不上传、不保存媒体关联，也不自动转写。</p>
    {selected&&<div className="button-row">
      <span>{selected.file.name}</span>
      <button type="button" className="small-button" onClick={clear}>移除本次媒体</button>
    </div>}
    {mediaProps&&(active?.selection.kind==="video"?
      <video key={active.url} ref={bindPlayer} {...mediaProps} disablePictureInPicture playsInline/>:
      <audio key={active?.url} ref={bindPlayer} {...mediaProps}/>)}
    {range&&<p role="status">当前字幕片段：{transcriptTimestamp(range.startMs)} 至 {transcriptTimestamp(range.endMs)}。
      {duration!==null&&target===null?" 起点超出媒体时长，请确认录音和字幕是否配套。":""}</p>}
    {active&&duration===null&&<p className="privacy-note">正在读取时长，或此文件不支持字幕定位。</p>}
    {active&&<button type="button" className="small-button" disabled={disabled||target===null} onClick={seek}>
      跳到当前字幕起点（不自动播放）
    </button>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
