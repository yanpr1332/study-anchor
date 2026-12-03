/** Read-only results. No file paths, credentials, mail bodies, or write scopes. */
export const GLOBAL_SEARCH_GROUPS=["tasks","calendar","knowledge","mail"] as const;
export type GlobalSearchGroup=typeof GLOBAL_SEARCH_GROUPS[number];
export const GLOBAL_SEARCH_LIMIT=8;
type Display={title:string;detail:string|null};
export type GlobalSearchHit=Display&(
  {kind:"tasks";id:string;day:string|null} |
  {kind:"calendar";id:string;day:string;eventKind:"fixed"|"canvas"|"study"} |
  {kind:"knowledge";id:string;ordinal:number|null;revision:number} |
  {kind:"mail";account:string;uidValidity:number;uid:number}
);
export type GlobalSearchSection={
  group:GlobalSearchGroup;
  status:"ready"|"unavailable"|"not-connected";
  hits:GlobalSearchHit[];
  hasMore:boolean;
};
export type GlobalSearchResult={sections:GlobalSearchSection[]};

export function normalizeGlobalSearch(value:string):string{
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu," ").trim();
}
export function parseGlobalSearchQuery(value:unknown):string{
  if(typeof value!=="string"||value.length>120||/[\x00-\x1f\x7f]/u.test(value))
    throw Error("Invalid global search query");
  const normalized=normalizeGlobalSearch(value);
  if(!normalized||normalized.length>120||normalized.split(" ").length>12)
    throw Error("Invalid global search query");
  return normalized;
}

/** Full identity includes the authorized mailbox and the current document revision. */
export function globalSearchHitKey(hit:GlobalSearchHit):string{
  if(hit.kind==="mail")return JSON.stringify([hit.kind,hit.account,hit.uidValidity,hit.uid]);
  if(hit.kind==="knowledge")return JSON.stringify([hit.kind,hit.id,hit.revision,hit.ordinal]);
  if(hit.kind==="calendar")return JSON.stringify([hit.kind,hit.eventKind,hit.id,hit.day]);
  return JSON.stringify([hit.kind,hit.id,hit.day]);
}
