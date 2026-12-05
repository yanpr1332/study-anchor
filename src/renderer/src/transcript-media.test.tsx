import {readFileSync} from "node:fs";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,expect,it} from "vitest";
import type {KnowledgePassage,KnowledgeSnapshot} from "../../shared/knowledge-model";
import {transcriptCueHeader} from "../../shared/timed-transcript";
import TranscriptMediaPlayer from "./TranscriptMediaPlayer";
import {currentTranscriptRange,MEDIA_ACCEPT,mediaSeekTarget,selectedMediaKind} from "./transcript-media";

const snapshot:KnowledgeSnapshot={
  id:"doc",title:"lecture",format:"srt",contentHash:"hash",byteLength:200,chunkCount:3,importedAt:"",updatedAt:"",
  revision:2,pageCount:null,sourcePath:"file:///private/lecture.srt",text:"caption data",
};
const range={startMs:61_234,endMs:64_857};
const passage:KnowledgePassage={documentId:snapshot.id,documentTitle:snapshot.title,ordinal:1,revision:2,
  pageNumber:null,body:transcriptCueHeader(range)+"\nText from the selected cue."};

describe("selection-scoped caption playback",()=>{
  it("offers a picker but does not attach a player, URL, file path or autoplay on import",()=>{
    const html=renderToStaticMarkup(createElement(TranscriptMediaPlayer,{snapshot,passage,disabled:false}));
    expect(html).toContain('type="file"');
    expect(html).toContain('accept="'+MEDIA_ACCEPT+'"');
    expect(html).toContain("00:01:01.234 至 00:01:04.857");
    expect(html).not.toMatch(/<audio|<video|\bsrc=|autoplay|file:\/\/|lecture\.srt/iu);
  });

  it("uses trusted current source ranges, never prose or another document/revision",()=>{
    expect(currentTranscriptRange(snapshot,passage)).toEqual(range);
    expect(currentTranscriptRange({...snapshot,format:"vtt"},passage)).toEqual(range);
    expect(currentTranscriptRange({...snapshot,format:"text"},passage)).toBeNull();
    expect(currentTranscriptRange(snapshot,{...passage,documentId:"another"})).toBeNull();
    expect(currentTranscriptRange(snapshot,{...passage,revision:1})).toBeNull();
    expect(currentTranscriptRange(snapshot,{...passage,body:"Caption\n"+passage.body})).toBeNull();
    expect(currentTranscriptRange(snapshot,{...passage,body:"[00:00:02.123 --> 00:00:01.000]\nInverted"})).toBeNull();
  });

  it("seeks in seconds from milliseconds, never clamps an unavailable start",()=>{
    expect(mediaSeekTarget(range.startMs,65)).toBe(61.234);
    expect(mediaSeekTarget(0,65)).toBe(0);
    expect(mediaSeekTarget(65_000,65)).toBeNull();
    expect(mediaSeekTarget(90_000,65)).toBeNull();
    for(const duration of [NaN,Infinity,0,-1])expect(mediaSeekTarget(100,duration)).toBeNull();
    for(const start of [-1,0.1,NaN,Infinity])expect(mediaSeekTarget(start,65)).toBeNull();
  });

  it("only accepts named media types and bounded nonempty files",()=>{
    expect(selectedMediaKind({name:"课录.WAV",size:100})).toBe("audio");
    expect(selectedMediaKind({name:"课录.WEBM",size:100})).toBe("video");
    for(const name of ["audio.m3u8","audio.wav.html","track.vtt","cloud.url"])
      expect(()=>selectedMediaKind({name,size:100})).toThrow("请选择");
    for(const size of [0,-1,NaN,2*1024*1024*1024+1])
      expect(()=>selectedMediaKind({name:"lecture.wav",size})).toThrow("不超过 2 GiB");
  });

  it("permits only blob media in CSP and does not permit blob scripts",()=>{
    const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
    const policy=html.match(/Content-Security-Policy" content="([^"]+)/u)?.[1];
    const directives=policy?.split(";").map(value=>value.trim())??[];
    expect(directives.filter(value=>value.startsWith("media-src "))).toEqual(["media-src blob:"]);
    expect(directives.filter(value=>value.startsWith("script-src "))).toEqual(["script-src 'self'"]);
  });
});
