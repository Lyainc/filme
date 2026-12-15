/**
 * OCR 라우트(api/ocr)가 부르는 Google 모델 id. A/B 하네스(scripts/ab-ocr-model.ts)도 이 값을
 * 키로 써서 프로덕션 모델과 같은 모델을 잰다. 바꾸면 ratelimit.ts의 shared 한도(무료 티어
 * 기준)와 ocr-pipeline SKILL의 실측 기준 모델을 같이 확인할 것.
 */
export const OCR_MODEL_ID = 'gemini-3.5-flash-lite';
