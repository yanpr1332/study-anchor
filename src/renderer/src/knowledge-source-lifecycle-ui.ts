import type {KnowledgeSourceAuditEntry,KnowledgeSourceRefreshRequest}
  from "../../shared/knowledge-model";

/** Only previously checked *changed* sources may be sent for confirmation. */
export function prepareKnowledgeRefresh(
  audit:readonly KnowledgeSourceAuditEntry[],chosen:readonly string[],
):KnowledgeSourceRefreshRequest[]{
  const selected=new Set(chosen);
  return audit.filter(entry=>entry.status==="changed"&&!entry.refreshUnsupported&&
    typeof entry.observedHash==="string"&&selected.has(entry.documentId))
    .map(entry=>({documentId:entry.documentId,expectedRevision:entry.revision,
      observedHash:entry.observedHash!}));
}

/** An identical copy can replace a location even when the old drive still exists. */
export function canRelinkKnowledgeSource(entry:KnowledgeSourceAuditEntry):boolean{
  return !entry.relinkUnsupported&&(entry.status==="missing"||entry.status==="unchanged");
}
