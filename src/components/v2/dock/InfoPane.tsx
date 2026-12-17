import { useEffect, useRef } from 'react';
import { cn } from '@/utils/cn';
import { pressableVariants } from '@/components/ui/variants';
import { EyeIcon } from '@/components/ui/VisibilityCheckbox';
import { EyeToggle } from './EyeToggle';
import { missingExportFields } from '@/hooks/useExportReady';
import type { usePhototicket } from '@/hooks/usePhototicket';
import type { TicketField } from '@/types';
import { FIELD_LABELS, fieldPreview, launcherGroupsFor } from '@/constants/fields';
import { ALL_FIELDS_ON, ALL_FIELDS_OFF_KEEP_REQUIRED, isRequiredField } from '@/constants/fieldVisibility';

type Photo = ReturnType<typeof usePhototicket>;

// 표시 항목 일괄 스위치의 도메인 필드 집합(#261) — ALL_FIELDS_ON 키가 곧 전체 티켓 필드.
const ALL_FIELDS = Object.keys(ALL_FIELDS_ON) as TicketField[];

/**
 * 빈 선택 항목의 값 — 보이는 글자는 조용한 대시 하나고 '비어 있음'은 접근명에만 남는다(PLAN05 I01). 숨긴 빈 항목은
 * 대시에 취소선을 그어도 안 보여 '숨김'을 글자로 쓴다 — 빈 값과 숨긴 값이 보는 눈에도 갈린다.
 */
function EmptyValue({ shown }: { shown: boolean }) {
  return (
    <>
      <span className="sr-only">비어 있음 </span>
      {shown ? <span aria-hidden="true">—</span> : '숨김'}
    </>
  );
}

/**
 * 정보 행(C-IROW) — 이름 · 값 · 표시 토글. 필수(제목 · 개봉일)가 비면 이름에 앰버 점과 값 자리에 앰버 '필수'가
 * 서고(E-02 · E-03), 개봉일엔 연도만으로 충분하다는 힌트가 붙는다. 빈 선택 항목은 대시(EmptyValue), 숨긴 항목은
 * 값에 취소선이 간다. 제목은 숨김 토글이 비활성이다(#260).
 */
function InfoRow({
  field,
  photo,
  missing,
  onOpen,
}: {
  field: TicketField;
  photo: Photo;
  missing: boolean;
  onOpen: () => void;
}) {
  const { movieInfo, components, fieldVisibility } = photo.state;
  const label = FIELD_LABELS[field];
  const preview = fieldPreview(field, movieInfo, components);
  const shown = fieldVisibility[field];
  const locked = isRequiredField(field);
  const hintId = `info-row-${field}-missing`;
  return (
    <div data-field-row={field} data-missing={missing ? 'true' : undefined} className="flex min-h-touch items-center gap-2 border-b border-hair">
      <button
        type="button"
        onClick={onOpen}
        // 접근명은 이름 + 값(내용에서 나온다)이다 — aria-label '○○ 편집'은 티켓 위 필드 탭(FieldTap)이 이미 쓰는
        // 이름이라, 도크가 항상 떠 있는 지금은 같은 이름의 버튼이 둘이 돼 스크린리더·테스트가 가리지 못한다.
        aria-describedby={missing ? hintId : undefined}
        className={cn(pressableVariants(), 'flex min-h-touch min-w-0 flex-1 items-center gap-2 text-left')}
      >
        <span className="flex w-16 shrink-0 items-center gap-1 whitespace-nowrap text-caption text-ink-2">
          {label}
          {missing && <span aria-hidden="true" data-testid="missing-dot" className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />}
        </span>
        {/* 접근명이 '제목필수'로 붙지 않게 이름과 값 사이에 공백 텍스트를 둔다. */}
        {' '}
        <span
          data-empty={!preview && !missing ? 'true' : undefined}
          className={cn(
            'min-w-0 flex-1 truncate text-body',
            missing ? 'text-warn' : preview ? 'text-ink' : 'text-ink-3',
            !shown && preview && 'text-ink-3 line-through decoration-hair-strong',
          )}
        >
          {preview || (missing ? '필수' : <EmptyValue shown={shown} />)}
          {missing && field === 'releaseDate' && (
            // 공백 텍스트 — 접근명이 '필수연도만…'으로 붙지 않게.
            <>{' '}<span className="ml-1 text-caption text-ink-3">연도만 써도 돼요</span></>
          )}
        </span>
      </button>
      {missing && (
        <span id={hintId} className="sr-only">
          필수 미입력
        </span>
      )}
      <EyeToggle
        label={label}
        on={shown}
        disabled={locked}
        title={locked ? '필수 항목 — 항상 표시돼요' : undefined}
        onToggle={() => photo.updateFieldVisibility({ [field]: !shown })}
      />
    </div>
  );
}

/**
 * 정보 모드(I-01) — 위에 '스크린샷으로 자동입력' 보조 버튼, 아래에 영화 / 관람 / 기록 행. 무드가 안 그리는 항목은
 * 목록에서 빠진다(MOOD_EXCLUDED_FIELDS, #287). 행 탭은 티켓 필드 탭과 같은 입력 패널을 열되 표시는 바꾸지 않는다 —
 * 표시는 행의 눈으로만 바꾼다(#826 S3 D14-1). 필수 누락 행은 openMissingField(#776)를 타서 숨겨 둔 필드면 편집이 끝날 때
 * 다시 숨긴다. 옛 드로어 맨 위의 '전체 표시'
 * 스위치는 목록 끝으로 왔다.
 */
export function InfoPane({
  photo,
  onField,
  onMissingField,
  onOcrOpen,
  ocrBusy,
  revealMissing = 0,
}: {
  photo: Photo;
  onField: (target: TicketField) => void;
  onMissingField: (target: TicketField) => void;
  /** 값이 바뀔 때마다 첫 누락 행을 목록 안으로 스크롤한다 — 완료 실패(E-03) 때 목록을 내려 둔 채였어도 앰버 행이 보이게. */
  revealMissing?: number;
  /** 랜딩에 한 벌뿐인 OcrUploadCard의 업로드를 연다(Seed constraint-17). */
  onOcrOpen: () => void;
  ocrBusy: boolean;
}) {
  const { movieInfo, components, fieldVisibility } = photo.state;
  const missing = missingExportFields(movieInfo);
  const allVisOn = ALL_FIELDS.every((f) => fieldVisibility[f]);
  const listRef = useRef<HTMLDivElement>(null);
  // 마운트 때 값은 건너뛴다 — 실패 뒤 다른 모드에 갔다 돌아와 다시 마운트될 때 새 실패 없이 스크롤이 튀지 않게.
  // 다른 모드에서 실패해 막 마운트된 목록은 스크롤 0이라 누락 행(제목 · 개봉일, 목록 위쪽)이 이미 보인다.
  const seenReveal = useRef(revealMissing);
  useEffect(() => {
    if (revealMissing === seenReveal.current) return;
    seenReveal.current = revealMissing;
    listRef.current?.querySelector('[data-missing="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [revealMissing]);
  return (
    <div ref={listRef} className="-mx-4 min-h-0 flex-1 scroll-py-1.5 overflow-y-auto overscroll-contain px-4 pb-1.5">
      <button
        type="button"
        onClick={onOcrOpen}
        aria-busy={ocrBusy}
        aria-disabled={ocrBusy}
        data-touch="44"
        className={cn(pressableVariants(), 'mt-1 inline-flex h-touch items-center gap-2 rounded-md border border-hair-strong px-4 text-body text-ink aria-disabled:cursor-default aria-disabled:opacity-70')}
      >
        {ocrBusy ? '티켓 인식 중…' : '스크린샷으로 자동입력'}
      </button>
      {launcherGroupsFor(components.layout).map((group) => (
        <section key={group.title} aria-label={group.title}>
          <p className="pb-1 pt-3 text-caption font-semibold text-ink-3">{group.title}</p>
          {group.fields.map((field) => {
            const isMissing = missing.includes(field as 'title' | 'releaseDate');
            return (
              <InfoRow
                key={field}
                field={field}
                photo={photo}
                missing={isMissing}
                onOpen={() => (isMissing ? onMissingField(field) : onField(field))}
              />
            );
          })}
        </section>
      ))}
      <button
        type="button"
        role="switch"
        aria-checked={allVisOn}
        onClick={() => photo.updateFieldVisibility(allVisOn ? ALL_FIELDS_OFF_KEEP_REQUIRED : ALL_FIELDS_ON)}
        className={cn(pressableVariants(), 'mt-2 flex h-touch w-full items-center justify-between text-body text-ink-2 transition-colors hover:text-ink')}
      >
        <span>전체 표시</span>
        <span className="-mr-2 inline-flex h-touch w-touch items-center justify-center">
          <EyeIcon open={allVisOn} size={18} />
        </span>
      </button>
    </div>
  );
}
