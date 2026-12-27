import { openDtToIso } from '@/utils/dateFormat';
import type { MovieInfo } from '@/types';

interface KobisNation {
  nationNm: string;
}

interface KobisActor {
  peopleNm: string;
  peopleNmEn: string;
}

export interface KobisMovieInfo {
  nations?: KobisNation[];
  actors?: KobisActor[];
  showTm?: string;
}

/**
 * KOBIS movie detail → 티켓용 actors/runtime 문자열.
 *
 * - actors: 비한국 영화면 영문명(peopleNmEn) 우선, 없으면 한글명. 한국 영화는 한글명.
 *   빈 항목은 제외(filter)해 ", ," 잔재를 막는다.
 * - runtime: showTm이 있으면 "NN MIN".
 *
 * triggerKobisLookup과 useKobisSearch의 selectMovie 양쪽이 호출 — 추출 규칙을
 * 한 곳에서만 관리한다.
 */
export function extractKobisActorsRuntime(info: KobisMovieInfo): { actors: string; runtime: string } {
  const isKorean = info.nations?.some((n) => n.nationNm === '한국') ?? false;
  const actors =
    info.actors
      ?.map((a) => (!isKorean && a.peopleNmEn ? a.peopleNmEn : a.peopleNm))
      .filter(Boolean)
      .join(', ') ?? '';
  const runtime = info.showTm ? `${info.showTm} MIN` : '';
  return { actors, runtime };
}

interface KobisListMovie {
  movieCd: string;
  movieNm: string;
  movieNmEn: string;
  openDt: string;
}

/**
 * title → in-flight/완료된 lookup Promise. 동일 티켓 재업로드나 동시 호출 시
 * search+detail 재실행을 막는다(모듈 스코프 dedup). 검색 실패/무매치({ title }만
 * 반환)와 상세 조회 실패는 캐시에 남기지 않아 재시도를 허용한다.
 */
const lookupCache = new Map<string, Promise<Partial<MovieInfo>>>();

/** 테스트/리셋용 — dedup 캐시 비우기. */
export function clearKobisLookupCache(): void {
  lookupCache.clear();
}

/**
 * Look up a movie title via the KOBIS search + detail APIs.
 *
 * - Exactly 1 result  → full enrichment: title, titleOg, releaseDate, actors, runtime
 * - 0 or 2+ results  → { title } only; detail is NOT fetched (overkill-match guard)
 *
 * Shares actors/runtime extraction with useKobisSearch's selectMovie via
 * extractKobisActorsRuntime. Never throws: a search failure returns { title }, a detail
 * failure keeps the search result (movieCd, titleOg, releaseDate).
 *
 * 모듈 스코프 dedup: 같은 title은 in-flight/완료 Promise를 재사용.
 */
export function triggerKobisLookup(title: string): Promise<Partial<MovieInfo>> {
  const cached = lookupCache.get(title);
  if (cached) return cached;

  const promise = fetchKobisLookup(title).then((result) => {
    // enrichment 없이 title만 돌아온 경우(실패·무매치·다중매치)는 캐시에서 제거 → 재시도 허용
    if (Object.keys(result).length <= 1) lookupCache.delete(title);
    return result;
  });
  lookupCache.set(title, promise);
  return promise;
}

/** 띄어쓰기와 문장부호만 다른 제목('듄: 파트 2' · '듄 파트2')은 같은 영화로 본다. */
const compactTitle = (title = '') => title.replace(/[\s:;,.·!?~'"‘’“”()[\]\-–—]/g, '').toLowerCase();

const DETAIL_FIELDS = ['titleOg', 'releaseDate', 'actors', 'runtime', 'reissueDate'] as const;

/**
 * 자동입력이나 직접 고르기가 **다른 영화**면, 결과에 없는 칸을 빈 값으로 실어 이전 영화의 원제 · 개봉일 · 출연 · 러닝타임 ·
 * 재개봉 표시 · 재개봉일이 새 제목 밑에 남지 않게 한다(#871 · #876). 상세 조회가 실패해 모르는 칸도 이전 영화의 값인 건 확실하니 같이 비운다.
 *
 * 비우지 않는 것 — 같은 영화를 다시 인식했거나 이전 영화가 없던 티켓(직접 입력한 값을 지킨다), 그리고 조회를 시작한 뒤
 * 사용자가 고친 칸(atLookup과 다르다). 이전 movieCd가 없으면(직접 입력한 제목) 제목으로 가른다.
 *
 * 무매칭(movieCd 없음)은 제목으로만 가르고, 포함 관계('듄' · '듄: 파트 2')면 확신할 수 없어 둔다. 제목이 바뀌면
 * `movieCd: undefined`를 명시해 되돌리기 스냅샷이 이전 movieCd를 쥐게 한다(#871).
 */
export function clearPreviousMovie(
  found: Partial<MovieInfo>,
  current: Partial<MovieInfo>,
  atLookup: Partial<MovieInfo>,
): Partial<MovieInfo> {
  const patch: Partial<MovieInfo> =
    !found.movieCd && found.title !== current.title ? { ...found, movieCd: undefined } : found;
  const prevTitle = compactTitle(current.title);
  const nextTitle = compactTitle(found.title);
  const sameTitle = found.movieCd
    ? prevTitle === nextTitle
    : prevTitle.includes(nextTitle) || nextTitle.includes(prevTitle);
  const otherMovie = found.movieCd && current.movieCd
    ? current.movieCd !== found.movieCd
    : prevTitle !== '' && !sameTitle;
  if (!otherMovie) return patch;
  const cleared: Partial<MovieInfo> = {};
  for (const key of DETAIL_FIELDS) if (current[key] === atLookup[key]) cleared[key] = '';
  if (current.isReissue === atLookup.isReissue) cleared.isReissue = false;
  return { ...cleared, ...patch };
}

async function fetchKobisLookup(title: string): Promise<Partial<MovieInfo>> {
  try {
    const searchRes = await fetch(`/api/kobis/search?movieNm=${encodeURIComponent(title)}`);
    if (!searchRes.ok) return { title };

    const searchData = await searchRes.json();
    const list: KobisListMovie[] = searchData.movieListResult?.movieList ?? [];

    if (list.length !== 1) {
      // Multi-match or no-match: hand title to the user for manual search
      return { title };
    }

    const movie = list[0];
    // titleOg and releaseDate come from the search result, not detail
    const titleOg = movie.movieNmEn || '';
    const releaseDate = openDtToIso(movie.openDt);

    const matched: Partial<MovieInfo> = { title, movieCd: movie.movieCd };
    if (titleOg) matched.titleOg = titleOg;
    if (releaseDate) matched.releaseDate = releaseDate;

    try {
      const detailRes = await fetch(`/api/kobis/detail?movieCd=${movie.movieCd}`);
      if (!detailRes.ok) throw new Error(`KOBIS detail ${detailRes.status}`);
      const detailData = await detailRes.json();
      const info: KobisMovieInfo = detailData.movieInfoResult?.movieInfo ?? {};
      const { actors, runtime } = extractKobisActorsRuntime(info);
      if (actors) matched.actors = actors;
      if (runtime) matched.runtime = runtime;
    } catch {
      // 상세만 실패했다 — 영화는 찾았으니 검색 결과는 지키고(#857), 캐시에서 빼 다음 시도가 상세를 다시 받게 한다.
      lookupCache.delete(title);
    }
    return matched;
  } catch {
    return { title };
  }
}
