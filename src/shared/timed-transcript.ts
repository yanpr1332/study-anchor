export type TranscriptFormat="srt"|"vtt";
export interface TranscriptCue { startMs:number;endMs:number;text:string; }
const MAX_CUES=2000;
export const MAX_TRANSCRIPT_CUE_CHARS=16_000;
export interface TranscriptCorrection {
  id:string;
  expectedRevision:number;
  edits:Array<{index:number;text:string}>;
}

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
    if(text.length>MAX_TRANSCRIPT_CUE_CHARS||++parsed>MAX_CUES)
      throw Error("字幕超过 2,000 段或单段长度上限。");
    if(text)cues.push({startMs:start,endMs:end,text});
  }
  if(!cues.length)throw Error("字幕没有带有效时间码的正文。");
  return cues;
}

/** Apply text-only edits to an indexed snapshot, never accept renderer-supplied timings. */
export function correctedTranscript(raw:string,format:TranscriptFormat,edits:unknown):string{
  const cues=parseTimedTranscript(raw,format);
  if(!Array.isArray(edits)||!edits.length||edits.length>cues.length)throw Error("请先修改字幕正文。");
  const replacements=new Map<number,string>();
  let chars=0;
  for(const edit of edits){
    if(!edit||typeof edit!=="object"||Array.isArray(edit)||Object.keys(edit).sort().join(",")!=="index,text"||
      !Number.isInteger(edit.index)||edit.index<0||edit.index>=cues.length||replacements.has(edit.index)||
      typeof edit.text!=="string"||edit.text.length>MAX_TRANSCRIPT_CUE_CHARS)
      throw Error("字幕修订无效或单段长度超限。");
    chars+=edit.text.length;
    if(chars>2*1024*1024)throw Error("字幕修订超过 2 MiB。");
    const value=edit.text.replace(/\r\n?/gu,"\n").trim();
    if(!value||/\n[ \t]*\n|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uD800-\uDFFF]/u.test(value))
      throw Error("字幕第 "+(edit.index+1)+" 段不能留空、含空白行或无效字符。");
    if(value!==cues[edit.index].text)replacements.set(edit.index,value);
    else throw Error("字幕第 "+(edit.index+1)+" 段正文未修改。");
  }
  for(const [index,value] of replacements)cues[index].text=value;
  // WebVTT requires time order. Keep source order for cues with equal starts.
  if(format==="vtt")cues.sort((a,b)=>a.startMs-b.startMs);
  const stamp=(ms:number)=>format==="srt"?transcriptTimestamp(ms).replace(".",","):transcriptTimestamp(ms);
  const body=cues.map((cue,i)=>{
    // Removing display markup on import can leave an empty line. Cue blocks
    // cannot contain such separators in the portable copy.
    const text=cue.text.replace(/\n(?:[ \t]*\n)+/gu,"\n").replace(/&/gu,"&amp;").replace(/</gu,"&lt;").replace(/>/gu,"&gt;");
    return (format==="srt"?String(i+1)+"\n":"")+stamp(cue.startMs)+" --> "+stamp(cue.endMs)+"\n"+text;
  }).join("\n\n");
  const output=(format==="vtt"?"WEBVTT\n\n":"")+body+"\n";
  if(new TextEncoder().encode(output).byteLength>2*1024*1024)throw Error("校正后的字幕超过 2 MiB。");
  return output;
}

export function transcriptCueHeader(cue:Pick<TranscriptCue,"startMs"|"endMs">):string{
  return "["+transcriptTimestamp(cue.startMs)+" --> "+transcriptTimestamp(cue.endMs)+"]";
}
const evidenceTiming=/^\[(\d{2,3}:[0-5]\d:[0-5]\d\.\d{3}) --> (\d{2,3}:[0-5]\d:[0-5]\d\.\d{3})\]\n/u;

export function transcriptEvidenceRange(body:string):Pick<TranscriptCue,"startMs"|"endMs">|null{
  const match=evidenceTiming.exec(body);
  if(!match)return null;
  const startMs=time(match[1],"vtt"),endMs=time(match[2],"vtt");
  return startMs!==null&&endMs!==null&&endMs>startMs?{startMs,endMs}:null;
}

export function excerptWithTranscriptTime(body:string,start:number):string{
  const at=evidenceTiming.exec(body)?.[0];
  if(!at||start===0)return body.slice(start,start+500);
  return at+body.slice(Math.max(start,at.length),Math.max(start,at.length)+500-at.length);
}
