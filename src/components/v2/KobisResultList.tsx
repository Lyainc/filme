import type { CSSProperties } from 'react';
import type { KobisMovie } from '@/types';
import { formatDate, openDtToIso } from '@/utils/dateFormat';
import { cn } from '@/utils/cn';
import { pressableVariants } from '@/components/ui/variants';
import { Eyebrow } from './Eyebrow';

// 제목 입력에서 Tab으로 각 후보에 접근할 수 있도록 버튼의 기본 포커스 순서를 유지한다.
export function KobisResultList({
  results,
  onSelect,
  className,
  style,
}: {
  results: KobisMovie[];
  onSelect: (movie: KobisMovie) => void;
  className: string;
  style: CSSProperties;
}) {
  return (
    <ul role="listbox" aria-label="검색 결과" className={`overflow-y-auto ${className}`} style={style}>
      {results.map((movie) => (
        <li key={movie.movieCd} role="option" aria-selected={false}>
          <button
            type="button"
            onClick={() => onSelect(movie)}
            data-touch="44"
            className={cn(pressableVariants(), 'block w-full border-b border-hair px-4 py-3 text-left transition-colors last:border-0 hover:bg-accent-soft')}
          >
            <div className="text-body font-medium text-ink">{movie.movieNm}</div>
            {/* 동명·유사 제목 판별용 — 장편/단편/옴니버스, 감독, 개봉 여부(#476 ac2). */}
            {/* 조각을 배열로 모아 filter→join한다 — 조각마다 ' · '를 앞에 붙이면 typeNm이
                빠진 malformed 응답에서 선행 구분자만 남는다. directors는 KOBIS 응답 실측상 항상
                배열이지만(#476), 외부 API 응답이라 런타임 검증 없이 캐스팅만 거치므로
                (useKobisSearch.ts) 누락 시 크래시 대신 폴백한다(PR #478 리뷰 P1). */}
            <Eyebrow as="div" tone="faint" className="mt-1">
              {[
                movie.typeNm,
                movie.directors?.length ? movie.directors.map((d) => d.peopleNm).join(', ') : '감독 없음',
                movie.prdtStatNm,
              ].filter(Boolean).join(' · ')}
            </Eyebrow>
            <Eyebrow as="div" tone="faint" className="mt-0.5">
              {movie.openDt && formatDate(openDtToIso(movie.openDt), 'kr-compact', 'date')}
              {movie.genreAlt ? ` · ${movie.genreAlt.split(',')[0]}` : ''}
              {movie.nationAlt ? ` · ${movie.nationAlt}` : ''}
            </Eyebrow>
          </button>
        </li>
      ))}
    </ul>
  );
}
