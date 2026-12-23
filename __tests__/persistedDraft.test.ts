import { describe, expect, test } from 'bun:test';
import { sanitizeComponents, sanitizeFieldVisibility, sanitizeMovieInfo } from '../src/utils/persistedDraft';
import { INITIAL_STATE } from '../src/hooks/usePhototicket';

const movieInfo = { ...INITIAL_STATE.movieInfo, title: '기생충', rating: 4.5, movieCd: '20183782' };
const components = {
  ...INITIAL_STATE.components,
  layout: 'stub',
  material: 'vintage',
  coating: 'metal',
  posterFit: 'cover',
  quoteFont: 'batang',
  signatureFont: 'flower',
  backgroundPatternImage: '',
  backgroundPatternScale: 1.5,
  backgroundPatternOpacity: 0.2,
};

describe('#864 persistedDraft', () => {
  test('정상 값은 전부 보존한다', () => {
    expect(sanitizeMovieInfo(movieInfo)).toEqual(movieInfo);
    expect<unknown>(sanitizeComponents(components)).toEqual(components);
    expect(sanitizeFieldVisibility(INITIAL_STATE.fieldVisibility)).toEqual(INITIAL_STATE.fieldVisibility);
  });

  test('타입이 틀린 키만 버린다', () => {
    expect(sanitizeMovieInfo({ title: 123, theater: 'CGV', isReissue: 'true', rating: '5', seat: null })).toEqual({ theater: 'CGV' });
    expect(sanitizeComponents({ chainScale: '1', posterOpacity: Infinity, chainVisible: 1, themeColor: '#000000' })).toEqual({
      themeColor: '#000000',
    });
    expect(sanitizeFieldVisibility({ seat: 'yes', runtime: false })).toEqual({ runtime: false });
  });

  test('허용값 밖의 유니온과 범위 밖 평점을 버린다', () => {
    expect(sanitizeMovieInfo({ releaseDateFormat: 'us', watchDateFormat: 'us', releaseDateGranularity: 'month', rating: 6 })).toEqual({});
    expect(sanitizeMovieInfo({ rating: -1 })).toEqual({});
    expect(
      sanitizeComponents({ layout: '없는무드', material: 'gold', coating: 'matte', posterFit: 'fill', quoteFont: 'serif', signatureFont: 'toString' }),
    ).toEqual({});
  });

  test('객체가 아니거나 배열이면 빈 객체', () => {
    for (const input of [undefined, null, 1, 'x', true, ['title']]) {
      expect(sanitizeMovieInfo(input)).toEqual({});
      expect(sanitizeComponents(input)).toEqual({});
      expect(sanitizeFieldVisibility(input)).toEqual({});
    }
  });

  test('알 수 없는 키를 버린다', () => {
    const input = JSON.parse('{"nope":"x","toString":"x","__proto__":"x"}');
    expect(Object.keys(sanitizeMovieInfo(input))).toEqual([]);
    expect(Object.keys(sanitizeComponents(input))).toEqual([]);
    expect(Object.keys(sanitizeFieldVisibility(input))).toEqual([]);
  });
});
