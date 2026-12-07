export const MAIL_EDIT_EXCERPT_MAX=1000;
export const MAIL_EDIT_RESULT_MAX=1800;
export type MailAIEditMode="polish"|"to-zh"|"to-en";
export interface MailAIEditRequest {mode:MailAIEditMode;excerpt:string;allowSendOnce:true}
