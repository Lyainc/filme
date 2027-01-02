import { describe, expect, test } from 'bun:test';
import { SAMPLE_CASES, sampleCases } from '@/constants/sampleCases';
import { SAMPLE_TICKETS, sampleMatrix } from '@/constants/sampleTickets';

// 무드 × 영화 교차표 (#847)
describe('sampleMatrix', () => {
  const cells = sampleMatrix();
  const ids = SAMPLE_TICKETS.map((s) => s.id);
  const sample = (id: string) => SAMPLE_TICKETS.find((s) => s.id === id)!;

  test('36칸이고 id가 유일하다', () => {
    expect(cells).toHaveLength(36);
    expect(new Set(cells.map((c) => c.id)).size).toBe(36);
  });

  test('모든 무드 × 영화 조합이 무드별로 묶여 있다', () => {
    expect(cells.map((c) => c.id)).toEqual(ids.flatMap((mood) => ids.map((film) => `${mood}__${film}`)));
  });

  test('무드는 layout·components를, 영화는 movieInfo·posterSrc를 정한다', () => {
    for (const c of cells) {
      expect<string>(c.components.layout).toBe(c.mood);
      expect(c.components).toEqual(sample(c.mood).components);
      expect(c.movieInfo).toEqual(sample(c.film).movieInfo);
      expect(c.posterSrc).toBe(sample(c.film).posterSrc);
    }
  });
});

describe('sampleCases', () => {
  const cells = sampleCases();

  test('무드마다 같은 여섯 사례의 값과 로고를 쓴다', () => {
    expect(SAMPLE_CASES.map((c) => c.id)).toEqual(['normal', 'full', 'seats', 'rows', 'empty', 'wide']);
    expect(cells).toHaveLength(SAMPLE_TICKETS.length * SAMPLE_CASES.length);
    for (const mood of SAMPLE_TICKETS) {
      for (const c of SAMPLE_CASES) {
        const cell = cells.find((s) => s.id === `${mood.id}__${c.id}`)!;
        expect(cell.movieInfo).toEqual(c.movieInfo);
        expect(cell.posterSrc).toBe(c.posterSrc);
        expect(cell.components).toEqual({
          ...mood.components, chain: c.chain, format: c.format,
          chainVisible: c.id !== 'empty', formatVisible: c.id !== 'empty',
        });
      }
    }
  });

  test('긴 값, 좌석, 빈 값, 로고 비율을 구분한다', () => {
    const [normal, full, seats, rows, empty, wide] = SAMPLE_CASES;
    expect(full.movieInfo.actors?.split(',')).toHaveLength(3);
    expect(seats.movieInfo.seat).toBe('D열 4번, 5번, 6번');
    expect(rows.movieInfo.seat).toBe('D열 4번, E열 5번');
    expect(empty.movieInfo).toMatchObject({ quote: '', signature: '', bookingNumber: '' });
    expect([empty.chain, empty.format]).toEqual(['', '']);
    const widths = [normal.chain, normal.format, wide.format].map((src) =>
      decodeURIComponent(src).match(/width="(\d+)" height="100"/)?.[1]
    );
    expect(widths).toEqual(['200', '340', '1040']);
  });
});
