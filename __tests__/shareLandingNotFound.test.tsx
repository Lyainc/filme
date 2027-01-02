/**
 * #826 S7 — /t/[id] 만료·없음은 404, 조회 실패는 재시도 가능한 503이다.
 * Cache-Control(s-maxage)은 성공 경로에만 건다.
 */
import { describe, expect, test, afterAll, afterEach, beforeEach, mock } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

const real = { ...require('@vercel/blob') };
const listMock = mock(async (..._args: unknown[]): Promise<{ blobs: unknown[] }> => ({ blobs: [] }));
mock.module('@vercel/blob', () => ({ ...real, list: listMock }));

const page = require('@/pages/t/[id]') as typeof import('@/pages/t/[id]');
const { getServerSideProps } = page;
const TicketLanding = page.default;

afterAll(() => {
  mock.module('@vercel/blob', () => real);
});

beforeEach(() => listMock.mockReset());

function makeRes() {
  const headers: Record<string, string> = {};
  return {
    statusCode: 200,
    headers,
    setHeader: mock((k: string, v: string) => {
      headers[k] = v;
    }),
  };
}

async function run(id: unknown) {
  const res = makeRes();
  const result = (await getServerSideProps({
    params: id === undefined ? {} : { id },
    req: { headers: { host: 'filme.app' } },
    res,
  } as never)) as Record<string, unknown>;
  return { res, result };
}

function expectExpired(res: ReturnType<typeof makeRes>, result: Record<string, unknown>) {
  expect(res.statusCode).toBe(404);
  expect(result.props).toEqual({ expired: true });
  expect('notFound' in result).toBe(false);
  const cc = Object.entries(res.headers).filter(([k]) => k.toLowerCase() === 'cache-control');
  expect(cc.some(([, v]) => v.includes('s-maxage'))).toBe(false);
}

describe('공유 랜딩 getServerSideProps 빈 상태', () => {
  test('jpg가 없으면 404 + expired props', async () => {
    listMock.mockResolvedValue({ blobs: [{ pathname: 't/abc.json', url: 'https://b/x.json' }] });
    const { res, result } = await run('abc');
    expectExpired(res, result);
  });

  test('id가 비면 404 + expired props (list 호출 없음)', async () => {
    const { res, result } = await run(undefined);
    expectExpired(res, result);
    expect(listMock).not.toHaveBeenCalled();
  });

  test('조회 장애는 503, 캐시 금지, 만료 대신 다시 시도', async () => {
    listMock.mockRejectedValue(new Error('private failure'));
    const { res, result } = await run('abc');
    expect(res.statusCode).toBe(503);
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(result.props).toEqual({ unavailable: true });
    const html = renderToStaticMarkup(<TicketLanding unavailable />);
    expect(html).toContain('티켓을 불러오지 못했어요');
    expect(html).toMatch(/<button[^>]*>다시 시도<\/button>/);
    expect(html).not.toMatch(/만료된 링크|private failure|og:image/);
  });

  test('성공 경로는 200 유지 + s-maxage 유지', async () => {
    listMock.mockResolvedValue({
      blobs: [{ pathname: 't/abc.jpg', url: 'https://b/abc.jpg' }],
    });
    const { res, result } = await run('abc');
    expect(res.statusCode).toBe(200);
    expect('notFound' in result).toBe(false);
    expect((result.props as Record<string, unknown>).imageUrl).toBe('https://b/abc.jpg');
    expect(res.headers['Cache-Control']).toContain('s-maxage');
  });
});

describe('공유 랜딩 이미지 크기 = 여백을 더한 공유 JPEG 크기', () => {
  // 다른 파일이 남긴 전역 fetch에 기대지 않는다(docs/TESTING.md 6절).
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  test.each([
    ['minimal', 1000, 1614],
    ['35mm-landscape', 1614, 1000],
  ])('%s → %i×%i', async (layout, width, height) => {
    listMock.mockResolvedValue({
      blobs: [
        { pathname: 't/abc.jpg', url: 'https://b/abc.jpg' },
        { pathname: 't/abc.json', url: 'https://b/abc.json' },
      ],
    });
    const fetchMock = mock(async () => Response.json({ layout }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const { result } = await run('abc');
    expect(fetchMock).toHaveBeenCalledWith('https://b/abc.json');
    expect(result.props).toMatchObject({ width, height });
  });
});

describe('공유 랜딩 빈 상태 렌더', () => {
  const html = renderToStaticMarkup(<TicketLanding expired />);

  test('제목과 홈 CTA를 그린다', () => {
    expect(html).toContain('만료된 링크예요');
    expect(html).toMatch(/<a [^>]*href="\/"[^>]*>나도 티켓 만들기<\/a>/);
    expect(html).toContain('aria-label="FILME 홈"');
  });

  test('티켓 이미지와 og/twitter image 메타가 없다', () => {
    expect(html.includes('<img')).toBe(false);
    expect(html.includes('og:image')).toBe(false);
    expect(html.includes('twitter:image')).toBe(false);
  });
});
