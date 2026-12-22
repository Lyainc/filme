/**
 * #858 결과 화면 저장본 미리 캡처 + 캡처 직렬화(#167) 잠금.
 *
 * 잠그는 것:
 * - 공유 시트 환경이면 결과 화면에 들어오는 순간 저장본을 한 번 캡처하고, [저장]은 그 파일로 **클릭 안에서**
 *   (await 없이) share를 부른다 — iOS Safari가 캡처 뒤 share를 사용자 활성 소실로 거절했다.
 * - 티켓 내용이 바뀌면 다시 만들고, 늦게 끝난 옛 캡처는 쓰지 않는다.
 * - 미리 캡처 중에 누르면 끝나길 기다려 그 파일을 쓴다(캡처를 더 돌리지 않음). 미리 캡처가 실패하면 누를 때
 *   캡처하는 경로로 간다. 기다리는 동안 입력이 바뀌면 옛 클릭은 조용히 멈춘다(지금 내용으로 대신 저장하지 않음).
 * - 세대: 입력 변경 · 떠남이면 진행 중 저장 · 링크는 공유 · 내려받기 · 업로드 · 클립보드 · 통보 · 경고 전에 멈춘다.
 * - 다운로드 환경(공유 시트 없음)은 미리 캡처하지 않는다.
 * - #167: 미리 캡처 · 저장 · 링크가 같은 노드에 캡처를 겹쳐 돌리지 않는다(동시 실행 최대 1).
 *
 * mock 방식은 resultPanelShareGating과 같다(스프레드 스냅샷 복원, #611).
 */
import { describe, expect, test, afterEach, afterAll, beforeAll, beforeEach, mock, jest } from 'bun:test';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import type { MovieInfo, TicketComponents, TicketField } from '@/types';
import { FULL_MOVIE, makeMoodBase } from './fixtures';
import { MOOD_WAIT_MS } from '@/hooks/useResultCapture';

const React = require('react') as typeof import('react');

let ResultStage: typeof import('@/components/v2/ResultStage').ResultStage;
let realTicketRenderer: typeof import('@/components/TicketRenderer');
let realCaptureToImage: typeof import('@/utils/captureToImage');

let canShare = true;
// 캡처 한 번마다 resolve를 손으로 넘긴다 — 순서 · 동시성을 테스트가 쥔다.
let pending: Array<{ resolve: (v: string) => void; reject: (e: Error) => void; opts: { pixelRatio?: number } }> = [];
let active = 0;
let maxActive = 0;
let captureCalls = 0;
let shareFileCalls: Array<{ size: number; inClick: boolean }> = [];
let downloadCalls = 0;
let inClick = false;
let moodReady = true;

function capture(opts: { pixelRatio?: number }) {
  captureCalls += 1;
  active += 1;
  maxActive = Math.max(maxActive, active);
  return new Promise<string>((resolve, reject) => {
    pending.push({
      resolve: (v) => { active -= 1; resolve(v); },
      reject: (e) => { active -= 1; reject(e); },
      opts,
    });
  });
}

/** 늦은 무드를 붙인다. 떠난 화면은 unmount 전에 쥔 티켓을 넘긴다. */
async function attachMood(tickets = Array.from(document.querySelectorAll('[data-testid="ticket"]'))) {
  await act(async () => {
    tickets.forEach((el) => el.appendChild(document.createElement('i')));
  });
  await flush();
}

beforeAll(() => {
  realTicketRenderer = { ...require('@/components/TicketRenderer') };
  mock.module('@/components/TicketRenderer', () => ({
    ...realTicketRenderer,
    // moodReady=false면 next/dynamic 청크가 아직 안 온 무드처럼 래퍼가 비어 있다.
    default: React.forwardRef<HTMLDivElement>((_props, ref) =>
      React.createElement('div', { ref, 'data-testid': 'ticket' }, moodReady ? React.createElement('i') : null),
    ),
  }));
  realCaptureToImage = { ...require('@/utils/captureToImage') };
  mock.module('@/utils/captureToImage', () => ({
    ...realCaptureToImage,
    canShareTicketFile: () => canShare,
    captureNodeToJpeg: (_node: unknown, opts: { pixelRatio?: number }) => capture(opts),
    shareTicketFile: (file: File) => {
      shareFileCalls.push({ size: file.size, inClick });
      return Promise.resolve('shared');
    },
    downloadJpegDataUrl: () => {
      downloadCalls += 1;
    },
  }));
  ResultStage = require('@/components/v2/ResultStage').ResultStage;
});

afterAll(() => {
  mock.module('@/components/TicketRenderer', () => realTicketRenderer);
  mock.module('@/utils/captureToImage', () => realCaptureToImage);
});

const FIELDS: TicketField[] = [
  'title', 'titleOg', 'actors', 'watchDate', 'watchTime', 'theater', 'screen',
  'seat', 'runtime', 'rating', 'releaseDate', 'reissue', 'bookingNo', 'signature',
];
const ALL_ON = Object.fromEntries(FIELDS.map((f) => [f, true])) as Record<TicketField, boolean>;
const MOVIE: MovieInfo = FULL_MOVIE;
const COMPONENTS: TicketComponents = makeMoodBase('minimal');
// base64 길이로 파일 크기를 갈라 어떤 캡처의 파일이 공유됐는지 본다(AAAA = 3바이트, AAAAAAAA = 6바이트).
const JPEG_3 = 'data:image/jpeg;base64,AAAA';
const JPEG_6 = 'data:image/jpeg;base64,AAAAAAAA';

let fetchCalls = 0;

function stage(movieInfo: MovieInfo = MOVIE) {
  return React.createElement(ResultStage, {
    theme: 'dark',
    onBack: () => {},
    croppedImageUrl: 'blob:fake',
    movieInfo,
    components: COMPONENTS,
    fieldVisibility: ALL_ON,
  });
}

const realFetch = globalThis.fetch;

beforeEach(() => {
  canShare = true;
  pending = [];
  active = 0;
  maxActive = 0;
  captureCalls = 0;
  shareFileCalls = [];
  downloadCalls = 0;
  inClick = false;
  moodReady = true;
  fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ id: 'abc' }), { status: 200 });
  }) as unknown as typeof fetch;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, writable: true, value: { writeText: () => Promise.resolve() } });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  delete (navigator as unknown as Record<string, unknown>).clipboard;
  jest.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}
async function settle(i: number, value = JPEG_3) {
  await act(async () => {
    pending[i].resolve(value);
  });
  await flush();
}
function clickSync(name: string) {
  // fireEvent.click은 동기다 — 그 안에서 불린 share만 inClick=true로 남는다.
  act(() => {
    inClick = true;
    fireEvent.click(screen.getByRole('button', { name }));
    inClick = false;
  });
}

describe('#858 저장본 미리 캡처', () => {
  test('결과 화면에 들어오면 클릭 없이 한 번 캡처한다', async () => {
    render(stage());
    await flush();
    expect(captureCalls).toBe(1);
  });

  test('미리 만든 파일이 있으면 [저장]은 캡처를 더 돌리지 않고 클릭 안에서 share한다', async () => {
    render(stage());
    await flush();
    await settle(0);
    clickSync('이미지 저장');
    await flush();
    expect(captureCalls).toBe(1);
    expect(shareFileCalls).toEqual([{ size: 3, inClick: true }]);
  });

  test('저장한 뒤 다시 눌러도 같은 파일로 클릭 안에서 share한다', async () => {
    render(stage());
    await flush();
    await settle(0);
    clickSync('이미지 저장');
    await flush();
    clickSync('이미지 저장');
    await flush();
    expect(captureCalls).toBe(1);
    expect(shareFileCalls.map((c) => c.inClick)).toEqual([true, true]);
  });

  test('미리 캡처 중에 누르면 끝나길 기다려 그 파일을 쓴다(캡처 추가 없음)', async () => {
    render(stage());
    await flush();
    clickSync('이미지 저장');
    await flush();
    expect(shareFileCalls.length).toBe(0);
    await settle(0);
    expect(captureCalls).toBe(1);
    expect(shareFileCalls).toEqual([{ size: 3, inClick: false }]);
  });

  test('티켓 내용이 바뀌면 다시 만들고, 늦게 끝난 옛 캡처는 쓰지 않는다', async () => {
    const { rerender } = render(stage());
    await flush();
    rerender(stage({ ...MOVIE, title: 'OTHER' }));
    await flush();
    // 줄 서기(#167): 새 캡처는 옛 캡처가 끝나야 시작한다.
    expect(captureCalls).toBe(1);
    await settle(0, JPEG_3);
    expect(captureCalls).toBe(2);
    await settle(1, JPEG_6);
    clickSync('이미지 저장');
    await flush();
    expect(shareFileCalls).toEqual([{ size: 6, inClick: true }]);
  });

  test('기다리던 미리 캡처가 내용 변경으로 밀려나면 옛 클릭은 조용히 멈춘다(대신 캡처 · 공유 · 경고 없음)', async () => {
    const { rerender } = render(stage());
    await flush();
    clickSync('이미지 저장');
    await flush();
    rerender(stage({ ...MOVIE, title: 'OTHER' }));
    await flush();
    await settle(0, JPEG_3);
    // 옛 파일은 버려지고 [저장]은 캡처를 더 줄 세우지 않는다 — 줄엔 새 미리 캡처(1)만 남는다.
    await settle(1, JPEG_6);
    expect(captureCalls).toBe(2);
    expect(shareFileCalls.length).toBe(0);
    expect(screen.queryByRole('alert') === null).toBe(true);
    expect(screen.getByTestId('result-save').getAttribute('aria-busy')).toBe(null);
    // 새 내용의 [저장]은 바로 그 파일로 클릭 안에서 공유한다(옛 가드에 묶이지 않음).
    clickSync('이미지 저장');
    await flush();
    expect(shareFileCalls).toEqual([{ size: 6, inClick: true }]);
    expect(maxActive).toBe(1);
  });

  test('미리 캡처가 실패하면 [저장]은 누를 때 캡처하는 옛 경로로 간다', async () => {
    render(stage());
    await flush();
    await act(async () => {
      pending[0].reject(new Error('boom'));
    });
    await flush();
    clickSync('이미지 저장');
    await flush();
    expect(captureCalls).toBe(2);
    expect(shareFileCalls.length).toBe(0);
    await settle(1, JPEG_6);
    expect(shareFileCalls).toEqual([{ size: 6, inClick: false }]);
    expect(screen.getByTestId('result-toast').textContent).toBe('저장했어요');
  });

  test('무드 청크가 아직 안 와 티켓이 비어 있으면 무드가 붙은 뒤에 캡처한다', async () => {
    moodReady = false;
    render(stage());
    await flush();
    expect(captureCalls).toBe(0);
    await attachMood();
    await waitFor(() => expect(captureCalls).toBe(1));
  });

  test('결과 화면을 떠나면 줄에 남은 미리 캡처는 돌지 않는다', async () => {
    const { rerender, unmount } = render(stage());
    await flush();
    rerender(stage({ ...MOVIE, title: 'OTHER' }));
    await flush();
    unmount();
    await settle(0);
    expect(captureCalls).toBe(1);
  });

  test('다운로드 환경(공유 시트 없음)은 미리 캡처하지 않는다', async () => {
    canShare = false;
    render(stage());
    await flush();
    expect(captureCalls).toBe(0);
  });
});

describe('#167 캡처 직렬화', () => {
  test('미리 캡처 중 [링크]는 무시되지 않고 줄 서서 그 뒤에 캡처한다(동시 실행 최대 1)', async () => {
    render(stage());
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '링크 복사' }));
    });
    await flush();
    expect(captureCalls).toBe(1);
    await settle(0);
    expect(captureCalls).toBe(2);
    expect(pending[1].opts.pixelRatio).toBe(1);
    await settle(1);
    expect(maxActive).toBe(1);
  });

  test('다운로드 환경의 [저장] 연타는 캡처를 한 번만 돌린다', async () => {
    canShare = false;
    render(stage());
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '이미지 저장' }));
      fireEvent.click(screen.getByRole('button', { name: '이미지 저장' }));
    });
    await flush();
    expect(captureCalls).toBe(1);
    await settle(0);
    expect(maxActive).toBe(1);
  });
});

describe('세대 — 입력 변경 · 떠남이면 부수효과 전에 멈춘다', () => {
  test('미리 캡처를 기다리던 [저장]은 결과 화면을 떠나면 공유 · 통보를 하지 않는다', async () => {
    const onNotice = jest.fn();
    const { ResultPanel } = require('@/components/v2/ResultPanel') as typeof import('@/components/v2/ResultPanel');
    const { unmount } = render(React.createElement(ResultPanel, {
      croppedImageUrl: 'blob:fake', movieInfo: MOVIE, components: COMPONENTS, fieldVisibility: ALL_ON, onNotice,
    }));
    await flush();
    clickSync('이미지 저장');
    await flush();
    unmount();
    await settle(0);
    expect(shareFileCalls.length).toBe(0);
    expect(onNotice).not.toHaveBeenCalled();
  });

  test('무드를 기다리던 미리 캡처에 매달린 [저장]은 내용이 바뀌면 캡처 · 공유 없이 끝나 새 [저장]을 막지 않는다', async () => {
    moodReady = false;
    const { rerender } = render(stage());
    await flush();
    clickSync('이미지 저장');
    await flush();
    rerender(stage({ ...MOVIE, title: 'OTHER' }));
    await flush();
    expect(captureCalls).toBe(0);
    expect(shareFileCalls.length).toBe(0);
    expect(screen.getByTestId('result-save').getAttribute('aria-busy')).toBe(null);
  });

  test('다운로드 환경: 누를 때 캡처하는 동안 내용이 바뀌면 내려받기 · 경고 · 통보 없이 멈춘다', async () => {
    canShare = false;
    const { rerender } = render(stage());
    await flush();
    clickSync('이미지 저장');
    await flush();
    expect(captureCalls).toBe(1);
    rerender(stage({ ...MOVIE, title: 'OTHER' }));
    await flush();
    await settle(0);
    expect(downloadCalls).toBe(0);
    expect(screen.queryByRole('alert') === null).toBe(true);
    expect(screen.getByTestId('result-toast').textContent).toBe('');
    expect(screen.getByTestId('result-save').getAttribute('aria-busy')).toBe(null);
  });

  test('미리 캡처 뒤 줄에서 기다리던 [링크] 캡처는 떠나면 돌지 않고 업로드도 없다', async () => {
    const { unmount } = render(stage());
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '링크 복사' }));
    });
    await flush();
    expect(captureCalls).toBe(1);
    unmount();
    await settle(0);
    expect(captureCalls).toBe(1);
    expect(fetchCalls).toBe(0);
  });

  test('[링크] 캡처 중에 내용이 바뀌면 업로드하지 않고 경고도 없다', async () => {
    canShare = false;
    const { rerender } = render(stage());
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '링크 복사' }));
    });
    await flush();
    rerender(stage({ ...MOVIE, title: 'OTHER' }));
    await flush();
    await settle(0);
    expect(fetchCalls).toBe(0);
    expect(screen.queryByRole('alert') === null).toBe(true);
    expect(screen.getByTestId('result-link').getAttribute('aria-busy')).toBe(null);
  });

  test('[링크] 캡처 중에 결과 화면을 떠나면 업로드하지 않는다', async () => {
    canShare = false;
    const { unmount } = render(stage());
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '링크 복사' }));
    });
    await flush();
    unmount();
    await settle(0);
    expect(fetchCalls).toBe(0);
  });

  test('[공유] 업로드 중에 내용이 바뀌면 공유 시트 · 클립보드 · 통보 · 링크 없이 멈춘다', async () => {
    canShare = false;
    let release!: () => void;
    globalThis.fetch = (() => {
      fetchCalls += 1;
      return new Promise<Response>((r) => { release = () => r(new Response(JSON.stringify({ id: 'abc' }), { status: 200 })); });
    }) as unknown as typeof fetch;
    const share = jest.fn(() => Promise.resolve());
    const writeText = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { configurable: true, writable: true, value: share });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, writable: true, value: { writeText } });
    try {
      const { rerender } = render(stage());
      await flush();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '링크 공유' }));
      });
      await settle(0);
      expect(fetchCalls).toBe(1);
      rerender(stage({ ...MOVIE, title: 'OTHER' }));
      await flush();
      await act(async () => release());
      await flush();
      expect(share).not.toHaveBeenCalled();
      expect(writeText).not.toHaveBeenCalled();
      expect(screen.getByTestId('result-toast').textContent).toBe('');
      expect(screen.queryByTestId('result-expiry') === null).toBe(true);
      expect(screen.queryByRole('alert') === null).toBe(true);
    } finally {
      delete (navigator as unknown as Record<string, unknown>).share;
    }
  });
});

describe('무드 준비 — 모든 캡처가 무드 청크를 기다린다', () => {
  async function clickLink() {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '링크 복사' }));
    });
    await flush();
  }

  // 청크 로드 실패 — 상한 타이머만 손으로 터뜨린다.
  for (const [env, share] of [['공유 시트', true], ['다운로드', false]] as const) {
    for (const button of ['이미지 저장', '링크 복사']) {
      test(`${env} 환경 [${button}]: 무드가 끝내 안 붙으면 상한 뒤 캡처 없이 경고하고, 늦게 붙으면 다시 눌러 된다`, async () => {
        canShare = share;
        moodReady = false;
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const realSetTimeout = globalThis.setTimeout;
        const expire: Array<() => void> = [];
        const timers = jest.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...args: unknown[]) => {
          if (ms !== MOOD_WAIT_MS) return realSetTimeout(fn, ms, ...args);
          expire.push(fn);
          return 0;
        }) as unknown as typeof setTimeout);
        render(stage());
        timers.mockRestore();
        await flush();
        clickSync(button);
        await flush();
        expect(screen.queryByRole('alert') === null).toBe(true);

        await act(async () => expire.forEach((fn) => fn()));
        await waitFor(() => expect(!!screen.queryByRole('alert')).toBe(true));
        expect([captureCalls, fetchCalls, downloadCalls, shareFileCalls.length]).toEqual([0, 0, 0, 0]);

        await attachMood();
        clickSync(button);
        await waitFor(() => expect(captureCalls).toBe(1));
        await settle(0);
        expect(screen.queryByRole('alert') === null).toBe(true);
      });
    }
  }

  test('다운로드 환경 [저장]: 무드가 붙기 전엔 캡처 · 내려받기가 없고, 붙으면 캡처해 내려받는다', async () => {
    canShare = false;
    moodReady = false;
    render(stage());
    await flush();
    clickSync('이미지 저장');
    await flush();
    expect(captureCalls).toBe(0);
    expect(downloadCalls).toBe(0);
    await attachMood();
    await waitFor(() => expect(captureCalls).toBe(1));
    await settle(0);
    expect(downloadCalls).toBe(1);
    expect(screen.getByTestId('result-toast').textContent).toBe('저장했어요');
  });

  test('[링크]: 무드가 붙기 전엔 캡처 · 업로드가 없고, 붙으면 캡처한 뒤 업로드한다', async () => {
    canShare = false;
    moodReady = false;
    render(stage());
    await flush();
    await clickLink();
    expect(captureCalls).toBe(0);
    expect(fetchCalls).toBe(0);
    await attachMood();
    await waitFor(() => expect(captureCalls).toBe(1));
    expect(pending[0].opts.pixelRatio).toBe(1);
    await settle(0);
    expect(fetchCalls).toBe(1);
  });

  test('공유 시트 환경: 무드가 붙으면 미리 캡처 → [링크] 캡처 순서로 하나씩 돈다', async () => {
    moodReady = false;
    render(stage());
    await flush();
    await clickLink();
    expect(captureCalls).toBe(0);
    await attachMood();
    await waitFor(() => expect(captureCalls).toBe(1));
    expect(pending[0].opts.pixelRatio).toBe(undefined);
    await settle(0);
    expect(captureCalls).toBe(2);
    expect(pending[1].opts.pixelRatio).toBe(1);
    await settle(1);
    expect(maxActive).toBe(1);
    expect(fetchCalls).toBe(1);
  });

  test('무드를 기다리던 [링크] · [저장]은 내용이 바뀌면 캡처 · 업로드 · 경고 없이 풀린다', async () => {
    canShare = false;
    moodReady = false;
    const { rerender } = render(stage());
    await flush();
    await clickLink();
    rerender(stage({ ...MOVIE, title: 'OTHER' }));
    await flush();
    expect(screen.getByTestId('result-link').getAttribute('aria-busy')).toBe(null);
    clickSync('이미지 저장');
    await flush();
    rerender(stage({ ...MOVIE, title: 'THIRD' }));
    await flush();
    await attachMood();
    expect(captureCalls).toBe(0);
    expect(fetchCalls).toBe(0);
    expect(downloadCalls).toBe(0);
    expect(screen.queryByRole('alert') === null).toBe(true);
    expect(screen.getByTestId('result-save').getAttribute('aria-busy')).toBe(null);
  });

  test('무드를 기다리던 [링크]는 결과 화면을 떠나면 캡처 · 업로드하지 않는다', async () => {
    canShare = false;
    moodReady = false;
    const { unmount } = render(stage());
    await flush();
    await clickLink();
    const tickets = Array.from(document.querySelectorAll('[data-testid="ticket"]'));
    expect(tickets.length > 0).toBe(true);
    unmount();
    await attachMood(tickets);
    expect(captureCalls).toBe(0);
    expect(fetchCalls).toBe(0);
  });
});
