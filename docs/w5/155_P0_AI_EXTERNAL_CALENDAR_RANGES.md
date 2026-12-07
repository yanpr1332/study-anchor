# P0 AI-05/06: Google and Outlook time ranges in project context

In **项目跨来源联合分析 → 仅授权本次分析**, click **加载外部日历本机时段**. This does not connect or sync a provider. It lists up to 30 nearby events for each already-connected Google/Outlook calendar, from the existing encrypted local snapshots (at most 24 hours old). Pick only the relevant items. The native permission dialog shows the selected ranges; the subsequent prompt preview and separate send confirmation are still required.

Only dates/times and a generated provider label are available to the analysis, never event titles, descriptions, locations, attendees, credentials, event IDs, or the rest of the calendar. Ranges do not prove whether you are free or busy. Timed values in the prompt are UTC and all-day ranges have exclusive end dates. Scope handles last up to five minutes, stay local, and cannot back a persistent grant. A sync, reconnection, disconnect or stale snapshot invalidates the relevant selection; no fallback to old content after invalidation.

Synthetic tests cover encrypted-cache-only access, expiry, exact selected ranges and failed confirmation after source invalidation. Live accounts and desktop acceptance remain separate.
