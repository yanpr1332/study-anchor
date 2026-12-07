# P0 MAIL-03: save corrected triage locally

Open **本机整理** next to an inbox message to write, revisit, or delete its own short summary, importance and category. From an AI result, correct the fields and choose **核对并保存更正到本机**. An existing note is loaded first; choosing the current suggestion does not overwrite it until you click Save. This feature works without AI consent or a provider for manual edits.

The device's OS-backed encryption protects these three fields at rest; the application will not fall back to plaintext. The note is bound to the connected account, INBOX UIDVALIDITY + UID and the exact cached header. Revision checks stop one open editor from overwriting another. Cache eviction, mailbox reset, contradictory source metadata or disconnect removes the active local note; backups taken earlier can retain encrypted historical data. Transferring an encrypted backup to another system may leave saved notes unreadable.

No mail body, attachment, draft, or task is written by this feature. It never fetches content, submits mail, calls a model, writes to a server or modifies read status. Synthetic tests cover restart, per-account isolation, cached metadata changes, UIDVALIDITY changes, unavailable encryption, conflicts and disconnect. Real Windows/macOS user workflows remain part of consolidated acceptance.
