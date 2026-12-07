# P0 AI-05/06: explicit team task status in one context request

In **项目跨来源联合分析 → 仅授权本次分析**, find your current cloud account's groups, select one, and load up to 30 tasks for which you're the primary assignee. Choose the rows to use, approve the read-only action in the native dialog, and separately confirm the exact model prompt. Status and due date of the selected tasks are the only team evidence transmitted. Local labels aid source review but names, task titles, IDs, participants, chat, files and comments are not sent.

Main uses the existing authenticated user's scoped read-only task endpoint and server row permissions. It re-fetches precisely the selected rows before provider dispatch to detect removed access, reassignment and changed values. There is no disk or offline cache fallback, no durable grant, team change, or task creation. The temporary scope expires after five minutes and is cleared on reselect, cancellation, account transition and window close.

Only synthetic tests were run for access, metadata scope, and cancellation. Real team environments and provider workflows are part of formal acceptance.
