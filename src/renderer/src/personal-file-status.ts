import type {PersonalFilesOverview, RemotePersonalFile, StagedPersonalFile}
  from "../../shared/personal-file-sync";
import {MAX_SYNC_FILE_COUNT} from "../../shared/personal-file-sync";

export type PendingFileStatus =
  | {kind:"unverified"}
  | {kind:"new"|"quota"|"missing"}
  | {kind:"ready"|"matches"|"conflict";remote:RemotePersonalFile};

/** A missing result is meaningful only from a freshly verified owner directory. */
export function pendingFileStatus(item:StagedPersonalFile, data:PersonalFilesOverview):PendingFileStatus{
  if(!data.cloudAvailable)return {kind:"unverified"};
  const remote=data.remote.find(row=>row.fileId===item.fileId);
  if(remote){
    if(remote.sha256===item.sha256&&remote.filename===item.filename&&remote.byteLength===item.byteLength)
      return {kind:"matches",remote};
    return item.baseVersion===remote.version ? {kind:"ready",remote} : {kind:"conflict",remote};
  }
  if(item.baseVersion>0)return {kind:"missing"};
  return {kind:data.remote.length>=MAX_SYNC_FILE_COUNT?"quota":"new"};
}
