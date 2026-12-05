import type {KnowledgePassage,KnowledgeSnapshot} from "../../shared/knowledge-model";
import {transcriptEvidenceRange} from "../../shared/timed-transcript";

const audioExtensions=[".wav",".mp3",".m4a",".aac",".ogg",".opus",".flac"];
const videoExtensions=[".mp4",".webm",".ogv"];
export const MEDIA_ACCEPT=[...audioExtensions,...videoExtensions].join(",");
const MAX_MEDIA_BYTES=2*1024*1024*1024;

export function selectedMediaKind(file:Pick<File,"name"|"size">):"audio"|"video"{
  const extension=/\.[a-z0-9]+$/iu.exec(file.name.toLowerCase())?.[0]??"";
  const kind=audioExtensions.includes(extension)?"audio":videoExtensions.includes(extension)?"video":null;
  if(!kind)throw Error("请选择 WAV、MP3、M4A、AAC、OGG、Opus、FLAC、MP4、WebM 或 OGV 文件。");
  if(!Number.isSafeInteger(file.size)||file.size<=0||file.size>MAX_MEDIA_BYTES)
    throw Error("请选择非空且不超过 2 GiB 的本机音视频文件。");
  return kind;
}

export function currentTranscriptRange(snapshot:Pick<KnowledgeSnapshot,"id"|"revision"|"format">,
  passage:Pick<KnowledgePassage,"documentId"|"revision"|"body">|null){
  if(snapshot.format!=="srt"&&snapshot.format!=="vtt")return null;
  if(!passage||passage.documentId!==snapshot.id||passage.revision!==snapshot.revision)return null;
  return transcriptEvidenceRange(passage.body);
}

export function mediaSeekTarget(startMs:number,duration:number):number|null{
  const seconds=startMs/1000;
  return Number.isSafeInteger(startMs)&&seconds>=0&&Number.isFinite(duration)&&seconds<duration?seconds:null;
}
