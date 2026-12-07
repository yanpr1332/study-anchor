# P0 MAIL-06: review-only reply suggestions during inbox analysis

When explicitly analyzing selected INBOX mail, opt in to authorized plain-text excerpts and then opt in separately to reply suggestions for one selected message. A single existing per-request prompt review shows the exact inputs and instructions before the model call. The model may recommend a short editable acknowledgment or clarification for each message, or return no draft. There is no automatic inbox scan, background outbound API call, or unsupervised sending.

Output may contain a plain-text body only, with no recipient, subject, attachments, tool action or URL. A review entry stays tied to the cached message that produced it. Cancel, switch accounts, or hide the AI panel to leave the review; expired entries cannot be adopted. Only clicking to use a draft moves that text into the existing composer. Recipients are determined locally, and the normal draft-save and separate native send review still apply.

## Scope audit against main after PR #190

- Mail: local conversation navigation and attachment metadata are in place. Inbound file saving, background proactive suggestions and true campus send/receive acceptance are not covered by this change.
- Campus and third-party connections: guarded connector paths exist for Canvas, jAccount, campus mail, Google, Microsoft and Notion; institution permissions and real accounts still gate formal acceptance.
- Focus: native foreground preview is not launch prevention; actual device recovery and the PRD restriction scenario are not accepted.
- Signed Windows/macOS clean installs, independent two-device conflict recovery, approved model calls and production-like team access controls still require separate evidence. Use [P0 evidence checklists](137_P0_RELEASE_EVIDENCE.md), never CI as a substitute.
