/**
 * #826 — sr-only 파일 입력이 보이지 않는 탭 스톱이 되지 않는다. 각 입력엔 같은 일을 하는 보이는 트리거가
 * 따로 있으므로(포스터 드롭존 · 로고 행 버튼 · OCR 버튼/시트 행) 입력 자체는 tabIndex -1이다.
 * 접근 이름은 그대로 둔다(테스트·SR이 getByLabelText로 쓴다). aria-hidden은 걸지 않는다.
 */
import { describe, expect, test, afterEach, beforeEach } from 'bun:test';
import { render, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { screen } from '@testing-library/react';
import { usePhototicket } from '@/hooks/usePhototicket';
import { MobileEditorShell } from '@/components/v2/MobileEditorShell';
import { mobileShellProps } from './shellHarness';
import { DockHarness, resetDockProbe } from './dockHarness';

afterEach(cleanup);
beforeEach(() => {
  resetDockProbe();
  document.documentElement.setAttribute('data-theme', 'light');
});

function Shell() {
  const photo = usePhototicket();
  return <MobileEditorShell {...mobileShellProps(photo)} />;
}

function fileInputsSummary() {
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  return {
    count: inputs.length,
    tabbable: inputs.filter((i) => i.getAttribute('tabindex') !== '-1').map((i) => i.getAttribute('aria-label')),
    ariaHidden: inputs.filter((i) => i.getAttribute('aria-hidden') === 'true').length,
  };
}

describe('파일 입력은 탭 순서 밖이다 (#826)', () => {
  test('셸(포스터 · OCR 입력)', () => {
    render(<Shell />);
    const s = fileInputsSummary();
    expect(s.count > 0).toBe(true);
    expect(s.tabbable).toEqual([]);
    expect(s.ariaHidden).toBe(0);
  });

  test('도크 사진 모드(극장 · 포맷 로고 입력)', async () => {
    const user = userEvent.setup();
    render(<DockHarness mode="photo" />);
    if (screen.queryAllByRole('tab', { name: '사진' }).length) await user.click(screen.getByRole('tab', { name: '사진' }));
    expect(screen.getByLabelText('극장 로고 이미지 파일').getAttribute('tabindex')).toBe('-1');
    const s = fileInputsSummary();
    expect(s.tabbable).toEqual([]);
    expect(s.ariaHidden).toBe(0);
  });
});
