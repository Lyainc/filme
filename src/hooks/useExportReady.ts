import type { PhototicketState } from '@/types';

interface CanExportParams {
  title: string;
  titleOg: string;
  releaseDate?: string;
}

type ExportField = 'title' | 'releaseDate';

// 포스터는 완료 조건이 아니다(#631 D3) — 포스터 없이도 단색 바탕 티켓이 성립하므로 제목·개봉연도만 본다.
// 표시 여부(fieldVisibility)와는 별개다 — 개봉일을 티켓에서 숨겨도 저장엔 연도가 필요하다(#776).
export function missingExportFields({ title, releaseDate }: CanExportParams): ExportField[] {
  const missing: ExportField[] = [];
  if (title.trim().length === 0) missing.push('title');
  if ((releaseDate ?? '').trim().length < 4) missing.push('releaseDate');
  return missing;
}

// 완료 실패 안내는 실제로 빈 항목만 말한다(#826 E-03) — 하나만 비었는데 둘 다 요구하면 이미 채운 행을 다시 찾게 된다.
// 판정(missingExportFields)과 문구가 한 결과에서 나와야 안내와 정보 모드의 앰버 행이 어긋나지 않는다.
/** 완료를 막는 이유 한 줄. 막히지 않았으면 빈 문자열. */
export function exportBlockedMessage(info: CanExportParams): string {
  const missing = missingExportFields(info);
  const title = missing.includes('title');
  const year = missing.includes('releaseDate');
  if (title && year) return '제목과 개봉연도를 입력해 주세요';
  if (title) return '제목을 입력해 주세요';
  if (year) return '개봉연도를 입력해 주세요';
  return '';
}

export function canExport(info: CanExportParams): boolean {
  return missingExportFields(info).length === 0;
}

interface UseExportReadyOptions {
  state: PhototicketState;
}

/**
 * 필수 입력(제목·개봉연도)이 채워져 결과를 내보낼 수 있는지.
 * 결과는 별도 화면이 아니라 같은 페이지 위에 뜨는 rail/바텀시트로 표시되므로
 * 화면 전환·sessionStorage 복원 로직은 없다(파생 boolean 하나로 충분).
 */
export function useExportReady({ state }: UseExportReadyOptions): boolean {
  return canExport({
    title: state.movieInfo.title,
    titleOg: state.movieInfo.titleOg,
    releaseDate: state.movieInfo.releaseDate,
  });
}
