import type {KnowledgeShareAudience,KnowledgeShareKind} from "./team-knowledge";
export const COLLECTION_MIN_ENTRIES=2;
export const COLLECTION_MAX_ENTRIES=6;
export const COLLECTION_MAX_ACTIVE=12;
export const COLLECTION_TITLE_LIMIT=100;
export const COLLECTION_EXCERPT_LIMIT=2500;
export interface CollectionSource {sourceKind:KnowledgeShareKind;sourceId:string;}
export interface CollectionSelection {title:string;audience:KnowledgeShareAudience;sources:CollectionSource[];}
export interface CollectionEntry {sourceKind:KnowledgeShareKind;title:string;excerpt:string;}
export interface CollectionText {title:string;audience:KnowledgeShareAudience;entries:CollectionEntry[];}
export interface CollectionPreview extends CollectionText {truncated:boolean[];digest:string;}
export interface TeamKnowledgeCollection extends CollectionText {id:string;authorId:string;createdAt:string;}
export type CollectionRequest={kind:"list"}|{kind:"withdraw";id:string}|
  {kind:"share";id:string;selection:CollectionSelection;digest:string};
export type CollectionResult={kind:"ready";accountId:string;items:TeamKnowledgeCollection[]}|
  {kind:"unavailable"|"unknown"|"full"};
