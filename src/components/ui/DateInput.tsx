import type { ComponentPropsWithRef, KeyboardEvent } from 'react';
import type { DateGranularity } from '@/types';
import { cn } from '@/utils/cn';
import { focusInPlace } from '@/components/v2/KeyboardPanel';

// Merges coarser-granularity edits onto a full-ISO value so switching year↔date doesn't discard precision.
function mergeDatePrefix(stored: string, edit: string): string {
  if (!stored || !edit) return edit;
  if (stored === edit || stored.startsWith(`${edit}-`)) return stored;
  return edit;
}

/**
 * 선택기로 채우는 입력(날짜 · 연월 · 시간). 터치에선 눌러야 선택기가 열리는데(KeyboardPanel focusInPlace) iOS는 빈 칸에 아무것도
 * 안 그려, 글자 입력의 안내 글자처럼 필드 이름(emptyLabel)을 얹는다. 기기가 그리는 빈 날짜 글자와 겹치지 않게 그동안
 * 입력 글자는 투명하다. 감싼 요소는 값이 들어와도 그대로다 — 입력이 다시 마운트되면 열린 선택기가 닫힌다.
 */
export function PickerInput({
  emptyLabel,
  className,
  ...props
}: Omit<ComponentPropsWithRef<'input'>, 'type' | 'value'> & { type: 'date' | 'month' | 'time'; value: string; emptyLabel: string }) {
  const empty = !props.value;
  return (
    <span className="relative flex w-full min-w-0">
      <input className={cn(className, empty && '[@media(pointer:coarse)]:text-transparent')} {...props} />
      {empty && (
        <span
          aria-hidden="true"
          data-empty-picker=""
          className="pointer-events-none absolute inset-y-0 left-3 hidden items-center text-title text-ink-3 [@media(pointer:coarse)]:flex"
        >
          {emptyLabel}
        </span>
      )}
    </span>
  );
}

// 입력 패널의 개봉일 · 재개봉일이 함께 쓰는 정밀도(연 · 연월 · 날짜) 인식 입력(#215).
export function DateInput({
  value,
  granularity,
  onChange,
  ariaLabel,
  emptyLabel,
  className,
  autoFocus,
  onKeyDown,
  enterKeyHint,
}: {
  value: string;
  granularity: DateGranularity;
  onChange: (next: string) => void;
  /** placeholder만 있던 스핀버튼에 접근명을 부여 — SR이 무라벨로 읽지 않게(#198). */
  ariaLabel: string;
  /** 선택기 입력이 비었을 때 보일 이름(PickerInput) — '연'은 숫자 입력이라 안 쓴다. */
  emptyLabel: string;
  /** 크기 · 표면 클래스 — 입력 패널 한 줄 높이(36)에 맞춘 값을 호출부가 쥔다(#826 S3). */
  className: string;
  autoFocus?: boolean;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  enterKeyHint?: 'next' | 'done';
}) {
  // 세 입력(연 · 연월 · 날짜)이 같이 받는 속성 — 하나 더할 때 한 곳만 고친다.
  // autoFocus는 스크롤 없는 마운트 포커스로 건다 — 입력 패널의 ‹ › 전환에서 iOS가 문서를 스크롤하지 않게(KeyboardPanel focusInPlace, #826 S8).
  const common = { 'aria-label': ariaLabel, className, ref: autoFocus ? focusInPlace : undefined, onKeyDown, enterKeyHint };
  const parts = value ? value.split('-') : [];
  if (granularity === 'year') {
    // Display only the year part; preserve stored month/day on edit.
    const yearView = parts[0] || '';
    return (
      <input
        type="number"
        min={1900}
        max={2099}
        value={yearView}
        onChange={(e) => {
          const v = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
          onChange(mergeDatePrefix(value, v));
        }}
        {...common}
      />
    );
  }
  if (granularity === 'year-month') {
    // type="month" expects YYYY-MM; trim a stored full ISO down to that.
    const monthView = parts.length >= 2 ? `${parts[0]}-${parts[1]}` : '';
    return (
      <PickerInput
        type="month"
        value={monthView}
        emptyLabel={emptyLabel}
        onChange={(e) => onChange(mergeDatePrefix(value, e.target.value))}
        {...common}
      />
    );
  }
  return (
    <PickerInput
      type="date"
      // '연' · '연월'로 적은 값은 날짜 입력이 못 그려 빈 칸이 된다 — 보이는 대로 빈 값으로 넘긴다.
      value={parts.length === 3 ? value : ''}
      emptyLabel={emptyLabel}
      onChange={(e) => onChange(e.target.value)}
      {...common}
    />
  );
}
