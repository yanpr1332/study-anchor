# P0 MAIL-03/09: explicitly chosen mail folder headers

In **其他邮件文件夹**, load the folder list, choose one folder, then pick 1–3 messages. Only those headers are eligible for a one-time AI summary, importance label and category. Review the exact outgoing content and provider before pressing **确认本次发送给模型**. All folders remain excluded from background or automatic AI use.

The folder review holds a five-minute in-memory snapshot tied to the current app window and connected mailbox. Changing folders, clearing the view, signing out, or closing the window invalidates old selections. The snapshot is of the headers shown, not a live mailbox query; refreshing requires opening the folder again. Opaque selection IDs, folder names, message IDs, and mailbox credentials are not sent. No message content, attachment, or unrelated header is fetched for AI; the request uses only the explicitly selected subject, sender and sent date. Results are transient; no server change, task or event creation, or email sending.

The authorization, exact prompt, cancellation and source isolation are tested with synthetic folders and a fake provider. Real-account and GUI acceptance remain separate.
