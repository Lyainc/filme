import { SAMPLE_TICKETS, type SampleMatrixCell } from './sampleTickets';

const sample = (id: string) => SAMPLE_TICKETS.find((ticket) => ticket.id === id)!;
const night = sample('stub');
const long = sample('35mm');
const venue = sample('35mm-landscape').movieInfo;
const ordinary = { ...night.movieInfo, quote: '건너편의 불빛이 먼저 도착했다' };

// 같은 도형의 가로세로비만 바꿔 스탬프의 폭 제한을 확인한다.
function logo(ratio: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ratio * 100}" height="100" viewBox="0 0 200 100" preserveAspectRatio="none"><path d="M0 0H90V100H0ZM110 0H200V100H110Z"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const stamps = { chain: logo(2), format: logo(3.4) };
const normal = { posterSrc: night.posterSrc, movieInfo: ordinary, ...stamps };

export const SAMPLE_CASES = [
  { id: 'normal', ...normal },
  {
    id: 'full',
    posterSrc: long.posterSrc,
    movieInfo: {
      ...long.movieInfo,
      title: '여름의 끝에서 우리가 나눈 이야기 그리고 다시 돌아온 계절',
      titleOg: 'WHAT WE SHARED AT THE END OF SUMMER AND THE SEASON THAT CAME BACK TO US',
      actors: 'Élodie Marchand-Vasseur, Aurélie Deschamps-Beltrán, Alexander Lindqvist-Sørensen',
      theater: venue.theater,
      screen: 'Dolby Cinema 프리미엄 특별상영관',
      quote: sample('criterion').movieInfo.quote,
      bookingNumber: '2026-0802-1610-F09',
    },
    ...stamps,
  },
  { id: 'seats', ...normal, movieInfo: { ...ordinary, seat: 'D열 4번, 5번, 6번' } },
  { id: 'rows', ...normal, movieInfo: { ...ordinary, seat: 'D열 4번, E열 5번' } },
  {
    id: 'empty',
    posterSrc: night.posterSrc,
    movieInfo: { ...ordinary, quote: '', signature: '', bookingNumber: '' },
    chain: '',
    format: '',
  },
  { id: 'wide', ...normal, format: logo(10.4) },
];

export function sampleCases(): SampleMatrixCell[] {
  return SAMPLE_TICKETS.flatMap((mood) =>
    SAMPLE_CASES.map(({ id, posterSrc, movieInfo, chain, format }) => ({
      id: `${mood.id}__${id}`,
      mood: mood.id,
      film: id,
      posterSrc,
      movieInfo,
      components: { ...mood.components, chain, format, chainVisible: !!chain, formatVisible: !!format },
    }))
  );
}
