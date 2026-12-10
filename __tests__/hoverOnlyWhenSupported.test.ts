import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import postcss from 'postcss';

// 터치 기기에서 탭한 뒤 hover 스타일이 남지 않게 hover를 hover 가능 기기로 한정한다(#863).
// Tailwind `hover:` 유틸리티는 설정 플래그가, globals.css에 직접 쓴 `:hover`는 미디어쿼리가 막는다.
describe('hover는 hover 가능 기기에서만 붙는다 (#863)', () => {
  it('Tailwind hoverOnlyWhenSupported가 켜져 있다', () => {
    const config = require('../tailwind.config.js');
    expect(config.future?.hoverOnlyWhenSupported).toBe(true);
  });

  // Tailwind 플래그가 내는 조건과 같은 문자열만 허용한다. 부분 일치로 보면
  // `(hover: hover), (pointer: coarse)`처럼 터치에서 다시 켜지는 조건도 통과한다.
  const HOVER_MEDIA = '(hover:hover)and(pointer:fine)'; // 공백을 지운 형태

  it('globals.css의 :hover 규칙은 전부 (hover: hover) and (pointer: fine) 미디어 안에 있다', () => {
    const css = readFileSync(join(__dirname, '../src/styles/globals.css'), 'utf8');
    const ungated: string[] = [];
    postcss.parse(css).walkRules((rule) => {
      if (!rule.selector.includes(':hover')) return;
      for (let node: postcss.Node | undefined = rule.parent; node; node = node.parent) {
        if (node.type === 'atrule' && (node as postcss.AtRule).name === 'media'
          && (node as postcss.AtRule).params.replace(/\s+/g, '') === HOVER_MEDIA) return;
      }
      ungated.push(rule.selector);
    });
    expect(ungated).toEqual([]);
  });
});
