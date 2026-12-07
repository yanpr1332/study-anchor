# P0 AI-05/06/07: explicit manual calendar context

The AI project cross-source catalog now lists up to 80 nearby manual calendar occurrences (30 days back to 90 days ahead). Each occurrence is separate: adding a grant for it does not cover a series, adjacent items, another project, the rest of the calendar, or free/busy inference. Imported ICS, external connector views and events with a retained mail origin receipt are not selected by the calendar catalog query.

Grant local read and model transmission separately, then select the occurrence for this request and review the full prompt before confirming. The model receives only its title, date and local start/duration; no location, notes, account information, calendar ID or related events. Citation display makes clear that the time is local and is not a task deadline. Edits, removal, grant expiration and revocation invalidate stale pending approvals. The analysis cannot edit the calendar and does not bypass the separate task candidate review.

The local permissions schema moves to v6, preserving permissions and audit entries with pre-migration backup; no events are auto-granted or uploaded. Synthetic tests exercise catalog scoping, dual authorization, narrow prompt content, revocation, edits and legacy database migration. Real model and desktop acceptance remain separate.
