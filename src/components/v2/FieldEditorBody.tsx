import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { usePhototicket } from '@/hooks/usePhototicket';
import type { DateFormatToken, DateGranularity, KobisMovie, MovieInfo, TicketComponents, TicketField } from '@/types';
import { formatDate, openDtToIso } from '@/utils/dateFormat';
import { useKobisSearch } from '@/hooks/useKobisSearch';
import { useLogoCrop } from '@/hooks/useLogoCrop';
import type { CropTarget } from '@/components/ImageCropModal';
import { Eyebrow } from './Eyebrow';
import { DateInput } from '@/components/ui/DateInput';
import RatingPicker from '@/components/v2/pickers/RatingPicker';
import BrightnessSlider from '@/components/v2/pickers/BrightnessSlider';
import VisibilityCheckbox from '@/components/ui/VisibilityCheckbox';
import { stampScaleMaxFor } from './designRailItems';
import {
  FIELD_LABELS,
  FIELD_SHEET_TYPE,
  FIELD_INFO_KEY,
  STAMP_LABELS,
  STAMP_KEYS,
  isStampTarget,
  STAMP_LABEL_MAX,
  QUOTE_MAX_LENGTH,
  type SheetTarget,
  type StampTarget,
  IMAGE_ACCEPT,
} from '@/constants/fields';
import { DATE_FORMAT_TOKENS, GRANULARITY_OPTIONS } from '@/constants/dateTokens';
import { cn } from '@/utils/cn';
import { inputVariants, pressableVariants } from '@/components/ui/variants';

// 로고 크롭 모달 — 픽커들과 동일하게 dynamic(ssr:false)로 로드(react-image-crop을 시트 청크에서 뺀다).
const ImageCropModal = dynamic(() => import('@/components/ImageCropModal'), { ssr: false });

type Photo = ReturnType<typeof usePhototicket>;

/** 로컬 타임존 기준 오늘 날짜(YYYY-MM-DD). watchDate 미입력 시 표기 미리보기 fallback용(#390). */
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const INPUT_CLS = cn(
  // 16px 미만이면 iOS Safari가 포커스 시 자동 줌인해 레이아웃이 틀어진다(#274) — 편집 폼 컨트롤은 16px 이상.
  // 글래스 톤(#367) — 입력 함몰 계층(#580 3계층) 토큰. 항상 InPlaceFieldEditor의 불투명
  // 불투명 바탕 안에서만 렌더돼 대비 하한 근거는 globals.css --glass-fill 주석 참고. 앱 입력 패널(#826 S3)은 이 상수를 안 쓴다.
  inputVariants({ surface: 'glass' }),
  'w-full rounded-field px-3.5 py-3 text-title text-ink',
);

/**
 * 필드 편집 본문(#226) — 필드/스탬프 타깃별 에디터 콘텐츠(text/date/title/rating + 스탬프)를
 * 렌더한다. 인플레이스 에디터(#354)와 필드 시트가 하우징만
 * 달리해 이 본문을 공유한다(구 FieldEditSheet vaul 하우징은 #355에서 제거).
 */
export function FieldEditorBody({ target, photo }: { target: SheetTarget; photo: Photo }) {
  return isStampTarget(target) ? (
    <StampSheet target={target} photo={photo} />
  ) : (
    <SheetBody field={target} photo={photo} />
  );
}

function SheetBody({ field, photo }: { field: TicketField; photo: Photo }) {
  const type = FIELD_SHEET_TYPE[field];
  if (type === 'rating') return <RatingSheet photo={photo} />;
  if (type === 'date') return <DateSheet field={field} photo={photo} />;
  if (field === 'title') return <TitleSheet photo={photo} />;
  if (field === 'signature') return <SignatureSheet photo={photo} />;
  if (type === 'text') return <TextSheet field={field} photo={photo} />;
  return null; // reissue 등 PART A에서 시트가 없는 필드는 본문 없음.
}

/** 일반 텍스트 필드 — MovieInfo 키에 직접 바인딩. watchTime만 시간 입력. */
function TextSheet({ field, photo }: { field: TicketField; photo: Photo }) {
  const key = FIELD_INFO_KEY[field];
  if (!key) return null;
  const value = String(photo.state.movieInfo[key] ?? '');
  return (
    <input
      autoFocus
      type={field === 'watchTime' ? 'time' : 'text'}
      // runtime(러닝타임)만 정수 전용(#684) — bookingNo는 OCR 스키마가 구분자 보존을 요구해 제외.
      // 값이 순수 숫자(또는 빈 값)일 때만 numeric — KOBIS 자동 채움은 "169 MIN"처럼 문자가 섞여
      // 있어(kobisLookup.ts extractKobisActorsRuntime) 그 값을 고치는 중엔 문자 키패드가 필요하다
      // (#685 fresh-eyes 리뷰).
      inputMode={field === 'runtime' && /^\d*$/.test(value) ? 'numeric' : undefined}
      value={value}
      // key는 문자열 필드(title/titleOg/... bookingNumber/signature)만 — 값이 늘 string이라 안전.
      onChange={(e) => photo.updateMovieInfo({ [key]: e.target.value } as Partial<MovieInfo>)}
      aria-label={FIELD_LABELS[field]}
      maxLength={field === 'signature' ? 20 : field === 'quote' ? QUOTE_MAX_LENGTH : undefined}
      className={INPUT_CLS}
    />
  );
}

/** 제목 — 텍스트 입력 + KOBIS 검색(디바운스 → 결과 목록 → 선택 시 제목/원제/개봉일/출연/러닝타임 채움). */
function TitleSheet({ photo }: { photo: Photo }) {
  const title = photo.state.movieInfo.title;
  // 검색 코어는 데스크톱 폼과 공용 훅을 쓴다(#242 drift 방지). 키보드 내비(#198)는 이 시트가
  // 직접 소유 — useKobisSearch는 검색 상태만 내고 ARIA/키보드는 각 호출부 몫(훅 주석 참고).
  const { results, loading, error, open, setOpen, scheduleSearch, runSearch, selectMovie } = useKobisSearch({
    apply: photo.beginMovieSelection,
  });

  // 자동완성 키보드 내비 — 하이라이트된 결과 인덱스(-1 = 없음). aria-activedescendant로
  // 노출하고 Enter가 이 항목을 선택한다(#198). 결과가 갈리거나 드롭다운이 닫히면 리셋 —
  // 스테일 인덱스가 엉뚱한 항목을 가리키지 않게.
  const [highlightIndex, setHighlightIndex] = useState(-1);
  // loading도 본다 — 새 결과가 이전과 같은 길이로 도착하면 results 참조는 갈려도 리스트 항목이
  // 그대로 그려져, setResults 커밋 직후~이 effect 발화 전 한 프레임 동안 엉뚱한 항목이
  // 하이라이트로 보일 수 있다. 검색 시작(loading=true) 시점에 미리 리셋해 그 창을 닫는다.
  useEffect(() => {
    setHighlightIndex(-1);
  }, [results, open, loading]);

  // OCR이 채운 제목을 들고 편집기를 열었을 때도 후보가 바로 보이도록, 마운트 시
  // 초기값이 있으면 한 번 자동 검색(#383). onChange/onCompositionEnd는 이후 입력에만 반응한다.
  useEffect(() => {
    const v = title.trim();
    if (v) scheduleSearch(v);
  }, []);

  // 하이라이트 이동 + 스크롤 동기화 — 리스트가 overflow-y-auto(max-h-56)라 결과가 많으면
  // 하단 항목은 뷰 밖이다(#198 리뷰 P1).
  const moveHighlight = (next: number) => {
    setHighlightIndex(next);
    const movie = results[next];
    if (movie) document.getElementById(kobisOptionId(movie.movieCd))?.scrollIntoView({ block: 'nearest' });
  };

  // listbox는 결과가 있을 때만 렌더되므로 aria-controls도 그때만 — 로딩/에러 상태에서
  // 없는 요소를 가리키지 않게(ARIA 1.2, #198 리뷰 P1). highlighted도 같은 게이트를 써야
  // 한다 — 하이라이트가 있는 채로 새 검색이 로딩 중으로 전환되면(캐시 미스) results/open
  // 참조는 안 바뀌어 리셋 이펙트가 안 도는데, 리스트는 언마운트되니 게이트가 없으면
  // aria-activedescendant가 존재하지 않는 옵션 id를 가리키게 된다(claude-review #482 P1).
  const hasListbox = open && !loading && !error && results.length > 0;
  const highlighted = hasListbox && highlightIndex >= 0 ? results[highlightIndex] : undefined;

  return (
    <div className="space-y-3">
      <input
        autoFocus
        type="text"
        value={title}
        // 한글 IME는 마지막 음절을 커밋(스페이스/엔터/blur) 전까지 조합 상태로 두고,
        // 조합 종료 시 trailing change 없이 값만 반영되는 IME가 있어(#82) 최종 커밋 값으로
        // 재검색한다.
        onCompositionEnd={(e) => {
          const v = e.currentTarget.value.trim();
          if (v) scheduleSearch(v);
        }}
        onChange={(e) => {
          const v = e.target.value;
          photo.updateMovieInfo({ title: v });
          scheduleSearch(v.trim());
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            if (!hasListbox) return;
            e.preventDefault();
            moveHighlight((highlightIndex + 1) % results.length);
          } else if (e.key === 'ArrowUp') {
            if (!hasListbox) return;
            e.preventDefault();
            moveHighlight(highlightIndex <= 0 ? results.length - 1 : highlightIndex - 1);
          } else if (e.key === 'Enter') {
            if (open && highlighted) {
              e.preventDefault();
              selectMovie(highlighted);
            }
          } else if (e.key === 'Escape') {
            if (open) {
              e.preventDefault();
              setOpen(false);
              setHighlightIndex(-1);
            }
          }
        }}
        aria-label="제목"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={hasListbox ? KOBIS_LISTBOX_ID : undefined}
        aria-activedescendant={highlighted ? kobisOptionId(highlighted.movieCd) : undefined}
        className={INPUT_CLS}
      />
      <Eyebrow as="div" tone="faint" className="flex items-center justify-between">
        <span>KOBIS 검색</span>
        <button
          type="button"
          onClick={() => runSearch(title.trim())}
          className={cn(pressableVariants(), 'rounded-chip bg-accent px-3 py-1.5 text-accent-ink transition-colors hover:bg-accent-hover')}
        >
          ↗ 검색
        </button>
      </Eyebrow>

      {open && (
        <div className="overflow-hidden rounded-card border border-hair bg-s2">
          {loading ? (
            <div role="status" aria-live="polite" className="tabular-nums px-4 py-5 text-center text-micro uppercase tracking-widest text-ink-2">
              검색 중…
            </div>
          ) : error ? (
            <div role="alert" className="tabular-nums px-4 py-5 text-center text-micro uppercase tracking-widest text-warn">
              {error}
            </div>
          ) : results.length > 0 ? (
            <KobisResultList results={results} onSelect={selectMovie} className="max-h-56" highlightIndex={highlightIndex} />
          ) : null}
        </div>
      )}
    </div>
  );
}

// TitleSheet의 combobox 호스트(#198)가 aria-controls/aria-activedescendant로 참조하는 고정 id —
// title 검색 결과 목록은 한 번에 하나만 마운트되므로(데스크톱/모바일은 JS 분기, 동시 마운트 없음)
// movieCd 기반 옵션 id와 함께 정적 상수로 충분하다.
const KOBIS_LISTBOX_ID = 'kobis-results-listbox';
const kobisOptionId = (movieCd: string) => `kobis-option-${movieCd}`;

/**
 * KOBIS 검색 결과 행(#242 drift 방지) — 데스크톱 아코디언(TitleSheet)과 모바일 인플레이스
 * 에디터가 공유한다. 리스트 높이만 호출부 사정(고정 max-h-56 vs 동적 aidMaxHeight)에 맞춰
 * className/style로 주입. highlightIndex는 TitleSheet의 키보드 내비 전용(#198) — InPlaceFieldEditor는
 * 안 넘겨 기존 동작(하이라이트 없음) 그대로 유지한다. 옵션 버튼은 tabIndex를 안 건드린다 —
 * InPlaceFieldEditor 입력 패널은 자체 화살표키 호스트가 없어(이 재구현 범위 밖) tabIndex=-1을
 * 걸면 그쪽 결과가 키보드로 아예 닿지 않게 된다.
 */
export function KobisResultList({
  results,
  onSelect,
  className = '',
  style,
  highlightIndex = -1,
}: {
  results: KobisMovie[];
  onSelect: (movie: KobisMovie) => void;
  className?: string;
  style?: CSSProperties;
  highlightIndex?: number;
}) {
  return (
    <ul id={KOBIS_LISTBOX_ID} role="listbox" aria-label="검색 결과" className={`overflow-y-auto ${className}`} style={style}>
      {results.map((movie, i) => (
        <li key={movie.movieCd} id={kobisOptionId(movie.movieCd)} role="option" aria-selected={i === highlightIndex}>
          <button
            type="button"
            onClick={() => onSelect(movie)}
            data-touch="44"
            className={cn(pressableVariants(), `block w-full border-b border-hair px-4 py-3 text-left transition-colors last:border-0 hover:bg-accent-soft ${
              i === highlightIndex ? 'bg-accent-soft' : ''
            }`)}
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

/** 날짜 표기 토큰 칩(#141) — watchDate/releaseDate 공용. */
function FormatChips({
  token,
  onChange,
  label,
  preview,
}: {
  token: DateFormatToken;
  onChange: (next: DateFormatToken) => void;
  label: string;
  preview: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Eyebrow>{label}</Eyebrow>
        <Eyebrow tone="faint">{preview || '—'}</Eyebrow>
      </div>
      {/* 4번째 칩(en-long)이 좁은 폭에서 2줄로 감기던 문제(#390) — 가로 스크롤 레일로 전환.
          같은 레포 기존 패턴(LayoutPicker.tsx의 snap-start 레일)을 그대로 재사용.
          py-1.5(#583) — overflow-x:auto가 세로 클리핑 박스도 만들어서(CSS 스펙) 전역
          :focus-visible(outline 3px + offset 2px = 5px)이 잘렸다. 이 칩엔 box-shadow 선택 링이
          없어 필요한 여유가 5px뿐이지만, #582가 나머지 세 스트립에 쓴 값(6px 대칭)으로 맞춘다 —
          pb만 두는 비대칭으로 되돌리면 상단이 다시 0이 된다. */}
      <div className="flex gap-2 overflow-x-auto py-1.5 snap-x no-scrollbar" role="radiogroup" aria-label={label}>
        {DATE_FORMAT_TOKENS.map((opt) => {
          const active = token === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(opt.value)}
              data-touch="44"
              className={cn(pressableVariants(), `tabular-nums inline-flex min-h-touch shrink-0 snap-start items-center rounded-chip border px-3 text-micro uppercase tracking-widest transition-colors ${
                active
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-[var(--glass-border)] bg-[var(--glass-fill)] text-ink hover:bg-accent-soft'
              }`)}
            >
              {opt.sample}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 날짜 필드 — watchDate(입력+표기 칩) / releaseDate(정밀도+표기 칩+재개봉 토글).
 * export(#354): 옛 인플레이스 에디터가 재사용했다. #826 S3부터 앱은 입력 패널의 날짜 칩을 쓰고 이 시트는
 * 테스트만 쓴다.
 */
export function DateSheet({ field, photo }: { field: TicketField; photo: Photo }) {
  const info = photo.state.movieInfo;
  const set = photo.updateMovieInfo;

  if (field === 'watchDate') {
    const token = info.watchDateFormat || 'kr-compact';
    return (
      <div className="space-y-group">
        <input
          type="date"
          value={info.watchDate || ''}
          onChange={(e) => set({ watchDate: e.target.value })}
          aria-label="관람일"
          className={INPUT_CLS}
        />
        <FormatChips
          token={token}
          onChange={(watchDateFormat) => set({ watchDateFormat })}
          label="관람일 표기"
          // 미입력 상태에도 표기 형식을 오늘 날짜로 미리 보여준다 — 값 자체는 그대로 비워
          // 둬서 "미입력"과 "오늘 실제 선택"이 섞이지 않게 한다(#390, 표시 전용 fallback).
          preview={formatDate(info.watchDate || todayIso(), token, 'date')}
        />
      </div>
    );
  }

  // releaseDate — 정밀도(연/연월/연월일) 인식 입력 + 표기 칩 + 재개봉 토글(인라인 폼과 동일 로직).
  const gran = info.releaseDateGranularity || 'date';
  const token = info.releaseDateFormat || 'kr-compact';
  return (
    <div className="space-y-group">
      <div className="flex flex-wrap items-stretch gap-2">
        <select
          value={gran}
          onChange={(e) => set({ releaseDateGranularity: e.target.value as DateGranularity })}
          aria-label="개봉일 정밀도"
          className="tabular-nums rounded-field border border-[var(--glass-border)] bg-[var(--glass-fill)] px-3 py-3 text-title uppercase tracking-widest text-ink outline-none focus-visible:border-accent"
        >
          {GRANULARITY_OPTIONS.map((g) => (
            <option key={g.value} value={g.value}>
              {g.label}
            </option>
          ))}
        </select>
        <DateInput
          value={info.releaseDate || ''}
          granularity={gran}
          onChange={(releaseDate) => set({ releaseDate })}
          ariaLabel="개봉일"
        />
      </div>
      <FormatChips
        token={token}
        onChange={(releaseDateFormat) => set({ releaseDateFormat })}
        label="개봉일 표기"
        preview={formatDate(info.releaseDate, token, gran)}
      />

      <Eyebrow as="label" className="inline-flex cursor-pointer items-center gap-1.5 hover:text-ink">
        <input
          type="checkbox"
          checked={!!info.isReissue}
          onChange={(e) => set({ isReissue: e.target.checked })}
          className="h-3.5 w-3.5 accent-accent"
        />
        재개봉작
      </Eyebrow>

      {info.isReissue && (
        <div className="space-y-field border-l-2 border-hair pl-3">
          <div className="flex flex-wrap items-stretch gap-2">
            <DateInput
              value={info.reissueDate || ''}
              granularity={gran}
              onChange={(reissueDate) => set({ reissueDate })}
              ariaLabel="재개봉일"
            />
            <Eyebrow tone="faint" className="inline-flex items-center">
              표기: {formatDate(info.reissueDate, token, gran) || '—'}
            </Eyebrow>
          </div>
          <span className="flex items-center gap-2">
            <VisibilityCheckbox
              checked={photo.state.fieldVisibility.reissue}
              onChange={(v) => photo.updateFieldVisibility({ reissue: v })}
              label="재개봉"
            />
            <Eyebrow>
              티켓에 재개봉일 표시
            </Eyebrow>
          </span>
        </div>
      )}
    </div>
  );
}

/** 평점 — RatingPicker 재사용(자체 표시여부 토글 포함). */
function RatingSheet({ photo }: { photo: Photo }) {
  return (
    <RatingPicker
      value={photo.state.movieInfo.rating}
      onValueChange={(rating) => photo.updateMovieInfo({ rating })}
      visible={photo.state.fieldVisibility.rating}
      onVisibleChange={(v) => photo.updateFieldVisibility({ rating: v })}
    />
  );
}

/** 값-콜백 페어 — StampEditor의 label/image/scale이 각각 독립으로 받는 모양(#484 c2, expert-panel 합의). */
interface ValuePair<T> {
  value: T;
  onChange: (v: T) => void;
}

/**
 * 스탬프류(극장/포맷 로고·서명, #215 PART B·#484) 공용 편집 UI — 텍스트 라벨 + 로고 이미지 업로드 +
 * 크기 조절. label/image/scale 각각 독립 {value,onChange} 페어를 받는 프레젠테이션 컴포넌트라
 * StampSheet(chain/format)와 SignatureSheet가 얇은 어댑터로 재사용한다(#484 expert-panel C안 —
 * 데이터 모델은 그대로 두고 UI만 추출). '이미지가 라벨보다 우선'하는 렌더 규칙은 _shared.tsx가
 * 이미 처리하므로, 이미지가 있으면 텍스트 대신 이미지+크기 슬라이더+'제거'만 노출한다.
 */
function StampEditor({
  ariaLabel,
  idSlug,
  label,
  image,
  scale,
  maxLength = STAMP_LABEL_MAX,
  maxScale = 1.3,
  cropTarget = 'logo',
}: {
  ariaLabel: string;
  /** 크롭 화면 제목 키(#826 S6 constraint-7) — 극장 · 포맷 로고는 'logo', 서명은 'signature'. */
  cropTarget?: CropTarget;
  /** 영문 슬러그 — 크기 슬라이더 id에 쓴다. ariaLabel(한글+공백)을 그대로 id에 넣으면 HTML id
   * 스펙 위반이라(claude-review PR #487 P2) 호출부가 별도로 넘긴다. */
  idSlug: string;
  label: ValuePair<string>;
  image: ValuePair<string>;
  scale: ValuePair<number>;
  /** 라벨 input의 글자수 상한. 기본 STAMP_LABEL_MAX(24) — signature는 20 유지(c7, 통일은 스코프 밖). */
  maxLength?: number;
  /**
   * 크기 슬라이더 상한. 기본 1.3(전역 상한, spec c5). chain/format은 무드가 Minimal일 때 실제
   * 렌더가 MINIMAL_STAMP_MAX_SCALE(1.1)로 클램프되므로(MoodMinimal.tsx) 호출부가 그 값을 넘겨야
   * 슬라이더 죽은 구간이 안 생긴다(claude-review PR #487 P1 — DesignRail에서
   * 이미 한 번 고친 버그가 이 신규 UI 표면에서 재발). signature는 단독 렌더라(체인+포맷처럼 폭
   * 예산을 공유하지 않음, __tests__/stampWidthCap.test.tsx 예산 계산 대상 아님) 클램프가 필요
   * 없어 기본값 그대로 쓴다.
   */
  maxScale?: number;
}) {
  // 로고 업로드 → 자유 크롭 → PNG. 픽커들과 동일한 useLogoCrop 흐름(#220).
  const { rawSrc, isCropping, cropFailed, openFile, handleComplete, handleCancel } = useLogoCrop(image.onChange);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && file.type.startsWith('image/')) openFile(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeImage = () => {
    // revoke는 여기서 안 한다 — usePhototicket.updateComponents가 히스토리(#356) 참조 여부를 보고
    // 판정한다(#673).
    image.onChange('');
  };

  // 이미지가 있으면 이미지 + 크기 슬라이더 + 제거만(이미지 우선). 텍스트는 숨긴다.
  if (image.value) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3 rounded-field border border-hair bg-s2 px-3.5 py-3">
          <img src={image.value} alt={`${ariaLabel} 이미지`} className="h-8 w-auto object-contain" />
          <button
            type="button"
            onClick={removeImage}
            className={cn(pressableVariants(), 'ml-auto rounded-chip border border-hair px-3 py-1.5 text-caption font-medium text-ink-2 transition-colors hover:border-accent hover:text-ink')}
          >
            이미지 제거
          </button>
        </div>
        <BrightnessSlider
          label="크기"
          id={`stamp-scale-${idSlug}`}
          value={Math.min(scale.value ?? 1, maxScale)}
          onChange={scale.onChange}
          min={0.6}
          max={maxScale}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <input
        autoFocus
        type="text"
        value={label.value}
        onChange={(e) => label.onChange(e.target.value)}
        aria-label={ariaLabel}
        maxLength={maxLength}
        className={INPUT_CLS}
      />

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className={cn(pressableVariants(), 'inline-flex min-h-touch items-center justify-center gap-2 rounded-chip border border-dashed border-hair bg-s2 px-4 text-caption font-medium text-ink-2 transition-colors hover:border-accent hover:text-ink')}
      >
        로고 업로드
      </button>
      <input
        ref={fileInputRef}
        type="file"
        tabIndex={-1}
        accept={IMAGE_ACCEPT}
        onChange={handleFileChange}
        className="sr-only"
      />

      {rawSrc && (
        <ImageCropModal
          imageSrc={rawSrc}
          target={cropTarget}
          onClose={handleCancel}
          onComplete={handleComplete}
          isProcessing={isCropping}
          cropFailed={cropFailed}
          accept={IMAGE_ACCEPT}
          onPickFile={openFile}
        />
      )}
    </div>
  );
}

/** 극장/포맷 로고(#215 PART B) — StampEditor 어댑터. 데이터는 TicketComponents에 산다
 * (chain/chainLabel · format/formatLabel). 극장·포맷 모두 완전 자유입력(#317) — 프리셋/자동완성 없음. */
function StampSheet({ target, photo }: { target: StampTarget; photo: Photo }) {
  const components = photo.state.components;
  const keys = STAMP_KEYS[target];
  // Minimal 무드는 실제 렌더가 MINIMAL_STAMP_MAX_SCALE(1.1)로 클램프된다(MoodMinimal.tsx) —
  // designRailItems.tsx의 stampScaleMaxFor와 단일 소스(claude-review PR #487 P1, 이 시트에서
  // 재발했던 버그 — 사본이 갈리면 또 재발한다).
  const stampScaleMax = stampScaleMaxFor(components.layout);

  return (
    <StampEditor
      ariaLabel={STAMP_LABELS[target]}
      idSlug={target}
      maxScale={stampScaleMax}
      label={{ value: String(components[keys.label] ?? ''), onChange: (v) => photo.updateComponents({ [keys.label]: v } as Partial<TicketComponents>) }}
      image={{ value: String(components[keys.image] ?? ''), onChange: (v) => photo.updateComponents({ [keys.image]: v } as Partial<TicketComponents>) }}
      scale={{ value: Number(components[keys.scale] ?? 1), onChange: (v) => photo.updateComponents({ [keys.scale]: v } as Partial<TicketComponents>) }}
    />
  );
}

/**
 * 서명(#148/#484) — StampEditor 어댑터. label(텍스트)만 MovieInfo.signature에 살고(c3, 마이그레이션
 * 리스크 회피), image/scale은 TicketComponents.signatureImage/signatureScale 신규 필드. StampTarget
 * 유니온은 확장하지 않는다(c3) — chain/format과 데이터 소스가 다를 뿐 편집 UI는 StampEditor로 통일.
 */
function SignatureSheet({ photo }: { photo: Photo }) {
  const components = photo.state.components;
  return (
    <StampEditor
      ariaLabel={FIELD_LABELS.signature}
      idSlug="signature"
      maxLength={20}
      cropTarget="signature"
      label={{
        value: photo.state.movieInfo.signature ?? '',
        onChange: (v) => photo.updateMovieInfo({ signature: v }),
      }}
      image={{
        value: components.signatureImage ?? '',
        onChange: (v) => photo.updateComponents({ signatureImage: v }),
      }}
      scale={{
        value: components.signatureScale ?? 1,
        onChange: (v) => photo.updateComponents({ signatureScale: v }),
      }}
    />
  );
}
