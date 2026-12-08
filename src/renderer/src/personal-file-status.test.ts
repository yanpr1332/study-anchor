import {describe,expect,it} from "vitest";
import type {PersonalFilesOverview,RemotePersonalFile,StagedPersonalFile}
  from "../../shared/personal-file-sync";
import {MAX_SYNC_FILE_COUNT} from "../../shared/personal-file-sync";
import {pendingFileStatus} from "./personal-file-status";

const pending:StagedPersonalFile={
  fileId:"id",filename:"notes.md",sha256:"a".repeat(64),byteLength:4,baseVersion:1,
};
const remote:RemotePersonalFile={
  fileId:pending.fileId,filename:"original.md",sha256:"b".repeat(64),byteLength:5,
  version:1,updatedAt:"2026-11-25T00:00:00.000Z",
};
const data=(rows:RemotePersonalFile[],cloudAvailable=true):PersonalFilesOverview=>({
  pending:[pending],remote:rows,cloudAvailable,localLinks:[],
});

describe("personal file panel pending status",()=>{
  it("does not infer an empty directory, a deletion or a conflict from an unverified list",()=>{
    expect(pendingFileStatus(pending,data([],false))).toEqual({kind:"unverified"});
    expect(pendingFileStatus(pending,data([remote],false))).toEqual({kind:"unverified"});
    expect(pendingFileStatus(pending,data([]))).toEqual({kind:"missing"});
  });
  it("separates a reviewed base, an actual conflict, and same-content acknowledgement",()=>{
    expect(pendingFileStatus(pending,data([remote]))).toMatchObject({kind:"ready"});
    expect(pendingFileStatus(pending,data([{...remote,version:2}]))).toMatchObject({kind:"conflict"});
    expect(pendingFileStatus(pending,data([{...remote,version:2,filename:pending.filename,
      sha256:pending.sha256,byteLength:pending.byteLength}]))).toMatchObject({kind:"matches"});
  });
  it("only applies the known cloud file capacity to new files",()=>{
    const full=Array.from({length:MAX_SYNC_FILE_COUNT},(_,index)=>({...remote,fileId:String(index)}));
    const newItem={...pending,baseVersion:0};
    expect(pendingFileStatus(newItem,data([]))).toEqual({kind:"new"});
    expect(pendingFileStatus(newItem,data(full))).toEqual({kind:"quota"});
    expect(pendingFileStatus(pending,data([remote,...full.slice(1)]))).toMatchObject({kind:"ready"});
  });
});
