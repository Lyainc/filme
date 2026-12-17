import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ROOT, contrast, css, darkBlock, hexVar, readVar, rootBlock } from './cssTokens';

// WCAG AA 대비 검증(#650 → #826 S1) — --pr 글자 토큰이 라이트 · 다크 각각 세 표면(stage · s1 · s2)
// 위에서 하한을 지키는지 globals.css 값으로 순수 계산한다. 세 표면이 전부 불투명이라 픽셀 샘플링과
// 등가다. 글자 토큰(ink · ink-2 · ink-3 · warn)은 12px 메타에도 쓰이므로 전부 4.5:1. accent는 글자로
// 쓰지 않고(결정 5-A) 채움 · 선택 표시라 비글자 하한 3:1을 stage 위에서, 그 채움 위 글자(accent-ink)는 4.5:1.

const SURFACES = ['stage', 's1', 's2'] as const;
const TEXT = ['ink', 'ink-2', 'ink-3', 'warn'] as const;
const THEMES = [['light', rootBlock], ['dark', darkBlock]] as const;

describe('#826 S1 — --pr 글자 토큰이 세 표면 위 4.5:1 이상', () => {
  for (const [theme, block] of THEMES) {
    for (const t of TEXT) {
      for (const s of SURFACES) {
        test(`${theme} ${t} on ${s}`, () => {
          expect(contrast(hexVar(block, `pr-${t}`), hexVar(block, `pr-${s}`))).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

describe('#826 S1 — 강조 채움', () => {
  for (const [theme, block] of THEMES) {
    test(`${theme} accent-ink on accent ≥ 4.5`, () => {
      expect(contrast(hexVar(block, 'pr-accent-ink'), hexVar(block, 'pr-accent'))).toBeGreaterThanOrEqual(4.5);
    });
    test(`${theme} accent vs stage (비글자) ≥ 3`, () => {
      expect(contrast(hexVar(block, 'pr-accent'), hexVar(block, 'pr-stage'))).toBeGreaterThanOrEqual(3);
    });
  }
});

// #853 — accent가 글자 · 포커스 표시로 쓰이는 자리. 사용처별 실측표: docs/reviews/853-contrast.md.
describe('#853 — accent 전경 자리', () => {
  for (const [theme, block] of THEMES) {
    const accent = hexVar(block, 'pr-accent');
    test(`${theme} 포커스 링은 알파 없는 accent`, () => {
      expect(readVar(block, 'pr-focus-ring')).toBe('var(--pr-accent)');
    });
    for (const s of SURFACES) {
      test(`${theme} accent(포커스 링 · 선택 표시) vs ${s} ≥ 3`, () => {
        expect(contrast(accent, hexVar(block, `pr-${s}`))).toBeGreaterThanOrEqual(3);
      });
    }
  }
  test('::selection 글자는 on-accent 잉크', () => {
    expect(css).toMatch(/::selection\s*\{[^}]*color:\s*var\(--pr-accent-ink\)/);
  });
});

describe('#853 — 크롬에 accent 글자색 · 흐린 포커스 링이 다시 들어오지 않는다', () => {
  // 로고(워드마크 me)와 비글자 아이콘(별점 별)만 예외 — 판정 근거는 docs/reviews/853-contrast.md.
  const ALLOW = new Set(['src/components/v2/Wordmark.tsx', 'src/components/v2/pickers/RatingPicker.tsx']);
  // hover:text-accent 같은 변형 접두사까지 잡고 text-accent-ink · text-accent/40은 빼는 클래스 토큰 경계.
  const TEXT_ACCENT = /(?:^|[\s'"`:])text-accent(?![-\w/])/;
  const sources = Array.from(new Bun.Glob('src/**/*.{ts,tsx}').scanSync({ cwd: ROOT }))
    .filter((f) => !f.startsWith('src/components/moods/'))
    .map((f) => [f, readFileSync(join(ROOT, f), 'utf8')] as const);

  test('text-accent 글자색 없음', () => {
    expect(sources.filter(([f, src]) => !ALLOW.has(f) && TEXT_ACCENT.test(src)).map(([f]) => f)).toEqual([]);
  });
  test('ring-accent-soft 포커스 링 없음', () => {
    expect(sources.filter(([, src]) => src.includes('ring-accent-soft')).map(([f]) => f)).toEqual([]);
  });
});
