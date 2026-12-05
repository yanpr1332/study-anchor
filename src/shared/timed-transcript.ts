export type TranscriptFormat="srt"|"vtt";
export interface TranscriptCue { startMs:number;endMs:number;text:string; }
const MAX_CUES=2000;
const MAX_CUE_CHARS=16_000;

function time(raw:string,format:TranscriptFormat):number|null{
  const re=format==="srt"?/^(\d{2,3}):([0-5]\d):([0-5]\d),(\d{3})$/u:
    /^(?:(\d{2,3}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/u;
  const m=re.exec(raw);
  return m?((Number(m[1]??0)*60+Number(m[2]))*60+Number(m[3]))*1000+Number(m[4]):null;
}

export function transcriptTimestamp(ms:number):string{
  const hours=Math.floor(ms/3_600_000),minutes=Math.floor(ms/60_000)%60,seconds=Math.floor(ms/1000)%60;
  return [hours,minutes,seconds].map(value=>String(value).padStart(2,"0")).join(":")+
    "."+String(ms%1000).padStart(3,"0");
}

function plainCaption(value:string):string{
  return value
    // Recognized caption markup is only visual; never interpret it as HTML.
    .replace(/<\/?(?:b|i|u|ruby|rt|font)(?:[ \t]+[^<>\n]*)?>|<\/?(?:c|v|lang)(?:[.\w-]+)?(?:[ \t]+[^<>\n]*)?>|<(?:(?:\d{2,3}):)?[0-5]\d:[0-5]\d\.\d{3}>/giu,"")
    .replace(/&(amp|lt|gt|nbsp|lrm|rlm);/gu,(_,name:string)=>
      ({amp:"&",lt:"<",gt:">",nbsp:" ",lrm:"",rlm:""} as Record<string,string>)[name])
    .trim();
}

/** A bounded UTF-8 plain-text subset of SRT/WebVTT. Unsupported or malformed
 * timing is rejected, never guessed. Skips WebVTT comments/style/region blocks. */
export function parseTimedTranscript(raw:string,format:TranscriptFormat):TranscriptCue[]{
  if(raw.length>2*1024*1024||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(raw))
    throw Error("字幕文本超限或不是有效的纯文本。");
  const blocks=raw.replace(/^\uFEFF/u,"").replace(/\r\n?/gu,"\n")
    .trim().split(/\n(?:[ \t]*\n)+/u);
  if(format==="vtt"){
    const header=blocks.shift();
    if(!header||!/^WEBVTT(?:[ \t][^\n]*)?(?:\n|$)/u.test(header)||header.includes("-->"))
      throw Error("VTT 缺少有效的 WEBVTT 文件头。");
  }
  const cues:TranscriptCue[]=[];
  let parsed=0;
  for(const [i,block] of blocks.entries()){
    if(format==="vtt"&&/^(?:NOTE(?:[ \t]|\n|$)|STYLE(?:\n|$)|REGION(?:\n|$))/u.test(block))continue;
    const lines=block.split("\n");
    let timing=lines.shift()?.trim()??"";
    if(!timing.includes("-->")&&(format==="vtt"||/^\d{1,7}$/u.test(timing)))
      timing=lines.shift()?.trim()??"";
    const matched=/^(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t]+([^\n]*))?$/u.exec(timing);
    const start=matched?time(matched[1],format):null,end=matched?time(matched[2],format):null;
    if(!matched||start===null||end===null||end<=start||
      (format==="srt"&&matched[3])||matched[3]?.includes("-->"))
      throw Error("字幕第 "+(i+1)+" 块的时间码无效，未写入索引。");
    const text=plainCaption(lines.join("\n"));
    if(text.length>MAX_CUE_CHARS||++parsed>MAX_CUES)
      throw Error("字幕超过 2,000 段或单段长度上限。");
    if(text)cues.push({startMs:start,endMs:end,text});
  }
  if(!cues.length)throw Error("字幕没有带有效时间码的正文。");
  return cues;
}

export function transcriptCueHeader(cue:Pick<TranscriptCue,"startMs"|"endMs">):string{
  return "["+transcriptTimestamp(cue.startMs)+" --> "+transcriptTimestamp(cue.endMs)+"]";
}
export function excerptWithTranscriptTime(body:string,start:number):string{
  const at=/^\[\d{2,3}:[0-5]\d:[0-5]\d\.\d{3} --> \d{2,3}:[0-5]\d:[0-5]\d\.\d{3}\]\n/u.exec(body)?.[0];
  if(!at||start===0)return body.slice(start,start+500);
  return at+body.slice(Math.max(start,at.length),Math.max(start,at.length)+500-at.length);
}
