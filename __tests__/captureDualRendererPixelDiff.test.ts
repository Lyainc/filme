import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { LAYOUTS } from '../src/utils/layouts';

// #512 — 프리뷰(브라우저 CSS 렌더)와 export 합성(captureToImage.ts)이 포스터 영역에서 실제로 같은
// 픽셀을 내는지, 진짜 소프트웨어 canvas 2D(실제 pixel buffer + getImageData/putImageData)로 검증한다.
// captureComposite.test.ts류는 draw call만 기록하는 가짜 컨텍스트라 순서·인자는 잡아도 "결과 픽셀이
// 맞는가"는 못 잡는다 — 이 파일은 SUT의 bakeColorFilter/applyColorOpsInto를 실제 pixel buffer에 대고
// 그대로 실행시켜, 그 결과값을 직접 읽어 비교한다(재구현이 아니라 실제 코드 경로를 태운다).
//
// #490(불투명 무드 배경이 합성된 포스터를 덮음)과 #495(iOS가 ctx.filter를 drawImage에 안 먹여 포스터
// 색보정이 저장물에서만 빠짐)는 둘 다 "실기기(iOS)에서만" 터졌다 — 데스크톱은 ctx.filter가 먹어서
// 무사했다. 그래서 이 스위트는 iOS를 흉내낸 fake context(HONORED=false, ctx.filter를 drawImage에서
// 무시)로 6무드 × 2 pixelRatio(다운로드 2x/공유 1x) 전부를 실제로 캡처해 포스터 영역 픽셀을 직접
// 읽는다. 데스크톱(ctx.filter가 먹는 환경) 경로는 captureComposite.test.ts의 9개 테스트가 이미
// 커버한다(그 파일의 fake context는 getImageData를 구현 안 해 isCtxFilterHonored()가 감지 실패 →
// 기본값 true로 폴백 — #512에서 무수정).

const HONORED = false; // iOS 흉내 — ctx.filter가 drawImage에 안 먹는다.

const POSTER_RGB: [number, number, number] = [180, 60, 40]; // 임의의 식별 가능한 포스터 원색.
// _shared.tsx PRINT_SIM('saturate(0.92) contrast(1.05)') + material=original·coating=none 기본
// brightness(0.5)(defaultBrightnessForTexture) — #490/#495 실제 회귀가 터진 조합 그대로.
const POSTER_FILTER = 'saturate(0.92) contrast(1.05) brightness(0.5)';

// 무드별 실측 사실(_shared.tsx·MoodXxx.tsx 소스에서 직접 확인, #490/#495 리뷰 코멘트와 동일) — 루트에
// 불투명 배경을 까는 4무드(35mm·editorial·stub·35mm-landscape)와 안 까는 2무드(minimal·criterion).
const MOOD_BACKDROPS: Record<string, string | null> = {
  minimal: null,
  criterion: null,
  '35mm': 'rgb(10, 10, 10)', // Mood35mm.tsx FS_BASE
  editorial: 'rgb(244, 237, 224)', // MoodEditorial.tsx PAPER
  stub: 'rgb(244, 237, 224)', // MoodStub.tsx PAPER
  '35mm-landscape': 'rgb(7, 7, 7)', // Mood35mmLandscape.tsx FS_BASE(35mm과 다른 리터럴)
};

interface Rect { x: number; y: number; w: number; h: number }
type RGBA = [number, number, number, number];

function intersect(a: Rect | null, b: Rect): Rect | null {
  if (!a) return b;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  if (right <= x || bottom <= y) return { x, y, w: 0, h: 0 };
  return { x, y, w: right - x, h: bottom - y };
}

function parseColor(style: unknown): RGBA | null {
  if (typeof style !== 'string' || !style || style === 'transparent') return null;
  let m = style.match(/^#([0-9a-fA-F]{6})$/);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
  }
  m = style.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(',').map((s) => parseFloat(s));
    if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
    return [parts[0], parts[1], parts[2], parts.length > 3 ? Math.round(parts[3] * 255) : 255];
  }
  return null;
}

function isOpaque(c: RGBA | null): boolean {
  return !!c && c[3] >= 250;
}

// ─── html-to-image 모킹 — base PNG를 "그 순간 backdrop 엘리먼트의 실제 backgroundColor"로 태그한다.
// 이게 #490 수정(neutralize-before-toPng)이 실제로 도는지를 재구현 없이 직접 관찰하는 지점이다.
let trackedBackdrop: HTMLElement | null = null;
let trackedBackdropOriginal: RGBA | null = null;
let forcedBaseColor: RGBA | null = null; // safeOverlay 테스트 전용 — backdrop 무관하게 base를 고정.
// 실제로는 data-poster-root 서브트리가 toPng에서 제외돼 그 박스만 base PNG에 구멍으로 남는다
// (#439). forcedBaseColor를 쓰는 fixture는 포스터가 티켓 일부만 차지하므로, 이 구멍을 u<value로
// 흉내낸다(포스터 박스가 티켓 전체인 메인 매트릭스에선 항상 null 그대로 — 필요 없다).
let forcedBaseHoleUMax: number | null = null;

function taggedUrl(c: RGBA | null): string {
  return c ? `data:image/png;base64,BASE#solid=${encodeURIComponent(JSON.stringify(c))}` : 'data:image/png;base64,BASE';
}

// 스프레드 스냅샷 + afterAll 복원 — 살아있는 네임스페이스를 붙들면 복원이 no-op이 된다(#611).
// 안 되돌리면 이 toPng 스텁이 프로세스 끝까지 남아, 캡처의 자연 실패에 기대는 뒤 파일이
// 항상 성공을 받는다(#618, captureComposite와 동일 사유).
const realHtmlToImage = { ...require('html-to-image') };
mock.module('html-to-image', () => ({
  toPng: () => {
    if (forcedBaseColor) return Promise.resolve(taggedUrl(forcedBaseColor));
    const live = trackedBackdrop ? parseColor(trackedBackdrop.style.backgroundColor) : null;
    return Promise.resolve(isOpaque(live) ? taggedUrl(trackedBackdropOriginal) : taggedUrl(null));
  },
}));

// captureToImage.ts는 isCtxFilterHonored()의 감지 결과를 모듈 스코프 변수에 영구 메모이즈한다
// (실제 런타임에선 페이지 수명 내내 환경이 안 바뀌니 맞는 설계다). 그런데 bun test는 한 프로세스
// 안에서 캡처 테스트들이 서로 다른 캔버스 환경을 번갈아 태우므로, 먼저 돈 파일의 판정(예:
// getImageData 미구현 → true 폴백)이 이 파일로 샌다. 그래서 매 테스트 앞에서 감지를 비워 아래
// FakeCtx 환경으로 다시 재게 하고, 끝나면 다시 비워 이후 파일이 자기 환경으로 새로 감지하게 한다.
//
// **`delete require.cache[...]`로 모듈 인스턴스를 새로 받는 방식이었는데 그건 못 쓴다(#611)** —
// 다른 파일이 `@/utils/captureToImage`를 `mock.module`로 한 번이라도 가로채면(resultPanelShareGating)
// 캐시를 지워도 mock 레지스트리가 먼저 잡아 같은(=이미 메모된) 인스턴스를 돌려주기 때문이다.
// 리셋 함수는 그 인스턴스 자체의 메모를 비우므로 가로채기와 무관하게 동작한다.
const { captureNodeToJpeg, applyCssColorFilterToPixel, exportMargins, resetCtxFilterProbeForTest } =
  require('../src/utils/captureToImage') as typeof import('../src/utils/captureToImage');

afterAll(() => {
  mock.module('html-to-image', () => realHtmlToImage);
  resetCtxFilterProbeForTest();
});

// ─── 진짜 소프트웨어 canvas 2D — 실제 Uint8ClampedArray backing buffer + getImageData/putImageData.
// SUT의 bakeColorFilter/applyColorOpsInto가 이 buffer에 대고 그대로 돌아간다(재구현 아님).
let THROW_ON_BLEND = false; // safeOverlay 실패-경로 테스트 전용 — 오버레이 fillRect(비-source-over)만 throw.
const ctxCache = new WeakMap<HTMLCanvasElement, FakeCtx>();

class FakeCtx {
  canvas: HTMLCanvasElement;
  buf: Uint8ClampedArray;
  fillStyle: unknown = '#000000';
  filter = 'none';
  globalAlpha = 1;
  globalCompositeOperation = 'source-over';
  imageSmoothingEnabled = false;
  imageSmoothingQuality = 'low';
  private stack: Array<{ clip: Rect | null; fillStyle: unknown; filter: string; globalAlpha: number; globalCompositeOperation: string }> = [];
  private clipRect: Rect | null = null;
  private pendingRect: Rect | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.buf = new Uint8ClampedArray(Math.max(1, canvas.width) * Math.max(1, canvas.height) * 4);
    allocatedCanvases.push(this);
  }

  save() {
    this.stack.push({ clip: this.clipRect, fillStyle: this.fillStyle, filter: this.filter, globalAlpha: this.globalAlpha, globalCompositeOperation: this.globalCompositeOperation });
  }
  restore() {
    const s = this.stack.pop();
    if (!s) return; // 실제 Canvas 2D와 동일 — 빈 스택 restore()는 조용히 무시.
    this.clipRect = s.clip;
    this.fillStyle = s.fillStyle;
    this.filter = s.filter;
    this.globalAlpha = s.globalAlpha;
    this.globalCompositeOperation = s.globalCompositeOperation;
  }
  beginPath() { this.pendingRect = null; }
  rect(x: number, y: number, w: number, h: number) { this.pendingRect = { x, y, w, h }; }
  clip() { if (this.pendingRect) this.clipRect = intersect(this.clipRect, this.pendingRect); }

  private blend(rect: Rect, sample: (u: number, v: number) => RGBA) {
    const canvasBounds = { x: 0, y: 0, w: this.canvas.width, h: this.canvas.height };
    const r = intersect(this.clipRect, intersect(canvasBounds, rect)!);
    if (!r || r.w <= 0 || r.h <= 0) return;
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(this.canvas.width, Math.ceil(r.x + r.w));
    const y1 = Math.min(this.canvas.height, Math.ceil(r.y + r.h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const u = rect.w > 0 ? (px + 0.5 - rect.x) / rect.w : 0;
        const v = rect.h > 0 ? (py + 0.5 - rect.y) / rect.h : 0;
        const [sr, sg, sb, sa255] = sample(u, v);
        const i = (py * this.canvas.width + px) * 4;
        const sa = (sa255 / 255) * this.globalAlpha;
        if (this.globalCompositeOperation === 'destination-in') {
          const da = this.buf[i + 3] / 255;
          this.buf[i + 3] = Math.round(da * sa * 255);
          continue;
        }
        // source-over(기본) — 이 스위트가 쓰는 blend 모드는 이 둘뿐이라 나머지는 안 구현.
        const da = this.buf[i + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA <= 0) { this.buf[i] = 0; this.buf[i + 1] = 0; this.buf[i + 2] = 0; this.buf[i + 3] = 0; continue; }
        this.buf[i] = Math.round((sr * sa + this.buf[i] * da * (1 - sa)) / outA);
        this.buf[i + 1] = Math.round((sg * sa + this.buf[i + 1] * da * (1 - sa)) / outA);
        this.buf[i + 2] = Math.round((sb * sa + this.buf[i + 2] * da * (1 - sa)) / outA);
        this.buf[i + 3] = Math.round(outA * 255);
      }
    }
  }

  fillRect(x: number, y: number, w: number, h: number) {
    // safeOverlay 실패-경로 주입 지점 — compositeOverlay는 clip() 직후 이 fillRect를 부르므로,
    // 여기서 throw하면 정확히 "clip 이후~restore 이전" 구간에서 실패하는 실제 시나리오가 된다.
    if (THROW_ON_BLEND && this.globalCompositeOperation !== 'source-over') {
      throw new Error('injected overlay fillRect failure');
    }
    const c = parseColor(this.fillStyle);
    if (!c) return; // gradient/pattern fillStyle — 이 스위트 어떤 통과 케이스도 실제 색이 필요 없다.
    if (this.fillOpaqueFast(x, y, w, h, c)) return;
    this.blend({ x, y, w, h }, () => c);
  }

  // 불투명 단색 + source-over + globalAlpha===1이면 대상(destination) 값과 무관하게 결과가 항상
  // source 색 그대로다(sa=1 → outA=1, color=sr) — blend() 공식으로 유도되는 수학적 사실이라 destination
  // 내용에 기대지 않고 항상 안전하다(#811). 한 행만 픽셀별로 채운 뒤 나머지 행은 buf.set(subarray)로
  // 복제해 픽셀당 배열 할당·나눗셈을 없앤다. 조건이 하나라도 안 맞으면 false를 돌려줘 기존 blend()
  // 경로로 폴백한다(텍스처 오버레이의 soft-light 등 비-opaque 케이스는 그대로 느린 경로를 탄다).
  private fillOpaqueFast(x: number, y: number, w: number, h: number, c: RGBA): boolean {
    if (c[3] !== 255 || this.globalAlpha !== 1 || this.globalCompositeOperation !== 'source-over') return false;
    const canvasBounds = { x: 0, y: 0, w: this.canvas.width, h: this.canvas.height };
    const r = intersect(this.clipRect, intersect(canvasBounds, { x, y, w, h })!);
    if (!r || r.w <= 0 || r.h <= 0) return true; // 채울 픽셀이 없다 — 처리 완료로 취급.
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(this.canvas.width, Math.ceil(r.x + r.w));
    const y1 = Math.min(this.canvas.height, Math.ceil(r.y + r.h));
    const rowW = x1 - x0;
    if (rowW <= 0 || y1 <= y0) return true;
    const cw = this.canvas.width;
    const rowBuf = new Uint8ClampedArray(rowW * 4);
    for (let i = 0; i < rowW; i++) {
      rowBuf[i * 4] = c[0]; rowBuf[i * 4 + 1] = c[1]; rowBuf[i * 4 + 2] = c[2]; rowBuf[i * 4 + 3] = 255;
    }
    for (let py = y0; py < y1; py++) {
      this.buf.set(rowBuf, (py * cw + x0) * 4);
    }
    return true;
  }

  drawImage(src: unknown, dx: number, dy: number, dw?: number, dh?: number) {
    // isCtxFilterHonored()의 1×1 probe는 3-arg 오버로드(drawImage(image, dx, dy))를 쓴다 —
    // dw/dh 미지정 시 소스의 자연 크기로 그린다(실제 Canvas 2D와 동일 동작).
    if (dw === undefined || dh === undefined) {
      const nat = naturalSize(src);
      dw = nat.w;
      dh = nat.h;
    }
    // HONORED가 이 파일 전체에서 항상 false라 useFilter는 항상 false — 필터를 고려할 필요가 없다
    // (아래 두 빠른 경로 모두 이 전제 위에 있다).
    if (this.drawConstantColorFast(src, dx, dy, dw, dh)) return;
    if (this.drawCanvasCopyFast(src, dx, dy, dw, dh)) return;

    const sampler = resolveSampler(src);
    const filterStr = this.filter;
    const useFilter = HONORED && !!filterStr && filterStr !== 'none';
    this.blend({ x: dx, y: dy, w: dw, h: dh }, (u, v) => {
      const [r, g, b, a] = sampler(u, v);
      if (!useFilter || a === 0) return [r, g, b, a];
      const [fr, fg, fb] = applyCssColorFilterToPixel(filterStr, r, g, b);
      return [fr, fg, fb, a];
    });
  }

  // src가 u/v와 무관하게 항상 같은 색을 내는 소스(__testColor 고정 색, 또는 hole이 없는 __solidColor
  // 태그 이미지)면 drawImage는 사실상 그 색으로 dest 사각형을 채우는 fillRect와 같다(#811). 완전
  // 불투명이면 fillOpaqueFast와 같은 행-복제 경로를 쓴다. 완전 투명은 "안 그린다"가 아니다 — blend는
  // 대상 알파가 0인 픽셀의 RGB를 0으로 지우므로 clearTransparentRgb가 그것만 한다. 부분 투명은 느린 경로로.
  private drawConstantColorFast(src: unknown, dx: number, dy: number, dw: number, dh: number): boolean {
    if (this.globalAlpha !== 1 || this.globalCompositeOperation !== 'source-over') return false;
    const testColor = (src as { __testColor?: RGBA }).__testColor;
    let color: RGBA;
    if (testColor) {
      color = testColor;
    } else if (Object.prototype.hasOwnProperty.call(src as object, '__solidColor')) {
      if (forcedBaseHoleUMax !== null) return false; // u에 따라 갈리는 구멍 — 상수 색이 아니다.
      color = (src as { __solidColor: RGBA | null }).__solidColor ?? [0, 0, 0, 0];
    } else {
      return false; // canvas 소스 등 — 다른 빠른 경로나 기존 느린 경로가 처리.
    }
    if (color[3] === 0) return this.clearTransparentRgb(dx, dy, dw, dh);
    if (color[3] !== 255) return false;
    this.fillOpaqueFast(dx, dy, dw, dh, color);
    return true;
  }

  // 완전 투명 소스의 blend 결과 — 대상 알파가 0인 픽셀만 RGB가 0으로 지워지고 나머지는 그대로다.
  private clearTransparentRgb(x: number, y: number, w: number, h: number): boolean {
    const canvasBounds = { x: 0, y: 0, w: this.canvas.width, h: this.canvas.height };
    const r = intersect(this.clipRect, intersect(canvasBounds, { x, y, w, h })!);
    if (!r || r.w <= 0 || r.h <= 0) return true;
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(this.canvas.width, Math.ceil(r.x + r.w));
    const y1 = Math.min(this.canvas.height, Math.ceil(r.y + r.h));
    for (let py = y0; py < y1; py++) {
      for (let i = (py * this.canvas.width + x0) * 4, end = (py * this.canvas.width + x1) * 4; i < end; i += 4) {
        if (this.buf[i + 3] === 0) { this.buf[i] = 0; this.buf[i + 1] = 0; this.buf[i + 2] = 0; }
      }
    }
    return true;
  }

  // HTMLCanvasElement 소스를 스케일 없이(dw/dh === 소스 크기) source-over로 그리는 경우 — u/v
  // 나눗셈·샘플러 클로저·픽셀당 배열 할당 없이 소스 버퍼를 직접 읽어 합성한다(#811). 1:1이므로
  // 정수 좌표면 sx=px-dx·sy=py-dy가 기존 u/v 샘플링(floor(px+0.5-dx))과 같은 픽셀을 가리킨다 — 소수
  // 좌표나 source-over가 아닌 합성은 느린 경로로 넘긴다. 알파 0/255는 blend 공식에서 각각 "변화 없음(대상
  // 알파가 0이면 RGB만 0으로)"·"소스로 덮어쓰기"로 정확히 축약되고, 그 사이는 원래 공식을 그대로 쓴다.
  private drawCanvasCopyFast(src: unknown, dx: number, dy: number, dw: number, dh: number): boolean {
    if (!(src instanceof HTMLCanvasElement) || src.width !== dw || src.height !== dh) return false;
    if (!Number.isInteger(dx) || !Number.isInteger(dy) || this.globalCompositeOperation !== 'source-over') return false;
    const srcCtx = ctxCache.get(src);
    if (!srcCtx) return false;
    const canvasBounds = { x: 0, y: 0, w: this.canvas.width, h: this.canvas.height };
    const r = intersect(this.clipRect, intersect(canvasBounds, { x: dx, y: dy, w: dw, h: dh })!);
    if (!r || r.w <= 0 || r.h <= 0) return true;
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(this.canvas.width, Math.ceil(r.x + r.w));
    const y1 = Math.min(this.canvas.height, Math.ceil(r.y + r.h));
    const ga = this.globalAlpha;
    const sBuf = srcCtx.buf;
    const sW = src.width;
    const dBuf = this.buf;
    const dW = this.canvas.width;
    for (let py = y0; py < y1; py++) {
      const sy = py - dy;
      let si = (sy * sW + (x0 - dx)) * 4;
      let di = (py * dW + x0) * 4;
      for (let px = x0; px < x1; px++, si += 4, di += 4) {
        const sa255 = sBuf[si + 3];
        if (sa255 === 0) {
          if (dBuf[di + 3] === 0) { dBuf[di] = 0; dBuf[di + 1] = 0; dBuf[di + 2] = 0; }
          continue;
        }
        if (sa255 === 255 && ga === 1) {
          dBuf[di] = sBuf[si]; dBuf[di + 1] = sBuf[si + 1]; dBuf[di + 2] = sBuf[si + 2]; dBuf[di + 3] = 255;
          continue;
        }
        const sa = (sa255 / 255) * ga;
        const da = dBuf[di + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA <= 0) { dBuf[di] = 0; dBuf[di + 1] = 0; dBuf[di + 2] = 0; dBuf[di + 3] = 0; continue; }
        dBuf[di] = Math.round((sBuf[si] * sa + dBuf[di] * da * (1 - sa)) / outA);
        dBuf[di + 1] = Math.round((sBuf[si + 1] * sa + dBuf[di + 1] * da * (1 - sa)) / outA);
        dBuf[di + 2] = Math.round((sBuf[si + 2] * sa + dBuf[di + 2] * da * (1 - sa)) / outA);
        dBuf[di + 3] = Math.round(outA * 255);
      }
    }
    return true;
  }

  // 행 단위 typed-array 복사(#811) — 픽셀별 4-way 대입 대신 겹치는 가로 구간을 buf.set(subarray)
  // 한 번으로 옮긴다. getImageData/putImageData는 알파 합성이 없는 순수 메모리 복사라 항상 안전하고,
  // 경계 밖은 기존과 동일하게 건너뛴다(결과 버퍼는 Uint8ClampedArray라 기본값 0 — 이전 픽셀별 continue와
  // 같은 결과).
  getImageData(x: number, y: number, w: number, h: number) {
    const data = new Uint8ClampedArray(w * h * 4);
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const sx0 = Math.max(0, x);
    const sx1 = Math.min(cw, x + w);
    if (sx1 > sx0) {
      const rowLen = (sx1 - sx0) * 4;
      const diBase = (sx0 - x) * 4;
      for (let j = 0; j < h; j++) {
        const sy = y + j;
        if (sy < 0 || sy >= ch) continue;
        const si = (sy * cw + sx0) * 4;
        data.set(this.buf.subarray(si, si + rowLen), j * w * 4 + diBase);
      }
    }
    return { data, width: w, height: h };
  }
  putImageData(imgData: { data: Uint8ClampedArray; width: number; height: number }, x: number, y: number) {
    const { data, width: w, height: h } = imgData;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const dx0 = Math.max(0, x);
    const dx1 = Math.min(cw, x + w);
    if (dx1 > dx0) {
      const rowLen = (dx1 - dx0) * 4;
      const siBase = (dx0 - x) * 4;
      for (let j = 0; j < h; j++) {
        const dy2 = y + j;
        if (dy2 < 0 || dy2 >= ch) continue;
        const di = (dy2 * cw + dx0) * 4;
        this.buf.set(data.subarray(j * w * 4 + siBase, j * w * 4 + siBase + rowLen), di);
      }
    }
  }
  createLinearGradient() { return { addColorStop() {} }; }
  createPattern() { return {}; }
}

function naturalSize(src: unknown): { w: number; h: number } {
  if (src instanceof HTMLCanvasElement) return { w: src.width, h: src.height };
  const img = src as { naturalWidth?: number; naturalHeight?: number };
  return { w: img.naturalWidth || 1, h: img.naturalHeight || 1 };
}

function resolveSampler(src: unknown): (u: number, v: number) => RGBA {
  const testColor = (src as { __testColor?: RGBA }).__testColor;
  if (testColor) return () => testColor;
  if (Object.prototype.hasOwnProperty.call(src as object, '__solidColor')) {
    const solid = (src as { __solidColor: RGBA | null }).__solidColor;
    return (u) => (forcedBaseHoleUMax !== null && u < forcedBaseHoleUMax ? [0, 0, 0, 0] : solid ?? [0, 0, 0, 0]);
  }
  if (src instanceof HTMLCanvasElement) {
    const ctx = ctxCache.get(src);
    if (!ctx) return () => [0, 0, 0, 0];
    return (u, v) => {
      const sx = Math.min(ctx.canvas.width - 1, Math.max(0, Math.floor(u * ctx.canvas.width)));
      const sy = Math.min(ctx.canvas.height - 1, Math.max(0, Math.floor(v * ctx.canvas.height)));
      const i = (sy * ctx.canvas.width + sx) * 4;
      return [ctx.buf[i], ctx.buf[i + 1], ctx.buf[i + 2], ctx.buf[i + 3]];
    };
  }
  throw new Error('resolveSampler: 이 테스트 픽스처가 다루지 않는 drawImage source');
}

// base PNG 로드용 <img> 더블 — loadImage()가 만드는 new Image()를 가로챈다. toPng이 반환한 URL의
// #solid= 태그를 실제 색으로 해석해 drawImage 샘플러(__solidColor)에 노출한다.
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  __solidColor: RGBA | null = null;
  decode() { return Promise.resolve(); }
  set src(v: string) {
    const m = v.match(/#solid=(.+)$/);
    this.__solidColor = m ? (JSON.parse(decodeURIComponent(m[1])) as RGBA) : null;
    queueMicrotask(() => this.onload?.());
  }
}

function stubRect(el: Element, left: number, top: number, width: number, height: number) {
  el.getBoundingClientRect = (() => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} })) as Element['getBoundingClientRect'];
}

/** 캡처 노드 > (backdrop 있으면 그 wrapper) > data-poster-root > <img>. 포스터가 티켓 전체를 덮는다(cover). */
function buildFixture(moodId: string, width: number, height: number): HTMLElement {
  const node = document.createElement('div');
  stubRect(node, 0, 0, width, height);

  let posterParent: HTMLElement = node;
  const backdropColor = MOOD_BACKDROPS[moodId];
  if (backdropColor) {
    const root = document.createElement('div');
    root.style.backgroundColor = backdropColor;
    stubRect(root, 0, 0, width, height);
    node.appendChild(root);
    posterParent = root;
    trackedBackdrop = root;
    trackedBackdropOriginal = parseColor(backdropColor);
  } else {
    trackedBackdrop = null;
    trackedBackdropOriginal = null;
  }

  const posterRoot = document.createElement('div');
  posterRoot.setAttribute('data-poster-root', 'true');
  stubRect(posterRoot, 0, 0, width, height);
  posterParent.appendChild(posterRoot);

  const posterImg = document.createElement('img');
  posterImg.src = 'blob:poster';
  posterImg.dataset.role = 'poster';
  Object.defineProperty(posterImg, 'naturalWidth', { value: width, configurable: true });
  Object.defineProperty(posterImg, 'naturalHeight', { value: height, configurable: true });
  (posterImg as unknown as { decode: () => Promise<void> }).decode = () => Promise.resolve();
  posterImg.style.objectFit = 'cover';
  posterImg.style.filter = POSTER_FILTER;
  (posterImg as unknown as { __testColor: RGBA }).__testColor = [...POSTER_RGB, 255];
  stubRect(posterImg, 0, 0, width, height);
  posterRoot.appendChild(posterImg);

  document.body.appendChild(node);
  return node;
}

let mainCtx: FakeCtx | null = null;
// SUT가 캡처 한 번에 만든 모든 2D 캔버스 — 오프스크린 크기 상한을 관찰하는 지점(#538).
const allocatedCanvases: FakeCtx[] = [];
let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;
let originalToDataURL: typeof HTMLCanvasElement.prototype.toDataURL;
let originalImage: typeof Image;

beforeEach(() => {
  resetCtxFilterProbeForTest(); // 아래 FakeCtx 환경으로 감지를 다시 재게 한다(#611)
  mainCtx = null;
  allocatedCanvases.length = 0;
  THROW_ON_BLEND = false;
  forcedBaseColor = null;
  forcedBaseHoleUMax = null;
  trackedBackdrop = null;
  trackedBackdropOriginal = null;

  originalGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
    if (kind !== '2d') return null;
    let ctx = ctxCache.get(this);
    if (!ctx) {
      ctx = new FakeCtx(this);
      ctxCache.set(this, ctx);
      if (!mainCtx) mainCtx = ctx; // SUT는 메인 캔버스를 가장 먼저 만든다(tmp 캔버스보다 앞).
    }
    return ctx;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;

  originalToDataURL = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = (() => 'data:image/jpeg;base64,OUT') as unknown as typeof HTMLCanvasElement.prototype.toDataURL;

  originalImage = globalThis.Image;
  (globalThis as { Image: unknown }).Image = FakeImage;
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
  (globalThis as { Image: unknown }).Image = originalImage;
});

function closeEnough(actual: number, expected: number, tolerance = 2) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

// 이 파일 전체의 per-test timeout(#660 → #714). **파일 안의 모든 test가 같은 값을 쓴다** — 여기
// 테스트는 무드 캔버스를 통째로 합성하는 같은 부류라, @1x/@2x로 보호를 가르면 부하가 걸린 순간
// 안 가른 쪽만 죽는다. 실제로 그렇게 됐다(#714).
//
// **선례가 된 주석이 두 가지를 거꾸로 적고 있었다. 2026-08-16 bun 1.3.14 실측으로 정정한다.**
//
// ① 우선순위: "bun은 테스트별 명시 timeout이 크든 작든 CLI `--timeout`을 무조건 이긴다"는 **반대**다.
//    `bun test <이 파일> --timeout 100`을 돌리면 명시값이 없는 @1x 6개는 전부 100ms로 죽고, 명시
//    35000을 가진 @2x 6개는 전부 산다. 즉 **테스트별 명시값이 CLI를 이긴다.** 그래서 여기 값을
//    CI의 30000보다 낮게 잡아도 CI 마진이 줄지 않고, 반대로 이 값은 스위트를 어떻게 호출하든
//    (`bun test` 기본 5000 · `bun run test` · CI `--timeout 30000`) 그대로 적용된다. 이게 명시값을
//    파일 전체에 거는 근거다 — 호출 방법에 안 기대는 유일한 방어다.
//
// ② 여유: "@1x는 실측 0.5~0.8초로 여유가 커서 기본값 그대로 둔다"는 **유휴 상태에서만** 맞다.
//    dev 서버 3대 + 헤드리스 Chrome 하네스를 함께 돌린 실부하(load avg ~13)에서 전 스위트 1172개를
//    재면 이 파일이 꼬리를 통째로 차지한다: @2x 4.14~4.98초, @1x 1.01~1.34초. **최댓값 4.976초는
//    bun 기본 5000ms까지 여유가 24ms다.** 부하 배수는 중앙 1.42× · p90 1.88×인데 개별로는 33×까지
//    튀고(같은 실측), @1x가 5.56초로 실제로 문턱을 넘은 관측이 #714다. 유휴 여유는 안전의 근거가
//    못 된다.
//
// 값이 35000인 건 CI 기준선(30000)보다 위라서다. 이 파일이 30초 넘게 걸리면 그건 타임아웃으로
// 덮을 문제가 아니라 성능 회귀다.
const CAPTURE_TIMEOUT_MS = 35000;

describe('#512 — 6무드 × 2 pixelRatio, iOS(ctx.filter 미적용) 환경에서 포스터 픽셀이 프리뷰와 일치', () => {
  for (const layout of LAYOUTS) {
    for (const pixelRatio of [1, 2] as const) {
      test(`${layout.id} @${pixelRatio}x — 합성된 포스터 픽셀 = 색보정 적용된 프리뷰 등가값`, async () => {
        const node = buildFixture(layout.id, layout.width, layout.height);

        await captureNodeToJpeg(node, { filename: 't.jpg', width: layout.width, height: layout.height, pixelRatio });

        expect(mainCtx).not.toBeNull();
        const sx = Math.round((exportMargins(layout.width, layout.height).x + layout.width / 2) * pixelRatio);
        const sy = Math.round((exportMargins(layout.width, layout.height).y + layout.height / 2) * pixelRatio);
        const pixel = mainCtx!.getImageData(sx, sy, 1, 1).data;
        const [r, g, b, a] = [pixel[0], pixel[1], pixel[2], pixel[3]];
        const [er, eg, eb] = applyCssColorFilterToPixel(POSTER_FILTER, ...POSTER_RGB);

        // 회귀 시나리오 두 가지를 이 한 픽셀이 동시에 잡는다: (1) #490 되돌리면 backdrop 원색(예:
        // PAPER 244,237,224)이 나오고, (2) #495 되돌리면(iOS에서 ctx.filter가 먹었다고 착각) 보정 안 된
        // 원색(180,60,40)이 나온다 — 둘 다 기대값(er,eg,eb)과 확실히 어긋난다.
        expect(a).toBeGreaterThan(0);
        closeEnough(r, er);
        closeEnough(g, eg);
        closeEnough(b, eb);

        node.remove();
      }, CAPTURE_TIMEOUT_MS);
    }
  }
});

describe('#512 — safeOverlay 실패 경로: 오버레이가 throw해도 clip이 새지 않는다', () => {
  test('coating 오버레이 fillRect가 clip 이후 throw해도 캡처는 성공하고, 포스터 밖 base 영역도 정상 렌더된다', async () => {
    forcedBaseColor = [50, 90, 160, 255]; // 포스터·backdrop과 확실히 구분되는 base 색.
    forcedBaseHoleUMax = 613 / 1534; // data-poster-root 제외로 생기는 구멍(#439) — posterW/width.

    const width = 1534;
    const height = 960;
    const posterW = 613; // editorial 근사 — 포스터가 캔버스 왼쪽 일부만 차지(#490 회귀 테스트와 동일 근사).
    const node = document.createElement('div');
    stubRect(node, 0, 0, width, height);

    const posterRoot = document.createElement('div');
    posterRoot.setAttribute('data-poster-root', 'true');
    posterRoot.dataset.coating = 'hologram'; // gradient 레시피(soft-light) — save()가 await 없이 동기로 온다.
    posterRoot.dataset.coatingIntensity = '1';
    stubRect(posterRoot, 0, 0, posterW, height);

    const posterImg = document.createElement('img');
    posterImg.src = 'blob:poster';
    posterImg.dataset.role = 'poster';
    Object.defineProperty(posterImg, 'naturalWidth', { value: posterW, configurable: true });
    Object.defineProperty(posterImg, 'naturalHeight', { value: height, configurable: true });
    (posterImg as unknown as { decode: () => Promise<void> }).decode = () => Promise.resolve();
    posterImg.style.objectFit = 'cover';
    posterImg.style.filter = POSTER_FILTER;
    (posterImg as unknown as { __testColor: RGBA }).__testColor = [...POSTER_RGB, 255];
    stubRect(posterImg, 0, 0, posterW, height);
    posterRoot.appendChild(posterImg);
    node.appendChild(posterRoot);
    document.body.appendChild(node);

    THROW_ON_BLEND = true;
    const result = await captureNodeToJpeg(node, { filename: 't.jpg', width, height, pixelRatio: 1 });
    expect(result).toBe('data:image/jpeg;base64,OUT'); // 캡처가 안 죽었다 — 오버레이 실패가 전체를 무너뜨리지 않는다(#490/#495 후속).

    // 포스터 영역(오버레이 clip 박스 안쪽)은 여전히 정상 — 색보정이 살아있다.
    const posterSample = mainCtx!.getImageData(Math.round(exportMargins(width, height).x + posterW / 2), Math.round(exportMargins(width, height).y + height / 2), 1, 1).data;
    const [er, eg, eb] = applyCssColorFilterToPixel(POSTER_FILTER, ...POSTER_RGB);
    closeEnough(posterSample[0], er);
    closeEnough(posterSample[1], eg);
    closeEnough(posterSample[2], eb);

    // 포스터 박스 밖(오버레이 clip 밖, 여전히 티켓 내부) — clip이 안 풀렸다면(claude-review PR #513
    // 이전 상태) base가 여기까지 못 그려져 흰 여백(255,255,255)으로 남는다.
    const outsideX = Math.round(exportMargins(width, height).x + width - 50);
    const outsideSample = mainCtx!.getImageData(outsideX, Math.round(exportMargins(width, height).y + height / 2), 1, 1).data;
    closeEnough(outsideSample[0], 50);
    closeEnough(outsideSample[1], 90);
    closeEnough(outsideSample[2], 160);

    node.remove();
  }, CAPTURE_TIMEOUT_MS);
});

// #847 — safeCompositeStep이 실패를 삼켜서, 샤픈 호출이 빠지거나 깨져도 저장은 성공한다. 픽셀로만 드러난다.
describe('#847 — 저장물 샤픈은 티켓 안쪽에만 들어간다', () => {
  test('밝기가 갈리는 경계는 벌어지고, 티켓 끝과 흰 여백은 그대로다', async () => {
    const width = 200;
    const height = 120;
    forcedBaseColor = [20, 20, 20, 255];
    forcedBaseHoleUMax = 0.5; // 왼쪽 절반은 base가 비어 아래의 흰 바탕이 남는다.
    const node = document.createElement('div');
    stubRect(node, 0, 0, width, height);
    document.body.appendChild(node);

    await captureNodeToJpeg(node, { filename: 't.jpg', width, height, pixelRatio: 1 });

    const margin = exportMargins(width, height);
    const red = (x: number) => mainCtx!.getImageData(margin.x + x, margin.y + height / 2, 1, 1).data[0];
    expect(red(width / 2)).toBeLessThan(20); // 경계의 어두운 쪽
    expect(red(width - 1)).toBe(20); // 여백까지 샤픈하면 흰색과 맞닿아 더 어두워진다.
    expect(red(width)).toBe(255);

    node.remove();
  }, CAPTURE_TIMEOUT_MS);
});

// ─── #538 — iOS 색보정 베이킹 오프스크린이 클립을 넘지 않는다 ────────────────────────────────
// ctx.filter가 안 먹는 환경(이 스위트가 그 환경이다)에서 drawImageColorFiltered는 색보정을 픽셀로
// 구우려고 오프스크린 캔버스를 잡는다. 예전엔 그 크기가 **목적지 사각형 전체**라, fit='cover'로
// 슬롯 밖까지 넘치는 draw에선 어차피 클립에 잘려 버려질 픽셀까지 통째로 잡아 굽고 있었다.
// 여기서 고정하는 건 "오프스크린은 클립 교집합 이하" — 넘치는 몫이 베이킹 시간·피크 메모리다.
describe('#538 — 색보정 베이킹 오프스크린은 클립 교집합을 넘지 않는다', () => {
  test('cover로 목적지가 슬롯 밖까지 넘쳐도 오프스크린은 슬롯 크기에 머문다', async () => {
    const width = 1000;
    const height = 1000;
    const posterW = 400; // 포스터 슬롯 = 클립. 여기가 베이킹 상한이어야 한다.

    const node = document.createElement('div');
    stubRect(node, 0, 0, width, height);
    const posterRoot = document.createElement('div');
    posterRoot.setAttribute('data-poster-root', 'true');
    stubRect(posterRoot, 0, 0, posterW, height);

    const posterImg = document.createElement('img');
    posterImg.src = 'blob:poster';
    posterImg.dataset.role = 'poster';
    // 아주 납작한 원본(1000×400)을 세로 슬롯(400×1000)에 cover → draw 사각형 2500×1000.
    // 클립(400×1000)의 6.25배다. 수정 전 코드는 이 2500×1000을 통째로 오프스크린으로 잡았다.
    Object.defineProperty(posterImg, 'naturalWidth', { value: 1000, configurable: true });
    Object.defineProperty(posterImg, 'naturalHeight', { value: 400, configurable: true });
    (posterImg as unknown as { decode: () => Promise<void> }).decode = () => Promise.resolve();
    posterImg.style.objectFit = 'cover';
    posterImg.style.filter = POSTER_FILTER;
    (posterImg as unknown as { __testColor: RGBA }).__testColor = [...POSTER_RGB, 255];
    stubRect(posterImg, 0, 0, posterW, height);
    posterRoot.appendChild(posterImg);
    node.appendChild(posterRoot);
    document.body.appendChild(node);

    await captureNodeToJpeg(node, { filename: 't.jpg', width, height, pixelRatio: 1 });

    // 메인 캔버스(티켓 전체 + 여백)는 당연히 클립보다 크다 — 상한 대상은 그 외 오프스크린뿐.
    const offscreens = allocatedCanvases.filter((c) => c !== mainCtx && c.canvas.width > 1 && c.canvas.height > 1);
    expect(offscreens.length).toBeGreaterThan(0); // 베이킹 경로를 실제로 탔다는 확인
    const clipArea = posterW * height;
    for (const c of offscreens) {
      // +2px는 소수 좌표를 정수 픽셀로 감싸며 생기는 여유.
      expect(c.canvas.width).toBeLessThanOrEqual(posterW + 2);
      expect(c.canvas.width * c.canvas.height).toBeLessThanOrEqual(clipArea + 2 * (posterW + height));
    }

    // 색보정은 그대로 걸려 있어야 한다 — 오프스크린을 줄인 게 보정을 건너뛴 게 되면 안 된다.
    const sample = mainCtx!.getImageData(exportMargins(width, height).x + Math.round(posterW / 2), exportMargins(width, height).y + Math.round(height / 2), 1, 1).data;
    const [er, eg, eb] = applyCssColorFilterToPixel(POSTER_FILTER, ...POSTER_RGB);
    closeEnough(sample[0], er);
    closeEnough(sample[1], eg);
    closeEnough(sample[2], eb);

    node.remove();
  }, CAPTURE_TIMEOUT_MS);
});
