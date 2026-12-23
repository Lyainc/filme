// 저장본(localStorage)의 내부 필드 검증(#864) — 잘못된 키만 버리고, 빈 자리는 호출부의 기본값 병합이 메운다.
import type { DateFormatToken, DateGranularity, MovieInfo, QuoteFont, TicketComponents, TicketField } from '@/types';
import { ALL_FIELDS_ON } from '@/constants/fieldVisibility';
import { COATING_OPTIONS, MATERIAL_OPTIONS } from '@/utils/constants';
import { LAYOUTS } from '@/utils/layouts';

type Check = (value: unknown) => boolean;

const isString: Check = (v) => typeof v === 'string';
const isBoolean: Check = (v) => typeof v === 'boolean';
const isNumber: Check = (v) => Number.isFinite(v);
const isRating: Check = (v) => typeof v === 'number' && v >= 0 && v <= 5;
const oneOf = (values: readonly string[]): Check => (v) => typeof v === 'string' && values.includes(v);

// Record<Union, true> — 유니온과 어긋나면 컴파일 에러가 난다.
const DATE_FORMATS: Record<DateFormatToken, true> = { iso: true, 'kr-compact': true, 'cinema-mono': true, 'en-long': true };
const GRANULARITIES: Record<DateGranularity, true> = { year: true, 'year-month': true, date: true };
const POSTER_FITS: Record<NonNullable<TicketComponents['posterFit']>, true> = { contain: true, cover: true };
const USER_FONTS: Record<QuoteFont, true> = {
  auto: true, gothic: true, batang: true, hand: true, ink: true, eunyoung: true, brush: true, coolguy: true, flower: true,
};

const isDateFormat = oneOf(Object.keys(DATE_FORMATS));
const isUserFont = oneOf(Object.keys(USER_FONTS));

const MOVIE_INFO_CHECKS = {
  title: isString,
  titleOg: isString,
  releaseDate: isString,
  releaseDateGranularity: oneOf(Object.keys(GRANULARITIES)),
  releaseDateFormat: isDateFormat,
  reissueDate: isString,
  isReissue: isBoolean,
  watchDate: isString,
  watchDateFormat: isDateFormat,
  watchTime: isString,
  theater: isString,
  screen: isString,
  seat: isString,
  actors: isString,
  rating: isRating,
  runtime: isString,
  bookingNumber: isString,
  movieCd: isString,
  signature: isString,
  quote: isString,
} satisfies Record<keyof MovieInfo, Check>;

const COMPONENT_CHECKS = {
  layout: oneOf(LAYOUTS.map((l) => l.id)),
  chain: isString,
  format: isString,
  chainLabel: isString,
  formatLabel: isString,
  material: oneOf(MATERIAL_OPTIONS.map((o) => o.value)),
  coating: oneOf(COATING_OPTIONS.map((o) => o.value)),
  materialIntensity: isNumber,
  coatingIntensity: isNumber,
  posterOpacity: isNumber,
  componentOpacity: isNumber,
  themeColor: isString,
  chainVisible: isBoolean,
  formatVisible: isBoolean,
  chainScale: isNumber,
  formatScale: isNumber,
  posterFit: oneOf(Object.keys(POSTER_FITS)),
  quoteFont: isUserFont,
  signatureFont: isUserFont,
  signatureImage: isString,
  signatureScale: isNumber,
  backgroundPatternImage: isString,
  backgroundPatternScale: isNumber,
  backgroundPatternOpacity: isNumber,
} satisfies Record<keyof TicketComponents, Check>;

// ALL_FIELDS_ON이 TicketField 전부를 타입으로 강제하므로 키 목록으로 쓴다.
const VISIBILITY_CHECKS = Object.fromEntries(Object.keys(ALL_FIELDS_ON).map((key) => [key, isBoolean]));

function pickValid<T>(input: unknown, checks: Record<string, Check>): Partial<T> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input).filter(([key, value]) => Object.prototype.hasOwnProperty.call(checks, key) && checks[key](value)),
  ) as Partial<T>;
}

export const sanitizeMovieInfo = (input: unknown) => pickValid<MovieInfo>(input, MOVIE_INFO_CHECKS);

export const sanitizeComponents = (input: unknown) => pickValid<TicketComponents>(input, COMPONENT_CHECKS);

export const sanitizeFieldVisibility = (input: unknown) => pickValid<Record<TicketField, boolean>>(input, VISIBILITY_CHECKS);
