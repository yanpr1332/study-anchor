export const ASR_LANGUAGES=["auto","zh","en"] as const;
export type AsrLanguage=typeof ASR_LANGUAGES[number];
export type AsrResult="saved"|"cancelled";
