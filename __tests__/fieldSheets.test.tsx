/**
 * 필드 입력 패널의 값 배선과 키패드 회귀.
 * 날짜 표기 · 이미지 제거/업로드는 inPlacePanelS3, inPlaceFieldEditor, cropScreenS6가,
 * 로고 크기는 logoStampScale이 현재 편집 경로에서 검증한다.
 */
import { describe, expect, test, afterEach, beforeEach } from 'bun:test';
import { useEffect, useRef, useState } from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { usePhototicket } from '@/hooks/usePhototicket';
import type { SheetTarget } from '@/constants/fields';
import { InPlaceFieldEditor } from '@/components/v2/InPlaceFieldEditor';

function InPlaceHarness({ field, runtime }: { field: SheetTarget; runtime?: string }) {
  const photo = usePhototicket();
  const seeded = useRef(false);
  useEffect(() => {
    if (runtime !== undefined && !seeded.current) {
      seeded.current = true;
      photo.updateMovieInfo({ runtime });
    }
  }, [photo, runtime]);
  const [wrapperEl, setWrapperEl] = useState<HTMLDivElement | null>(null);
  const [ticketEl, setTicketEl] = useState<HTMLDivElement | null>(null);
  const { movieInfo, components } = photo.state;
  return (
    <div>
      <div data-testid="titleOg">{movieInfo.titleOg}</div>
      <div data-testid="rating">{movieInfo.rating}</div>
      <div data-testid="chainLabel">{components.chainLabel}</div>
      <div data-testid="formatLabel">{components.formatLabel}</div>
      <div data-testid="signature">{movieInfo.signature}</div>
      <div ref={setWrapperEl}>
        <div ref={setTicketEl}>
          <span data-field-tap={field}><span>x</span></span>
        </div>
      </div>
      {wrapperEl && ticketEl && (
        <InPlaceFieldEditor
          photo={photo}
          field={field}
          wrapperEl={wrapperEl}
          ticketEl={ticketEl}
          onField={() => {}}
          onClose={() => {}}
          onLift={() => {}}
        />
      )}
    </div>
  );
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('InPlaceFieldEditor 입력값 배선', () => {
  test.each([
    ['titleOg', '원제', 'Interstellar', 'titleOg'],
    ['chain', '극장 로고', 'CGV', 'chainLabel'],
    ['format', '포맷 로고', 'Dolby', 'formatLabel'],
  ] as const)('%s 입력이 상태를 갱신한다', async (field, label, value, stateKey) => {
    render(<InPlaceHarness field={field} />);
    await act(async () => { fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } }); });
    expect(screen.getByTestId(stateKey).textContent).toBe(value);
  });

  test('서명 입력은 20자 상한을 유지하고 movieInfo.signature를 갱신한다', async () => {
    render(<InPlaceHarness field="signature" />);
    const input = screen.getByRole('textbox', { name: '서명' }) as HTMLInputElement;
    expect(input.maxLength).toBe(20);
    await act(async () => { fireEvent.change(input, { target: { value: '영화수집가' } }); });
    expect(screen.getByTestId('signature').textContent).toBe('영화수집가');
  });

  test('평점은 미입력(0)에서 별점 클릭으로 갱신된다', async () => {
    render(<InPlaceHarness field="rating" />);
    expect(screen.getByTestId('rating').textContent).toBe('0');
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: '4점' }), { detail: 0 }); });
    expect(screen.getByTestId('rating').textContent).toBe('4');
  });
});

describe('InPlaceFieldEditor 키패드 (#684/#685)', () => {
  test('예매 번호: inputMode 없음 — 구분자 포함 형식이라 numeric 제외', () => {
    render(<InPlaceHarness field="bookingNo" />);
    expect(screen.getByRole('textbox', { name: '예매 번호' }).getAttribute('inputmode')).toBeNull();
  });

  test('러닝타임: KOBIS 자동 채움("169 MIN")엔 inputMode 없음 — 문자 편집 가능해야', () => {
    render(<InPlaceHarness field="runtime" runtime="169 MIN" />);
    const input = screen.getByRole('textbox', { name: '러닝타임' }) as HTMLInputElement;
    expect(input.value).toBe('169 MIN');
    expect(input.getAttribute('inputmode')).toBeNull();
  });
});
