# P0 AI-06/07: single-request context permission

In **项目跨来源联合分析**, select **仅授权本次分析**, choose up to six personal tasks or manually entered calendar events, and enter a question. A native dialog identifies the project and selected sources. Only after allowing that bounded read-only action does the exact provider prompt become available for inspection and separate send confirmation.

This authority belongs to the original app window, one project, the exact selected source revisions and one prompt. It ends on cancellation, timeout, archive, project permission change or successful use. It never creates, revives or extends a session or durable grant. It may use only task title, due date and priority and manually entered calendar title and civil time; no descriptions, calendar notes, email, Canvas, documents, or task drafts. A record of local/remote authorization, but no source IDs or text, is added to the local project audit. Existing permission modes are unchanged.

Synthetic tests exercise missing consent, unsupported sources, one-time use, cross-window rejects, changes during the dialog, expiry, archive, and original grant preservation. Native GUI/provider acceptance is separate.
