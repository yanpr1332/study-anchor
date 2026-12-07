# P0 MAIL-02: local INBOX conversations

- The next normal INBOX header sync reads `In-Reply-To` and `References` with the existing bounded read-only header fetch. For other folders the header selection is unchanged.
- The cache migration preserves existing headers. Missing hints are filled when corresponding messages reappear in normal sync. Clearing the cache or changing INBOX UIDVALIDITY removes the old hints. Apart from local caching, no server state changes.
- In Recent Inbox, expand “此会话” to see related headers in this same visible list, ordered by mailbox UID (oldest first). Choose a header to focus that mail without opening its body. No matching by subject, and no cross-account, cross-folder, cross-generation or server-wide search. Missing ancestors, duplicate IDs and unsupported IDs cannot create links. Sender-supplied referencing headers are hints, not authenticated authorship or permissions.
- This step does not request message bodies or attachments, contact AI, mark messages read or send mail. Existing explicit body authorization and draft flows are unchanged. Inbound attachment metadata and real campus mailbox acceptance are not delivered here.

## Verify without a mailbox

The shared graph tests use synthetic threads, account/UIDVALIDITY boundaries and malformed references. IMAP transcripts cover folded headers and the unchanged non-INBOX query. The SQLite test upgrades a synthetic legacy cache and checks persistence, account scope and invalidation.
