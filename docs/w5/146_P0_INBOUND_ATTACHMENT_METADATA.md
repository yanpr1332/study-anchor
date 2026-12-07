# P0 MAIL-02: read-only inbound attachment checklist

Recent Inbox offers a per-message “查看附件清单” button. Native consent identifies the cached subject before any network read. Main rechecks the connected account and exact cached header around consent and the response. IMAP uses read-only EXAMINE and fetches only UID and BODYSTRUCTURE for the same UID and UIDVALIDITY.

The preview lists recognized file parts as plain text: filename if available, reported MIME type and transfer-encoded octets, which may differ from decoded file size. It skips inline parts and does not recurse into attached messages. Literal-form, unsupported or oversized structures show an error; they do not cause a fallback to body or file fetch. Some servers may omit filename metadata. See [IMAP BODYSTRUCTURE (RFC 9051)](https://www.rfc-editor.org/rfc/rfc9051.html#name-fetch-response).

The preview is in memory only, never passed to AI or saved in the cache. The feature has no file-download, open-file, HTML rendering, mark-read or send operation. This does not change the separate explicit message-body read. Automated checks use synthetic MIME structures, IMAP transcripts and fixture accounts; real campus service acceptance is still separate.
