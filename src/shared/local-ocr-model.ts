export const OCR_LANGUAGES=["eng","chi_sim","chi_sim+eng"] as const;
export type OcrLanguage=typeof OCR_LANGUAGES[number];
export const OCR_EXTENSIONS=["png","jpg","jpeg"];
