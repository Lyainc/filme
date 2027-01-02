import { POSTER_EDGE_FEATHER, parseObjectPosition, posterFeatherAxes } from './posterFeather';
import { TEXTURE_RECIPES, gradientBitmapSvg, isNoiseRecipe, noiseTileSvg, type TextureBlend } from './textureRecipes';

export interface CaptureOptions {
  width: number;
  height: number;
  filename: string;
  quality?: number;
  pixelRatio?: number;
}

// #439 실기기 진단 로그 게이트 — ?debug=1일 때만 켠다. DebugConsole(컴포넌트)이 콘솔을 패치해
// 화면에 보여주는 쪽이라면, 이건 애초에 로그를 만들지 말지를 정하는 발신 쪽 게이트다(claude-review
// PR #458 P1 — 이게 없으면 일반 사용자의 모든 캡처마다 내부 파이프라인 정보가 콘솔에 찍힌다).
function isCaptureDebugEnabled(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === '1';
}

// 인쇄 기준은 CGV 포토플레이 프리미엄(항상 풀블리드)이다. 기계가 이미지를 카드보다 조금 크게 앉혀
// 가장자리를 잘라내므로, export 결과물에만 흰 재단 여유를 둔다(#382, #847). 프리뷰는 이 함수를 거치지
// 않는 별도 렌더 경로(TicketRenderer)라 영향 밖이다. 값의 근거: docs/PRINT_CALIBRATION.md의 CGV 프리미엄 절.
const EXPORT_MARGIN_SHORT_PX = 20;
const EXPORT_MARGIN_LONG_PX = 40;

/** 티켓 방향에 맞춘 재단 여유. 긴 변의 양 끝이 더 많이 잘린다. */
export function exportMargins(width: number, height: number): { x: number; y: number } {
  return height >= width
    ? { x: EXPORT_MARGIN_SHORT_PX, y: EXPORT_MARGIN_LONG_PX }
    : { x: EXPORT_MARGIN_LONG_PX, y: EXPORT_MARGIN_SHORT_PX };
}

// 인쇄하면 글자 가장자리가 흐려져 저장물에만 샤픈을 살짝 준다(#847). 저장물 3px이 300dpi 기준 인쇄 점
// 하나쯤이라, 반경이 그보다 작으면 인쇄에서 사라진다. 아래 값은 pixelRatio 2 기준이다.
const SHARPEN_AMOUNT = 0.5;
const SHARPEN_BOX_RADIUS = 3;

/** 밝기에만 언샤프 마스크를 준다(색 번짐 방지). data는 RGBA이고 제자리에서 고친다. */
export function sharpenLuminance(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  amount = SHARPEN_AMOUNT,
  radius = SHARPEN_BOX_RADIUS,
): void {
  const n = w * h;
  const luma = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) luma[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  // 상자 흐림 두 번이면 가우시안에 가깝다. 가장자리는 끝 픽셀을 늘려 쓴다.
  const blurred = Uint8ClampedArray.from(luma);
  const line = new Uint8ClampedArray(Math.max(w, h));
  const size = radius * 2 + 1;
  const boxPass = (start: number, step: number, len: number) => {
    for (let i = 0; i < len; i++) line[i] = blurred[start + i * step];
    let sum = line[0] * radius;
    for (let i = 0; i <= radius; i++) sum += line[Math.min(i, len - 1)];
    for (let i = 0; i < len; i++) {
      blurred[start + i * step] = sum / size;
      sum += line[Math.min(i + radius + 1, len - 1)] - line[Math.max(i - radius, 0)];
    }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) boxPass(y * w, 1, w);
    for (let x = 0; x < w; x++) boxPass(x, w, h);
  }
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const delta = (luma[i] - blurred[i]) * amount;
    data[j] += delta;
    data[j + 1] += delta;
    data[j + 2] += delta;
  }
}

export function buildJpegOptions(
  width: number,
  height: number,
  quality = 0.95,
  pixelRatio = 2
) {
  const margin = exportMargins(width, height);
  const marginedWidth = width + margin.x * 2;
  const marginedHeight = height + margin.y * 2;
  return {
    quality,
    pixelRatio,
    // width/height는 SVG 캔버스(여백 포함) 크기 — html-to-image가 캡처 노드 자체의 CSS
    // width/height에도 강제로 씌우는 값이라, 노드 실크기는 아래 style.width/height로 되돌린다.
    width: marginedWidth,
    height: marginedHeight,
    canvasWidth: marginedWidth * pixelRatio,
    canvasHeight: marginedHeight * pixelRatio,
    // 캔버스 전체 배경(투명 픽셀 채움 + 여백 프레임 색). 캡처 대상 루트 노드는 배경이 없는
    // 투명 wrapper이고 티켓 배경(무드별 색)은 그 자식이 따로 그리므로, 이 흰색은 여백에만
    // 보이고 티켓 배경은 건드리지 않는다.
    backgroundColor: '#FFFFFF',
    cacheBust: false,
    skipFonts: false,
    style: {
      transform: 'none',
      transformOrigin: '0 0',
      // options.width/height(여백 포함)가 먼저 적용된 뒤 style이 나중에 적용되는 순서를 이용해
      // 노드 실크기를 원본으로 되돌리고, margin으로 여백만큼 오프셋을 준다.
      width: `${width}px`,
      height: `${height}px`,
      margin: `${margin.y}px ${margin.x}px`,
    },
    filter: (node: unknown) => {
      if (node instanceof Element && node.hasAttribute('data-hide-on-export')) {
        return false;
      }
      return true;
    },
  };
}

/**
 * 한 이미지가 디코드까지 끝났음을 보장한다. `img.decode()`는 로드+디코드가 모두
 * 끝나야 resolve하고, 실패(로드 에러·디코드 실패) 시 reject한다 — 단순 `complete`
 * 체크나 load 이벤트와 달리 "픽셀을 그릴 준비"까지 기다리므로, blob 포스터가 디코드되기
 * 전에 html-to-image가 캡처해 포스터가 빠지는 콜드 미스를 막는다(#138 항목3).
 *
 * 일시적 디코드 레이스를 흡수하려 1회 재시도하고, 그래도 실패하면 throw해 캡처를
 * 중단한다 — 포스터 없는 티켓을 조용히 내보내는 것보다 명시적 실패가 낫다.
 */
async function decodeImage(img: HTMLImageElement): Promise<void> {
  // 로드가 끝났는데(complete) 픽셀이 0인 이미지는 깨진 것(404·디코드 실패)이라 재시도해도
  // 회복 불가다. 무한·무의미 재시도를 막는 가드 — 이 상태면 즉시 throw해 캡처를 중단한다.
  const isBroken = img.complete && img.naturalWidth === 0;

  // decode() 미지원(구형 브라우저) 폴백 — load/error 이벤트로 settle만 보장.
  if (typeof img.decode !== 'function') {
    // 이미 깨진 채 complete면 조용히 통과하지 말고 throw한다(깨진 이미지 무음 캡처 방지).
    if (isBroken) throw new Error('image failed to load');
    if (img.complete) return;
    await new Promise<void>((resolve, reject) => {
      img.addEventListener('load', () => resolve(), { once: true });
      img.addEventListener('error', () => reject(new Error('image failed to load')), { once: true });
    });
    return;
  }
  // 이미 깨진 게 확정된 이미지는 decode()를 두 번 돌릴 이유가 없다 — 곧장 실패.
  if (isBroken) throw new Error('image failed to load');
  try {
    await img.decode();
  } catch {
    // 디코드 실패가 깨짐으로 확정됐으면 재시도 없이 throw(무한 재시도 방지). 아니면 일시적
    // 레이스로 보고 1회만 재시도하고, 그래도 실패하면 reject가 그대로 throw돼 캡처를 멈춘다.
    if (img.complete && img.naturalWidth === 0) throw new Error('image failed to load');
    await img.decode();
  }
}

/** data URL을 디코드 완료된 <img>로 로드한다(합성 base PNG를 canvas에 그리기 전 단계). */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => img.decode().then(() => resolve(img)).catch(() => resolve(img));
    img.onerror = () => reject(new Error('composite base image failed to load'));
    img.src = src;
  });
}

// CSS filter 문자열의 모든 px 길이를 pixelRatio로 스케일한다. 인라인 style은 자연(CSS) px 기준인데
// 합성 캔버스는 device px(자연×pixelRatio)라, blur(28px)·drop-shadow 오프셋을 같은 배율로 키워야
// 네이티브와 체감이 같다. saturate·contrast·brightness 등 단위 없는 함수는 그대로 통과한다.
function scaleFilterPx(filter: string, pixelRatio: number): string {
  return filter.replace(/([\d.]+)px/g, (_m, n) => `${parseFloat(n) * pixelRatio}px`);
}

// ─── iOS ctx.filter 우회(#490/#495) ───────────────────────────────────────────
// iOS Safari는 canvas `ctx.filter`를 drawImage에 적용하지 않는다 — 실기기 프로브에서 같은 포스터
// 픽셀을 none/brightness(0.5)로 그린 결과가 (205,192,188)로 **동일**하게 나와 확정됐다. 그래서
// 포스터 색보정(saturate/contrast/brightness…)이 프리뷰(CSS filter)엔 걸리고 저장물엔 빠져,
// 저장 포스터가 프리뷰보다 밝게 나온다. #439가 blur를 ctx.filter에서 떼어낸 것과 동형으로,
// 색보정도 확실히 먹는 경로(getImageData 픽셀 연산)로 옮긴다.
//
// 단 UA 스니핑이 아니라 **실제 능력 검사**로 가른다: ctx.filter가 먹는 환경(데스크톱)은 기존
// 경로를 그대로 타 출력이 바뀌지 않고, 안 먹는 환경(iOS)만 픽셀로 굽는다. 판정 불가(캔버스
// 미지원·getImageData 없음)면 기존 경로로 폴백한다.
let ctxFilterHonored: boolean | null = null;
function isCtxFilterHonored(): boolean {
  if (ctxFilterHonored !== null) return ctxFilterHonored;
  ctxFilterHonored = true; // 알 수 없으면 기존(ctx.filter) 경로 유지
  try {
    const src = document.createElement('canvas');
    src.width = 1;
    src.height = 1;
    const sctx = src.getContext('2d');
    const dst = document.createElement('canvas');
    dst.width = 1;
    dst.height = 1;
    const dctx = dst.getContext('2d');
    if (!sctx || !dctx || typeof dctx.getImageData !== 'function') return ctxFilterHonored;
    sctx.fillStyle = 'rgb(200,200,200)';
    sctx.fillRect(0, 0, 1, 1);
    dctx.filter = 'brightness(0.5)';
    dctx.drawImage(src, 0, 0);
    dctx.filter = 'none';
    // 먹으면 200→100, 드롭되면 200 그대로.
    ctxFilterHonored = dctx.getImageData(0, 0, 1, 1).data[0] < 150;
  } catch {
    /* 기본값(true) 유지 — 진단 실패로 저장 경로를 바꾸지 않는다 */
  }
  return ctxFilterHonored;
}

/**
 * 테스트 전용 — 위 감지 메모를 비워 다음 호출이 다시 재도록 한다. 실제 런타임에선 페이지 수명 내내
 * 캔버스 환경이 안 바뀌므로 아무도 부르지 않는다.
 *
 * 필요한 이유(#611): 캡처 테스트들은 한 프로세스 안에서 서로 다른 캔버스 환경을 번갈아 태운다 —
 * 진짜 소프트웨어 2D(getImageData 구현, 감지 결과 false), draw call만 기록하는 가짜 ctx(감지 실패 →
 * true 폴백), 아무것도 없는 happy-dom(getContext('2d')가 null → true 폴백). 파일 경계에서 메모를
 * 안 비우면 먼저 돈 파일의 판정이 뒤 파일로 샌다. 예전엔 테스트가 `delete require.cache[...]`로
 * 모듈 인스턴스를 새로 받아 우회했는데, **다른 파일이 이 모듈을 `mock.module`로 한 번이라도
 * 가로채면 그 우회가 조용히 무력화된다** — 캐시를 지워도 mock 레지스트리가 먼저 잡아 같은
 * 인스턴스(=이미 메모된 값)를 돌려주기 때문이고, 그게 Linux CI에서 #512 픽셀 등가 검사 14개가
 * 깨진 경로였다(macOS는 파일 순서가 달라 우연히 안 걸렸다).
 */
export function resetCtxFilterProbeForTest(): void {
  ctxFilterHonored = null;
}

const defaultLoadHtmlToImage = () => import('html-to-image');
let loadHtmlToImage = defaultLoadHtmlToImage;

/**
 * 테스트 전용 — `html-to-image` 로더를 바꾼다(null이면 원래 로더로 되돌린다).
 *
 * 필요한 이유(#829): 로드 실패(배포 직후 옛 청크 404 등)에서도 미리보기 배경이 복원되는지 잠가야
 * 하는데, bun에선 이미 로드된 모듈의 동적 import를 실패시킬 길이 없다 — `mock.module` 팩토리가
 * 던지면 등록 자체가 던지고, getter로 만든 export는 import 때 한 번만 평가되며 그 오류도 삼킨다.
 */
export function setHtmlToImageLoaderForTest(loader: typeof defaultLoadHtmlToImage | null): void {
  loadHtmlToImage = loader ?? defaultLoadHtmlToImage;
}

// op 종류는 **정수**로 들고 다닌다. 정규식 match가 만드는 문자열은 V8이 인터닝하지 않아서,
// `op.k === 'brightness'`가 포인터 비교가 아니라 문자 단위 비교로 떨어진다 — 픽셀마다 op 개수만큼
// 그 비교를 도니 이 한 줄이 베이킹 시간의 46%였다(#538 실측, CPU 6× 스로틀·1920×2752: 605→326ms).
// 문자열 리터럴 비교로 되돌리지 말 것.
const OP_SATURATE = 0;
const OP_CONTRAST = 1;
const OP_BRIGHTNESS = 2;
const OP_GRAYSCALE = 3;
const OP_SEPIA = 4;
const OP_KIND: Record<string, number> = {
  saturate: OP_SATURATE,
  contrast: OP_CONTRAST,
  brightness: OP_BRIGHTNESS,
  grayscale: OP_GRAYSCALE,
  sepia: OP_SEPIA,
};
interface ColorOp { k: number; v: number }

// 포스터가 실제로 쓰는 색보정 함수만 다룬다(_shared.tsx: PRINT_SIM·TEXTURE_FILTERS·brightness
// 슬라이더 → saturate·contrast·brightness·sepia·grayscale, 좌→우 순서·중복 허용). blur는 호출
// 전에 이미 분리돼 여기 오지 않는다. 목록에 없는 함수는 건너뛴다 — 전부 무시되던 기존 iOS
// 동작보다는 항상 낫다.
function parseColorOps(filter: string): ColorOp[] {
  const ops: ColorOp[] = [];
  const re = /(saturate|contrast|brightness|sepia|grayscale)\(\s*([\d.]+)(%?)\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(filter)) !== null) {
    const raw = parseFloat(m[2]);
    if (!Number.isFinite(raw)) continue;
    ops.push({ k: OP_KIND[m[1]], v: m[3] === '%' ? raw / 100 : raw });
  }
  return ops;
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/**
 * CSS filter 색보정 체인을 픽셀 하나에 적용한다(0..255 in/out). CSS/SVG Filter Effects 스펙의
 * 행렬을 그대로 쓴다 — 프리뷰의 네이티브 CSS filter와 결과가 같아야 저장물이 프리뷰와 일치한다.
 * 각 함수는 하나의 filter primitive라 매 단계 [0,1]로 클램프한다(스펙 동작).
 * export는 순수 함수라 유닛 테스트가 이 수식을 직접 검증하기 위함.
 */
export function applyCssColorFilterToPixel(
  filter: string,
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const px = new Uint8ClampedArray([r, g, b, 255]);
  applyColorOpsToBuffer(parseColorOps(filter), px);
  return [px[0], px[1], px[2]];
}

/**
 * RGBA 버퍼 전체를 제자리에서 보정한다(알파는 안 건드린다). 수백만 픽셀을 도는 핫 루프라 픽셀당
 * 할당도, 픽셀당 함수 호출도 만들지 않는다 — 예전엔 픽셀 하나짜리 헬퍼를 5.28M번 부르고 그 안에서
 * op를 `for...of`로 돌았다(#538 실측 기여분 658→605ms, 위 정수화가 거기서 326ms까지). 픽셀 루프와
 * op 루프를 한 함수 안에 두는 게 그 몫이니, 픽셀 단위 헬퍼로 다시 쪼개지 말 것.
 *
 * 수식은 쪼개기 전과 한 글자도 다르지 않아 출력은 비트 단위로 같다.
 */
function applyColorOpsToBuffer(ops: ColorOp[], d: Uint8ClampedArray): void {
  if (!ops.length) return;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue; // 완전 투명은 계산 생략
    let r = d[i] / 255;
    let g = d[i + 1] / 255;
    let b = d[i + 2] / 255;
    for (let j = 0; j < ops.length; j++) {
      const op = ops[j];
      const v = op.v;
      if (op.k === OP_BRIGHTNESS) {
        r *= v; g *= v; b *= v;
      } else if (op.k === OP_CONTRAST) {
        const off = 0.5 - 0.5 * v;
        r = r * v + off; g = g * v + off; b = b * v + off;
      } else if (op.k === OP_SATURATE) {
        const nr = (0.213 + 0.787 * v) * r + (0.715 - 0.715 * v) * g + (0.072 - 0.072 * v) * b;
        const ng = (0.213 - 0.213 * v) * r + (0.715 + 0.285 * v) * g + (0.072 - 0.072 * v) * b;
        const nb = (0.213 - 0.213 * v) * r + (0.715 - 0.715 * v) * g + (0.072 + 0.928 * v) * b;
        r = nr; g = ng; b = nb;
      } else if (op.k === OP_GRAYSCALE) {
        const k = 1 - v; // v=1이면 완전 휘도
        const nr = (0.2126 + 0.7874 * k) * r + (0.7152 - 0.7152 * k) * g + (0.0722 - 0.0722 * k) * b;
        const ng = (0.2126 - 0.2126 * k) * r + (0.7152 + 0.2848 * k) * g + (0.0722 - 0.0722 * k) * b;
        const nb = (0.2126 - 0.2126 * k) * r + (0.7152 - 0.7152 * k) * g + (0.0722 + 0.9278 * k) * b;
        r = nr; g = ng; b = nb;
      } else {
        const k = 1 - v; // sepia
        const nr = (0.393 + 0.607 * k) * r + (0.769 - 0.769 * k) * g + (0.189 - 0.189 * k) * b;
        const ng = (0.349 - 0.349 * k) * r + (0.686 + 0.314 * k) * g + (0.168 - 0.168 * k) * b;
        const nb = (0.272 - 0.272 * k) * r + (0.534 - 0.534 * k) * g + (0.131 + 0.869 * k) * b;
        r = nr; g = ng; b = nb;
      }
      r = clamp01(r); g = clamp01(g); b = clamp01(b);
    }
    d[i] = Math.round(r * 255);
    d[i + 1] = Math.round(g * 255);
    d[i + 2] = Math.round(b * 255);
  }
}

// 한 번에 굽는 행 수. 목적은 시간이 아니라 **피크 메모리 상한** — 통째로 getImageData하면 포스터
// 크기 사본이 통으로 뜨는데(minimal·pixelRatio 2: 1920×2752×4 ≈ 21MB, 오프스크린 캔버스와 합쳐 42MB),
// 스트립이면 1920×1024×4 ≈ 8MB로 고정된다. 픽셀 연산은 픽셀끼리 독립이라 결과는 비트 단위로 같다.
//
// 값은 시간↔메모리 다이얼이고 1024는 실측으로 고른 무릎이다(#538, CPU 6× 스로틀·1920×2752):
// 256행 380ms(2MB) · 1024행 328.5ms(8MB) · 스트립 없음 326.4ms(21MB). 더 잘게 썰면 getImageData/
// putImageData 왕복 횟수가 늘어 시간이 다시 붙는다.
const BAKE_STRIP_ROWS = 1024;

/**
 * 캔버스 전체 픽셀에 색보정을 구워 넣는다(알파는 건드리지 않는다 — 페더 알파는 이후 단계가 칠한다).
 * 가로 전체 × BAKE_STRIP_ROWS 행씩 끊어 getImageData → 루프 → putImageData를 반복한다.
 *
 * ponytail: op 체인을 픽셀마다 도는 단순 루프 그대로다. #538에서 체인을 단일 3×3 행렬로 접는 안을
 * 실측했는데 인덱스 루프 대비 이득이 0이었고(363ms vs 353ms), 중간 clamp를 없앤 진짜 단일 행렬은
 * 빨랐지만(219ms) contrast(>1) 뒤 흰색 끝에서 채널이 4레벨 어긋나 CSS 스펙과 갈렸다. 접기는 근거로
 * 기각된 안이니 다시 꺼내려면 새 실측부터.
 */
function bakeColorFilter(ctx: CanvasRenderingContext2D, w: number, h: number, filter: string): void {
  const ops = parseColorOps(filter);
  if (!ops.length || w <= 0 || h <= 0) return;
  for (let y = 0; y < h; y += BAKE_STRIP_ROWS) {
    const sh = Math.min(BAKE_STRIP_ROWS, h - y);
    const image = ctx.getImageData(0, y, w, sh);
    applyColorOpsToBuffer(ops, image.data);
    ctx.putImageData(image, 0, y);
  }
}

/**
 * 색보정을 걸어 raster를 그린다. ctx.filter가 먹는 환경(데스크톱)은 기존 경로 그대로 — 출력이
 * 바뀌지 않는다. 안 먹는 환경(iOS)만 오프스크린에 그려 픽셀로 구운 뒤 얹는다. 메인 캔버스에 직접
 * 굽지 않는 이유 — 그 아래 이미 그려진 픽셀(먼저 합성된 블러 배경 등)까지 같이 보정돼버린다.
 */
function drawImageColorFiltered(
  dctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  filter: string,
  clip?: DeviceRect,
): void {
  if (filter === 'none' || isCtxFilterHonored()) {
    dctx.filter = filter;
    dctx.drawImage(src, dx, dy, dw, dh);
    return;
  }
  // 오프스크린은 목적지 전체가 아니라 클립과의 교집합만 잡는다(#538). 클립 밖 픽셀은 어차피 버려지는데
  // fit='cover'는 목적지가 슬롯 밖으로 넘쳐서 그 몫이 그대로 베이킹 시간·피크 메모리였다.
  const dest: DeviceRect = { x: dx, y: dy, w: dw, h: dh };
  const area = clip ? intersectRect(dest, clip) : dest;
  if (!area) return; // 클립과 안 겹침 — 그려도 한 픽셀도 안 남는다
  const x0 = Math.floor(area.x);
  const y0 = Math.floor(area.y);
  const w = Math.max(1, Math.ceil(area.x + area.w) - x0);
  const h = Math.max(1, Math.ceil(area.y + area.h) - y0);
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const octx = off.getContext('2d');
  if (!octx) {
    dctx.filter = filter; // 오프스크린 실패 — 기존 경로로라도 그린다
    dctx.drawImage(src, dx, dy, dw, dh);
    return;
  }
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  // 이미지는 오프스크린 원점 기준으로 통째로 그리고 캔버스 밖은 래스터라이저가 버린다(밴드 클로저와
  // 같은 패턴). 소수 좌표가 오프스크린 렌더에 그대로 실려, 정수 1:1 blit이 위치를 안 흔든다.
  octx.drawImage(src, dx - x0, dy - y0, dw, dh);
  bakeColorFilter(octx, w, h, filter);
  dctx.filter = 'none';
  dctx.drawImage(off, x0, y0);
}

/** 두 device px 사각형의 교집합. 안 겹치면 null. */
function intersectRect(a: DeviceRect, b: DeviceRect): DeviceRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/**
 * 전경 포스터 가장자리 페더(#459)를 합성한다. 알파 램프가 필요한 건 레터박스 축 양끝 feather px
 * 두 밴드뿐인데 예전엔 그 램프 하나 때문에 **포스터 전체** 오프스크린을 잡았다(minimal·pixelRatio 2:
 * 1920×2752 ≈ 21MB, #526 ②). 이제 알파 1인 중앙은 메인 캔버스에 바로 그리고 밴드 둘(각 1922×48)만
 * 밴드 크기 오프스크린으로 얹는다 — 램프 모양·세기·씸 위치는 그대로다.
 *
 * 이득은 ctx.filter가 먹는 경로(데스크톱) 것이다. iOS는 색보정을 픽셀로 구워야 해서(#490/#495)
 * 중앙 draw가 drawImageColorFiltered 안에서 여전히 포스터 크기 오프스크린을 잡는데, 그건 페더가
 * 아니라 색보정에 딸린 비용이라 cover 경로도 똑같이 치른다 — 여기서 줄일 수 있는 몫이 아니다.
 *
 * 밴드↔중앙 경계는 device px 정수로 자른다. 소수 좌표로 clip하면 그 한 줄이 양쪽에서 부분 커버리지로
 * 두 번 합성돼(0.75·fg + 0.25·bg) 없던 씸선이 생긴다.
 */
function drawPosterFeathered(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  filter: string,
  vertical: boolean,
  feather: number,
  clip?: DeviceRect,
): void {
  const span = vertical ? dh : dw;
  const f = Math.min(feather, span / 2);
  const start = vertical ? dy : dx;
  const near = Math.round(start + f); // 앞 밴드 끝 = 중앙 시작
  const far = Math.round(start + span - f); // 중앙 끝 = 뒤 밴드 시작
  // 페더 축이 아닌 쪽은 원래 가장자리 AA를 그대로 두려고 1px 바깥까지 clip을 넓힌다.
  const crossFrom = Math.floor(vertical ? dx : dy) - 1;
  const crossTo = Math.ceil(vertical ? dx + dw : dy + dh) + 1;

  if (far > near) {
    const center: DeviceRect = vertical
      ? { x: crossFrom, y: near, w: crossTo - crossFrom, h: far - near }
      : { x: near, y: crossFrom, w: far - near, h: crossTo - crossFrom };
    ctx.save();
    ctx.beginPath();
    ctx.rect(center.x, center.y, center.w, center.h);
    ctx.clip();
    // 중앙 draw의 유효 클립 = 밴드 사이 구간 ∩ 호출부 클립. 베이킹 오프스크린이 이 밖으로 안 나간다.
    drawImageColorFiltered(ctx, img, dx, dy, dw, dh, filter, clip ? intersectRect(center, clip) ?? center : center);
    ctx.restore();
  }

  /**
   * 밴드 한 줄 — `[bandLo, bandHi)`(정수 device px) 구간을 밴드 크기 오프스크린에 그려 메인에
   * 1:1로 얹는다. 알파 램프는 `rampFrom`(투명, 포스터 바깥 가장자리)에서 `rampTo`(불투명)로 흐르고
   * 이 둘은 소수 좌표 그대로라, 예전 전체 오프스크린 경로와 램프 위치·기울기가 같다. 이미지는 밴드
   * 원점 기준으로 통째로 그리고 캔버스 밖은 래스터라이저가 버린다.
   */
  const band = (bandLo: number, bandHi: number, rampFrom: number, rampTo: number): void => {
    const thickness = bandHi - bandLo;
    if (thickness < 1) return;
    const bx = vertical ? crossFrom : bandLo;
    const by = vertical ? bandLo : crossFrom;
    const bw = vertical ? crossTo - crossFrom : thickness;
    const bh = vertical ? thickness : crossTo - crossFrom;

    const tmp = document.createElement('canvas');
    tmp.width = bw;
    tmp.height = bh;
    const tctx = tmp.getContext('2d');
    if (!tctx) {
      // 오프스크린 실패 — 페더 없이 통째로 다시 그린다(하드 경계, 빈 구멍보다 낫다). 중앙은 같은
      // 픽셀로 덮여 결과가 안 바뀐다.
      drawImageColorFiltered(ctx, img, dx, dy, dw, dh, filter, clip);
      return;
    }
    // 색보정은 밴드에 그릴 때 적용(전경 포스터 filter엔 blur 없음). iOS는 ctx.filter를 무시하므로
    // (#490/#495) 그린 뒤 픽셀로 굽는다 — 밴드 크기라 포스터 전체를 굽는 것의 1/30 수준이다.
    if (filter !== 'none' && !isCtxFilterHonored()) {
      tctx.drawImage(img, dx - bx, dy - by, dw, dh);
      bakeColorFilter(tctx, bw, bh, filter);
    } else {
      tctx.filter = filter;
      tctx.drawImage(img, dx - bx, dy - by, dw, dh);
      tctx.filter = 'none';
    }
    tctx.globalCompositeOperation = 'destination-in';
    const o = rampFrom - (vertical ? by : bx); // 밴드 로컬 좌표
    const i = rampTo - (vertical ? by : bx);
    const grad = vertical ? tctx.createLinearGradient(0, o, 0, i) : tctx.createLinearGradient(o, 0, i, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, '#000');
    tctx.fillStyle = grad;
    tctx.fillRect(0, 0, bw, bh);
    ctx.filter = 'none';
    ctx.drawImage(tmp, bx, by);
  };

  band(Math.floor(start), near, start, start + f);
  band(far, Math.ceil(start + span), start + span, start + span - f);
}

// raster <img> 하나를, 브라우저가 자기 박스 안에 그리는 그대로(object-fit·object-position·
// transform:scale·filter 반영) 합성 캔버스에 직접 그린다. 이게 이번 수정의 핵심 — html-to-image의
// foreignObject→SVG→drawImage 경로는 iOS Safari에서 큰 raster를 조용히 떨어뜨리는데(#439, blob/
// data/canvas 세 방식 모두 clone-node.ts가 결국 data:URL <img>로 되돌려 같은 함정으로 수렴),
// 순수 Canvas 2D drawImage는 그 경로를 안 타 iOS에서도 확실히 그려진다.
interface DeviceRect { x: number; y: number; w: number; h: number }

function compositeRaster(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  nodeRect: DOMRect,
  width: number,
  height: number,
  pixelRatio: number,
  ticketRect: DeviceRect,
  debug: boolean,
): void {
  const sw = img.naturalWidth;
  const sh = img.naturalHeight;
  if (!sw || !sh) return;

  // 캡처 노드는 프리뷰 배율(TicketRenderer의 transform: scale)이 걸려 있어 getBoundingClientRect가
  // 축소된 좌표를 준다. 노드 대비 '분율'로 환산하면 배율이 상쇄돼 자연(layout width/height) 좌표로
  // 되돌아온다. 거기에 export 여백을 더하고 pixelRatio를 곱해 캔버스 device px 박스를 얻는다.
  const margin = exportMargins(width, height);
  const r = img.getBoundingClientRect();
  const fx = (r.left - nodeRect.left) / nodeRect.width;
  const fy = (r.top - nodeRect.top) / nodeRect.height;
  const bx = (margin.x + fx * width) * pixelRatio;
  const by = (margin.y + fy * height) * pixelRatio;
  const bw = (r.width / nodeRect.width) * width * pixelRatio;
  const bh = (r.height / nodeRect.height) * height * pixelRatio;

  const fit = img.style.objectFit || 'fill';
  let dw: number;
  let dh: number;
  if (fit === 'contain' || fit === 'cover') {
    // getBoundingClientRect은 CSS transform(예: 블러 배경의 scale(1.2))이 이미 반영된 최종 렌더
    // 박스(bw/bh)를 준다 — 그 박스에 object-fit 배율을 맞추면 transform 확대가 자동으로 흡수되므로,
    // scale을 따로 파싱해 또 곱하면 이중 적용이 된다(claude-review PR #458 P1). 그래서 곱하지 않는다.
    const s = fit === 'contain' ? Math.min(bw / sw, bh / sh) : Math.max(bw / sw, bh / sh);
    dw = sw * s;
    dh = sh * s;
  } else {
    dw = bw;
    dh = bh;
  }
  const [px, py] = parseObjectPosition(img.style.objectPosition || '');
  const dx = bx + (bw - dw) * px;
  const dy = by + (bh - dh) * py;

  // 클립은 raster 박스 ∩ 티켓 내용 영역. blur 배경(transform: scale(1.2))의 렌더 박스가 티켓을
  // 넘어 흰 여백으로 새지 않게 티켓 영역으로 잘라낸다(원본은 poster-root의 overflow:hidden이 담당).
  const cx = Math.max(bx, ticketRect.x);
  const cy = Math.max(by, ticketRect.y);
  const cw = Math.min(bx + bw, ticketRect.x + ticketRect.w) - cx;
  const ch = Math.min(by + bh, ticketRect.y + ticketRect.h) - cy;

  if (debug) {
    console.log(`[capture:composite] role=${img.dataset.role ?? '(none)'} fit=${fit} pos=${img.style.objectPosition || '(none)'} nat=${sw}x${sh} box=${Math.round(bx)},${Math.round(by)},${Math.round(bw)}x${Math.round(bh)} draw=${Math.round(dx)},${Math.round(dy)},${Math.round(dw)}x${Math.round(dh)} filter=${img.style.filter || 'none'}`);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(cx, cy, cw, ch);
  ctx.clip();

  const filterStr = img.style.filter || '';
  const blurMatch = filterStr.match(/blur\(([\d.]+)px\)/);
  if (blurMatch) {
    // iOS Safari의 canvas `ctx.filter` blur은 큰 반경·큰 캔버스에서 신뢰할 수 없다 — 프리뷰(네이티브
    // CSS blur)엔 나오는 레터박스 블러 배경이 실기기 export 결과물에만 통째로 빠지는 증상으로 확인됐다
    // (#439, ?debug=1 실기기 로그). blur만 `ctx.filter`에서 떼서 다운스케일→업스케일 보간으로 만든다
    // (모든 브라우저에서 확실히 렌더). 색보정(saturate/contrast/brightness)은 blur를 뺀 필터로 그대로
    // ctx.filter에 걸어 유지한다 — 이쪽은 fg 포스터에서 이미 정상 렌더돼 iOS에서도 안전이 확인됐다.
    const blurPx = parseFloat(blurMatch[1]) * pixelRatio;
    const nonBlur = scaleFilterPx(filterStr.replace(/\s*blur\([^)]*\)/, '').trim(), pixelRatio) || 'none';
    // 다운스케일 배율 — 작을수록 더 흐리다. blur 반경에 비례시키되(f≈blurPx/3) 최소 2배는 보장.
    // ponytail: 실기기 육안 기준 배율. 블러 세기가 프리뷰와 어긋나면 이 나눗셈 상수만 조정.
    const f = Math.max(2, Math.round(blurPx / 3));
    const tmp = document.createElement('canvas');
    tmp.width = Math.max(1, Math.round(dw / f));
    tmp.height = Math.max(1, Math.round(dh / f));
    const tctx = tmp.getContext('2d');
    if (tctx) {
      tctx.imageSmoothingEnabled = true;
      tctx.imageSmoothingQuality = 'high';
      tctx.drawImage(img, 0, 0, tmp.width, tmp.height);
      // iOS는 ctx.filter를 무시하므로(#490/#495) 색보정을 축소 tmp에 직접 굽는다. 업스케일 후가
      // 아니라 축소본에 적용하는 건 픽셀 수가 f² 배 적어 훨씬 싸고, 어차피 크게 흐려질 배경이라
      // 육안 차이가 없기 때문. ctx.filter가 먹는 데스크톱은 아래 기존 경로 그대로.
      const bakeBgColor = nonBlur !== 'none' && !isCtxFilterHonored();
      if (bakeBgColor) bakeColorFilter(tctx, tmp.width, tmp.height, nonBlur);
      ctx.filter = bakeBgColor ? 'none' : nonBlur;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tmp, dx, dy, dw, dh); // 작은 캔버스를 크게 업스케일 → 보간이 블러가 된다
    } else {
      ctx.filter = 'none';
      ctx.drawImage(img, dx, dy, dw, dh);
    }
  } else {
    const scaled = filterStr ? scaleFilterPx(filterStr, pixelRatio) : 'none';
    // 전경 포스터 가장자리 페더(#459) — contain 레터박스 축의 outer feather px를 알파로 흘려
    // 뒤의 블러 배경(먼저 그려진 data-poster-bg)과 잇는다. 프리뷰의 CSS mask-image와 동일 씸
    // (posterFeatherAxes 공유)·동일 세기. canvas destination-in 알파라 iOS의 ctx.filter blur
    // 함정(#439)과 무관하다. 좌우 꽉 차는 축(insetX=0)은 페더 안 걸어 무손실 유지(#439).
    // py(object-position y)를 넘겨 align='top'의 비대칭 레터박스에선 세로 페더를 스킵한다(PR #460 P1).
    const axes = img.dataset.role === 'poster' && fit === 'contain'
      ? posterFeatherAxes(bw, bh, sw / sh, py)
      : { x: false, y: false };
    const clip: DeviceRect = { x: cx, y: cy, w: cw, h: ch };
    if (axes.x || axes.y) {
      drawPosterFeathered(ctx, img, dx, dy, dw, dh, scaled, axes.y, POSTER_EDGE_FEATHER * pixelRatio, clip);
    } else {
      drawImageColorFiltered(ctx, img, dx, dy, dw, dh, scaled, clip);
    }
  }
  ctx.restore();
}

// 후가공 sheen 오버레이를 포스터 위에 canvas blend로 합성한다(#434 c1). 미리보기 TextureOverlay와
// 같은 레시피(textureRecipes)를 쓰되, CSS mix-blend-mode 대신 canvas globalCompositeOperation으로
// (값 이름 동일) 이미 그려진 포스터 픽셀과 블렌드한다. 영역은 poster-root 박스 — 원래 CSS 오버레이가
// inset:0으로 깔리던 그 영역이다. intensity는 stop alpha에 곱해 0이면 아무것도 안 그린다. z-order상
// 포스터(compositeRaster) 다음·base 텍스트 PNG 이전에 호출돼 "포스터 위·텍스트 아래"에 얹힌다.
async function compositeOverlay(
  ctx: CanvasRenderingContext2D,
  root: HTMLElement,
  texture: string,
  intensity: number,
  nodeRect: DOMRect,
  width: number,
  height: number,
  pixelRatio: number,
  debug: boolean,
): Promise<void> {
  const recipe = TEXTURE_RECIPES[texture];
  if (!recipe || intensity <= 0) return;

  // compositeRaster와 동일한 분율 환산 — 프리뷰 scale이 걸린 getBoundingClientRect을 노드 대비
  // 분율로 되돌려 자연 좌표 + export 여백 + device px 박스를 얻는다.
  const margin = exportMargins(width, height);
  const r = root.getBoundingClientRect();
  const bx = (margin.x + ((r.left - nodeRect.left) / nodeRect.width) * width) * pixelRatio;
  const by = (margin.y + ((r.top - nodeRect.top) / nodeRect.height) * height) * pixelRatio;
  const bw = (r.width / nodeRect.width) * width * pixelRatio;
  const bh = (r.height / nodeRect.height) * height * pixelRatio;

  if (isNoiseRecipe(recipe)) {
    // 물리재질 종이결(#471) — feTurbulence 타일 SVG를 raster화해 poster 박스에 pattern으로 반복한다.
    // 미리보기 CSS background-repeat와 같은 SVG·같은 blend·같은 유효 opacity(alpha×intensity)로
    // 재현한다. 작은 타일(iOS raster 안전, #439)이라 큰 raster drawImage 함정을 안 탄다. 타일을
    // device px(tile×pixelRatio)로 스케일해 프리뷰(CSS px)와 결 크기를 맞춘다. 노이즈는 랜덤이라
    // pattern phase(캔버스 원점 기준)가 프리뷰(박스 기준)와 달라도 육안 무차이 → 위상은 안 맞춘다.
    const tileImg = await loadImage(noiseTileSvg(recipe));
    const dev = Math.max(1, Math.round(recipe.tile * pixelRatio));
    const tile = document.createElement('canvas');
    tile.width = dev;
    tile.height = dev;
    const tctx = tile.getContext('2d');
    if (!tctx) return;
    tctx.drawImage(tileImg, 0, 0, dev, dev);
    const pattern = ctx.createPattern(tile, 'repeat');
    if (!pattern) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, bw, bh);
    ctx.clip();
    ctx.globalCompositeOperation = recipe.blend;
    ctx.globalAlpha = recipe.alpha * intensity; // restore()가 원복
    ctx.fillStyle = pattern;
    ctx.fillRect(bx, by, bw, bh);
    ctx.restore();
    if (debug) {
      console.log(`[capture:overlay] texture=${texture} noise intensity=${intensity} blend=${recipe.blend} tile=${recipe.tile} box=${Math.round(bx)},${Math.round(by)},${Math.round(bw)}x${Math.round(bh)}`);
    }
    return;
  }

  // 코팅 광택(#434) — 프리뷰 GradientOverlay와 **같은 비트맵 한 장**을 그린다(#506 c1). 예전엔
  // 여기서 CSS 각도를 canvas 끝점으로 손수 투영했고(sin/cos + 라인 길이) 프리뷰는 CSS 문자열로
  // 같은 기하를 각자 유도했다 — 그 이중화가 divergence의 출처였다. 지금 기하는 SVG를 굽는
  // gradientLineEndpoints 한 곳에만 살고, 양쪽은 그 결과를 박스에 늘려 그리기만 한다.
  // intensity는 globalAlpha로 곱한다(#506 c2, 굽기는 intensity=1 고정) — 옛 stop alpha 곱과
  // 최종 source alpha가 같다.
  const gradImg = await loadImage(gradientBitmapSvg(recipe, bh / bw));
  ctx.save();
  ctx.beginPath();
  ctx.rect(bx, by, bw, bh);
  ctx.clip();
  ctx.globalCompositeOperation = recipe.blend;
  ctx.globalAlpha = intensity; // restore()가 원복
  ctx.drawImage(gradImg, bx, by, bw, bh);
  ctx.restore();

  if (debug) {
    console.log(`[capture:overlay] texture=${texture} intensity=${intensity} blend=${recipe.blend} box=${Math.round(bx)},${Math.round(by)},${Math.round(bw)}x${Math.round(bh)}`);
  }
}

/** 스탬프 레이어 안쪽 `[data-bg-pattern-image]`의 이미지 URL. 없으면 null. */
function bgPatternSrc(layer: HTMLElement): string | null {
  const inner = layer.querySelector('[data-bg-pattern-image]') as HTMLElement | null;
  return inner?.style.backgroundImage.match(/^url\(["']?(.+?)["']?\)$/)?.[1] ?? null;
}

/**
 * 이 엔진이 foreignObject SVG 안의 CSS 배경 raster를 실제로 그리는지 **그 스탬프 이미지로** 재본다(#768).
 * html-to-image가 하는 것과 같은 형태(data: URL을 인라인한 배경 → SVG 이미지 → canvas)로 작은 박스를
 * 한 번 그려 가운데 픽셀 알파를 본다. Chrome은 그려서 기존 경로(스탬프를 base에 포함)를 그대로 타
 * 저장물이 비트 단위로 안 바뀌고, iOS Safari는 떨어뜨려서 캔버스 직접 합성으로 내려간다. UA 스니핑이
 * 아니라 능력 검사인 건 isCtxFilterHonored와 같은 자세다. 판정 불가(로드 실패·getImageData 없음)면
 * false — 직접 합성은 어느 엔진에서도 스탬프를 그리므로 그쪽이 안전한 폴백이다.
 */
async function foreignObjectDrawsBackground(src: string): Promise<boolean> {
  try {
    let dataUrl = src;
    if (!src.startsWith('data:')) {
      // html-to-image도 blob:을 data:로 바꿔 넣는다 — SVG 이미지 안에선 외부(blob:) 참조가 안 풀린다.
      const img = await loadImage(src);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const cctx = c.getContext('2d');
      if (!cctx) return false;
      cctx.drawImage(img, 0, 0);
      dataUrl = c.toDataURL('image/png');
    }
    const size = 32;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><foreignObject width="100%" height="100%">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${size}px;height:${size}px;background-image:url(&quot;${dataUrl}&quot;);background-size:cover;background-position:center"></div>` +
      '</foreignObject></svg>';
    const probe = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.getImageData !== 'function') return false;
    ctx.drawImage(probe, 0, 0, size, size);
    return ctx.getImageData(size / 2, size / 2, 1, 1).data[3] > 0;
  } catch {
    return false;
  }
}

// 티켓 스탬프(BackgroundPatternLayer, `[data-bg-pattern]`)를 캔버스에 직접 합성한다(#768). 이 레이어는
// CSS background-image라 html-to-image가 이미지를 data: URL로 인라인해 foreignObject에 넣는데, iOS
// Safari는 그 raster를 조용히 떨어뜨린다 — 포스터·로고가 #439에서 겪은 것과 같은 함정이다(2026-10-21
// iOS Simulator 실측: base PNG에 스탬프 자리가 종이색으로 비고, 같은 트리를 Chrome은 그린다).
// 그런 엔진(foreignObjectDrawsBackground가 false)에서만 toPng에서 빼고 여기서 그린다. 바깥 박스가 overflow:hidden 클립, 안쪽(data-bg-pattern-image)이
// cover/center 이미지이고 transform:scale은 getBoundingClientRect에 이미 반영돼 있어 따로 파싱하지 않는다.
async function compositeBgPattern(
  ctx: CanvasRenderingContext2D,
  layer: HTMLElement,
  nodeRect: DOMRect,
  width: number,
  height: number,
  pixelRatio: number,
  ticketRect: DeviceRect,
  debug: boolean,
): Promise<void> {
  const inner = layer.querySelector('[data-bg-pattern-image]') as HTMLElement | null;
  const src = bgPatternSrc(layer);
  if (!inner || !src) return;
  const img = await loadImage(src);
  const sw = img.naturalWidth;
  const sh = img.naturalHeight;
  if (!sw || !sh) return;

  const margin = exportMargins(width, height);
  const toDevice = (r: DOMRect): DeviceRect => ({
    x: (margin.x + ((r.left - nodeRect.left) / nodeRect.width) * width) * pixelRatio,
    y: (margin.y + ((r.top - nodeRect.top) / nodeRect.height) * height) * pixelRatio,
    w: (r.width / nodeRect.width) * width * pixelRatio,
    h: (r.height / nodeRect.height) * height * pixelRatio,
  });
  const clip = intersectRect(toDevice(layer.getBoundingClientRect()), ticketRect);
  if (!clip) return;
  const box = toDevice(inner.getBoundingClientRect());
  const s = Math.max(box.w / sw, box.h / sh);
  const dw = sw * s;
  const dh = sh * s;
  const dx = box.x + (box.w - dw) / 2;
  const dy = box.y + (box.h - dh) / 2;
  const opacity = layer.style.opacity ? parseFloat(layer.style.opacity) : 1;

  if (debug) {
    console.log(`[capture:stamp] nat=${sw}x${sh} clip=${Math.round(clip.x)},${Math.round(clip.y)},${Math.round(clip.w)}x${Math.round(clip.h)} draw=${Math.round(dx)},${Math.round(dy)},${Math.round(dw)}x${Math.round(dh)} opacity=${opacity}`);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(clip.x, clip.y, clip.w, clip.h);
  ctx.clip();
  ctx.globalAlpha = Number.isFinite(opacity) ? opacity : 1;
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}

interface BgCarrier { el: HTMLElement; color: string }

/** `rgb()`/`rgba()` 문자열이 실질적으로 불투명한지. 파싱 실패·미지정은 투명 취급(안전). */
function isOpaqueColor(color: string): boolean {
  if (!color) return false;
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (!m) return false;
  const parts = m[1].split(',').map((s) => parseFloat(s));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return false;
  return parts.length < 4 || parts[3] >= 0.99;
}

/**
 * `selector`로 고른 raster(포스터 `[data-poster-root]`, 티켓 스탬프 `[data-bg-pattern]`)를 덮는
 * 불투명 배경을 가진 조상들을 캡처 노드까지 거슬러 모은다. 이 배경들이 base PNG에 남으면 raw
 * canvas로 먼저 깐 raster를 통째로 가린다(#490/#495). 스탬프도 같다 — Editorial은 스탬프가 포스터
 * 조상이 아닌 메인 컬럼(PAPER) 안에 서서, 이걸 안 옮기면 #768 합성 스탬프가 그 종이에 덮인다.
 * `skip`에 든 요소는 건너뛴다(포스터 쪽에서 이미 옮긴 조상을 스탬프 쪽이 다시 칠하지 않게).
 * 반투명 배경은 건드리지 않는다 — raster를 완전히 가리지 않고, 옮기면 합성 결과가 달라진다.
 */
function collectOpaqueBackdrops(node: HTMLElement, selector: string, skip: Set<HTMLElement> = new Set()): BgCarrier[] {
  const out: BgCarrier[] = [];
  const seen = new Set<HTMLElement>(skip);
  const roots = Array.from(node.querySelectorAll(selector)) as HTMLElement[];
  for (const root of roots) {
    let el: HTMLElement | null = root.parentElement;
    while (el) {
      if (!seen.has(el)) {
        seen.add(el);
        let color = '';
        try {
          color = getComputedStyle(el).backgroundColor;
        } catch {
          color = '';
        }
        if (isOpaqueColor(color)) out.push({ el, color });
      }
      if (el === node) break;
      el = el.parentElement;
    }
  }
  // 문서 순서(바깥→안쪽)로 칠해야 안쪽 배경이 위에 온다.
  return out.reverse();
}

/**
 * 후가공 오버레이는 '장식'이라 실패해도 저장 전체를 죽이면 안 된다(#490/#495 후속). noise 재질은
 * SVG 타일을 `await loadImage`하는데 그게 reject하면 compositeOverlay가 throw하고, 그 throw가
 * captureNodeToJpeg를 통째로 무너뜨려 **결과물이 아예 안 나온다** — 실기기에서 로그가
 * `[capture:probe]` 직후 끊기고 `[capture:overlay]`·`[capture:main]`이 없던 증상이 이 모양이다.
 * 여기서 삼켜 sheen만 빠진 저장물이라도 나오게 하고, 원인은 로그로 남긴다.
 */
/**
 * 후가공 오버레이 합성 한 단계를 실패 격리한다(#490/#495 후속, 재질·코팅 합성에
 * 일반화). save/restore로 감싸 실패 시 캔버스 상태를 통째로 되돌린다 — compositeOverlay는
 * 내부에서 ctx.save()→clip()→…→restore()로 감싸는데, 그 사이에서
 * throw하면 restore가 안 돌아 clip이 캔버스에 남아 이후 base·스탬프 draw를 잘라먹는다. composite
 * op/alpha/filter만 리셋해선 clip·transform이 안 되돌려진다(claude-review PR #513 P1). 여기 save를
 * 하나 더 쌓아 finally에서 되돌리면 현재 상태가 오버레이 이전으로 확실히 복원된다.
 */
async function safeCompositeStep(
  ctx: CanvasRenderingContext2D,
  label: string,
  run: () => Promise<void>,
): Promise<void> {
  ctx.save();
  try {
    await run();
  } catch (err) {
    console.error(`[capture:overlay] FAILED ${label} — 이 오버레이만 건너뛴다`, err);
  } finally {
    ctx.restore();
  }
}

export async function captureNodeToJpeg(
  node: HTMLElement,
  options: CaptureOptions
): Promise<string> {
  const { width, height, quality = 0.95, pixelRatio = 2 } = options;

  // 지연 로드(`preload:false`) 폰트에도 이 한 줄로 충분하다(#558 실측). 아이스자람체는 한줄평이
  // 실제로 그 폰트를 쓸 때만 요청되는데, 프리뷰가 debounce 280ms(`index.tsx`) 뒤 새 폰트로 렌더되고
  // 저장 화면은 탭 두 번 + 화면 전환 뒤라 손으로는 그 안에 못 닿는다(자동화로는 앞지를 수 있고, 그때는
  // 폰트가 아니라 컴포넌트 값 자체가 디바운스 전 것으로 캡처된다). 그래서 캡처 시점엔 face가 loading이고
  // fonts.ready가 pending이다
  // — woff2 응답을 8초 지연시킨 실측에서 저장 클릭 시 `document.fonts.status === 'loading'`, 캡처가
  // 24.6초 걸린 뒤 손글씨 글리프로 나왔다. 안전망이 하나 더 있다: html-to-image의 `getWebFontCSS`는
  // @font-face URL을 스스로 받아 SVG에 인라인하고 그 대상 판정이 **클론 노드의 computed fontFamily**라
  // 로드 상태와 무관하다(같은 실측에서 woff2 요청이 페이지 렌더분 1건에 그치지 않고 3건). 그래서 폰트별
  // 명시적 `document.fonts.load()`를 여기 더할 이유가 없다 — 더하면 폰트가 늘 때마다 같이 늘어난다.
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }
  const images = Array.from(node.querySelectorAll('img'));
  // #439 진단 로그(DebugConsole, ?debug=1) — decodeImage 자체의 throw 여부·타이밍을 이미지별로
  // 남긴다. isCaptureDebugEnabled()로 게이트해 일반 사용자 콘솔·캡처 경로엔 영향 없다(claude-review
  // PR #458 P1).
  const debug = isCaptureDebugEnabled();
  await Promise.all(images.map(async (img) => {
    try {
      await decodeImage(img);
      if (debug) console.log(`[capture:decode] ok role=${img.dataset.role ?? '(none)'} natural=${img.naturalWidth}x${img.naturalHeight} src=${img.src.slice(0, 24)}…`);
    } catch (err) {
      if (debug) console.error(`[capture:decode] FAILED role=${img.dataset.role ?? '(none)'} src=${img.src.slice(0, 24)}…`, err);
      throw err;
    }
  }));

  // raster <img>(blob:)는 html-to-image의 foreignObject 경로에서 iOS Safari가 조용히 떨어뜨린다
  // (#439 — blob/data/canvas 치환을 세 라운드 시도했으나 clone-node.ts cloneCanvasElement가 canvas
  // 조차 data:URL <img>로 되돌려 셋 다 같은 함정으로 수렴, 실기기에서 매번 동일 실패). 그래서
  // html-to-image엔 포스터 서브트리(data-poster-root)와 로고 <img>를 '제외'하고 나머지(텍스트·
  // 그라데이션·바코드 = 전부 CSS라 안전)만 투명 배경 PNG로 뽑은 뒤, 이미지는 canvas 2D drawImage로
  // 직접 합성한다(compositeRaster). z-order: 포스터(뒤) → CSS 레이어(base) → 로고 스탬프(앞).
  const rasters = images.filter((img) => img.src.startsWith('blob:'));
  const posters = rasters.filter((img) => img.dataset.role === 'poster');
  const stamps = rasters.filter((img) => img.dataset.role !== 'poster');

  // base(CSS 레이어)는 여백 없이 티켓 자연 크기로 뽑는다 — 여백(흰 프레임)은 아래에서 최종 캔버스에
  // 직접 소유한다. html-to-image의 margin+backgroundColor 프레임에 기대면(#382 방식) base를 투명으로
  // 뽑을 때 여백이 조용히 사라져(실기기 확인), 티켓을 여백 안쪽에 배치하고 여백은 흰 fill로 채운다.
  // 포스터 위를 덮는 불투명 배경을 base에서 캔버스 레이어로 내린다(#490/#495). #439가 포스터를
  // raw canvas로 base '아래' 합성하도록 바꿨는데, 그건 base가 포스터 자리에서 투명할 때만 성립한다.
  // 무드 루트에 불투명 배경을 깐 무드(editorial·stub = PAPER, 35mm·35mm Wide = FS_BASE)는 그 배경이
  // base PNG 전면을 칠해 합성된 포스터를 통째로 덮어버렸다 — 실기기에서 "editorial은 포스터가 아예
  // 안 뜬다"던 증상. data-poster-root 제외는 포스터 '서브트리'만 빼므로 조상의 배경은 그대로 남는다.
  // 그래서 그 배경만 잠시 투명으로 돌려 base에서 빼고, 아래에서 포스터보다 먼저 캔버스에 직접 칠한다
  // (배경 → 포스터 → base 텍스트·스크림 순서가 되어 미리보기와 z-order가 같아진다).
  const posterCarriers = collectOpaqueBackdrops(node, '[data-poster-root]');
  // 스탬프는 foreignObject 안 raster를 떨어뜨리는 엔진(iOS Safari)에서만 base에서 빼 직접 합성한다(#768).
  // 그리는 엔진(Chrome)은 기존 경로 그대로라 저장물이 바뀌지 않는다.
  const bgPatterns: HTMLElement[] = [];
  for (const layer of Array.from(node.querySelectorAll('[data-bg-pattern]')) as HTMLElement[]) {
    const src = bgPatternSrc(layer);
    if (src && !(await foreignObjectDrawsBackground(src))) bgPatterns.push(layer);
  }
  if (debug && node.querySelector('[data-bg-pattern]')) console.log(`[capture:stamp] direct=${bgPatterns.length}`);
  // 스탬프에만 걸린 조상 배경(editorial 메인 컬럼)은 포스터 **다음**에 칠한다(#768). 그 컬럼은 포스터
  // 컬럼의 뒤 형제라 blur 배경의 scale(1.2) 번짐을 덮어야 하는데, 포스터 앞에 칠하면 번짐이 그 위로 샌다.
  const stampCarriers = bgPatterns.length
    ? collectOpaqueBackdrops(node, '[data-bg-pattern]', new Set(posterCarriers.map((c) => c.el)))
    : [];
  const bgCarriers = [...posterCarriers, ...stampCarriers];
  const directStamps = new Set<Element>(bgPatterns);
  // 배경을 투명으로 돌리기 **전에** 로드한다(#829). 아래 finally는 toPng 실패만 덮으므로, 투명화 뒤에
  // 로드하다 실패하면(배포 직후 옛 청크 404 등) 복원을 못 거쳐 미리보기 티켓이 투명한 채 남는다.
  const { toPng } = await loadHtmlToImage();
  const prevInlineBg = bgCarriers.map((c) => c.el.style.backgroundColor);
  bgCarriers.forEach((c) => { c.el.style.backgroundColor = 'transparent'; });
  if (debug && bgCarriers.length) {
    console.log(`[capture:bg] carried=${bgCarriers.length} colors=${bgCarriers.map((c) => c.color).join('|')}`);
  }

  let basePngUrl: string;
  try {
    basePngUrl = await toPng(node, {
      quality,
      pixelRatio,
      width,
      height,
      canvasWidth: width * pixelRatio,
      canvasHeight: height * pixelRatio,
      // 포스터/로고 자리를 투명 구멍으로 남겨야 합성한 raster가 비쳐 보인다.
      backgroundColor: undefined,
      cacheBust: false,
      skipFonts: false,
      style: { transform: 'none', transformOrigin: '0 0' },
      filter: (n: unknown) => {
        if (n instanceof Element && n.hasAttribute('data-hide-on-export')) return false; // 대시 placeholder
        if (n instanceof Element && n.hasAttribute('data-poster-root')) return false; // 포스터 서브트리(배경색 포함)
        if (n instanceof Element && directStamps.has(n)) return false; // 티켓 스탬프 — 직접 합성(#768, iOS)
        if (n instanceof HTMLImageElement && n.src.startsWith('blob:')) return false; // 로고 스탬프 — 직접 합성
        return true;
      },
    });
  } finally {
    // 실패해도 화면(미리보기)의 배경을 반드시 되돌린다 — 안 그러면 티켓이 투명해진 채 남는다.
    bgCarriers.forEach((c, i) => { c.el.style.backgroundColor = prevInlineBg[i]; });
  }

  const margin = exportMargins(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = (width + margin.x * 2) * pixelRatio;
  canvas.height = (height + margin.y * 2) * pixelRatio;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d canvas context unavailable');
  // JPEG는 알파가 없으니 전체를 흰색으로 채운다 — 이게 곧 export 여백(#382·#449) 흰 프레임이 된다.
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 티켓 내용 영역(여백 안쪽) — 모든 raster·base를 여기 맞춰 그린다.
  const ticketRect: DeviceRect = { x: margin.x * pixelRatio, y: margin.y * pixelRatio, w: width * pixelRatio, h: height * pixelRatio };
  const nodeRect = node.getBoundingClientRect();
  // base에서 빼낸 불투명 배경을 캔버스에 칠한다 — 티켓 영역으로 클립해 여백(흰 프레임)을 침범하지
  // 않게 한다. 포스터 조상 것은 포스터보다 먼저 칠해야 포스터가 흰 여백 위에 뜨지 않는다(#490/#495).
  const paintCarriers = (carriers: BgCarrier[]) => {
    for (const carrier of carriers) {
      const r = carrier.el.getBoundingClientRect();
      const bx = (margin.x + ((r.left - nodeRect.left) / nodeRect.width) * width) * pixelRatio;
      const by = (margin.y + ((r.top - nodeRect.top) / nodeRect.height) * height) * pixelRatio;
      const bw = (r.width / nodeRect.width) * width * pixelRatio;
      const bh = (r.height / nodeRect.height) * height * pixelRatio;
      const x = Math.max(bx, ticketRect.x);
      const y = Math.max(by, ticketRect.y);
      const w2 = Math.min(bx + bw, ticketRect.x + ticketRect.w) - x;
      const h2 = Math.min(by + bh, ticketRect.y + ticketRect.h) - y;
      if (w2 > 0 && h2 > 0) {
        ctx.fillStyle = carrier.color;
        ctx.fillRect(x, y, w2, h2);
      }
    }
  };
  paintCarriers(posterCarriers);
  // z-order: 포스터 조상 배경 → 포스터(뒤) → 후가공 → 스탬프 조상 배경 → 티켓 스탬프 → CSS 레이어(base)
  // → 로고 스탬프(앞).
  for (const img of posters) compositeRaster(ctx, img, nodeRect, width, height, pixelRatio, ticketRect, debug);
  if (debug) {
    // base를 덮기 전, 레터박스 밴드(티켓 상단 안쪽) 픽셀을 찍어 blur 배경이 실제로 그려졌는지 확인한다
    // — 흰색(255,255,255)에 가까우면 배경 미렌더, 포스터 색이면 정상. #439 레터박스 진단.
    try {
      const p = ctx.getImageData(Math.round(canvas.width / 2), ticketRect.y + 6, 1, 1).data;
      console.log(`[capture:band] topBand rgba=${p[0]},${p[1]},${p[2]},${p[3]}`);
    } catch (err) {
      console.warn('[capture:band] getImageData failed', err);
    }
  }
  // 후가공 sheen 오버레이(#434 c1, #475 c2) — 포스터 위·base 텍스트 아래, 재질→코팅 순 2회 합성.
  // poster-root 서브트리는 위 toPng filter에서 제외됐으므로(그 안의 CSS 오버레이도 저장물에서
  // 통째로 빠진다), 여기서 poster-root 박스에 canvas blend로 같은 레시피를 다시 얹어 미리보기=
  // 저장물을 맞춘다. material/coating·강도는 Poster가 data 속성으로 실어보낸다(캡처가 컴포넌트
  // 상태 없이 DOM만으로 재현). 재질을 먼저 그려야 코팅이 그 위(z-order상 위)에 얹힌다(#475 c3).
  const posterRoots = Array.from(node.querySelectorAll('[data-poster-root]')) as HTMLElement[];
  for (const root of posterRoots) {
    const material = root.dataset.material;
    if (material) {
      const rawIntensity = root.dataset.materialIntensity;
      const intensity = rawIntensity != null ? parseFloat(rawIntensity) : 1;
      await safeCompositeStep(ctx, `texture=${material}`, () =>
        compositeOverlay(ctx, root, material, intensity, nodeRect, width, height, pixelRatio, debug));
    }
    const coating = root.dataset.coating;
    if (coating) {
      const rawIntensity = root.dataset.coatingIntensity;
      const intensity = rawIntensity != null ? parseFloat(rawIntensity) : 1;
      await safeCompositeStep(ctx, `texture=${coating}`, () =>
        compositeOverlay(ctx, root, coating, intensity, nodeRect, width, height, pixelRatio, debug));
    }
  }
  if (debug) console.log(`[capture:stage] overlays done (roots=${posterRoots.length})`);
  // 티켓 스탬프(#768) — 종이(carriers) 위·base 텍스트 아래. 프리뷰에서 무드 조판 아래에 깔리는
  // 순서와 같다. 장식이라 실패해도 저장 전체를 죽이지 않는다(safeCompositeStep).
  paintCarriers(stampCarriers);
  for (const layer of bgPatterns) {
    await safeCompositeStep(ctx, 'bg-pattern', () =>
      compositeBgPattern(ctx, layer, nodeRect, width, height, pixelRatio, ticketRect, debug));
  }
  const baseImg = await loadImage(basePngUrl);
  if (debug) console.log('[capture:stage] base loaded');
  ctx.drawImage(baseImg, ticketRect.x, ticketRect.y, ticketRect.w, ticketRect.h);
  for (const img of stamps) compositeRaster(ctx, img, nodeRect, width, height, pixelRatio, ticketRect, debug);

  // 티켓 안쪽만 준다 — 흰 여백과의 경계까지 넣으면 잘리는 선을 따라 밝은 테가 생긴다.
  await safeCompositeStep(ctx, 'sharpen', async () => {
    const { x, y, w, h } = ticketRect;
    const pixels = ctx.getImageData(x, y, w, h);
    sharpenLuminance(pixels.data, w, h);
    ctx.putImageData(pixels, x, y);
  });

  const result = canvas.toDataURL('image/jpeg', quality);
  if (debug) {
    console.log(`[capture:main] posters=${posters.length} stamps=${stamps.length} base=${basePngUrl.length} out=${result.length}`);
    window.dispatchEvent(new CustomEvent('capture-debug-result', { detail: result }));
  }
  return result;
}

// CSP-safe: decode base64 directly without fetch() — Vercel CSP `connect-src` blocks fetch(data:).
export function dataUrlToJpegBlob(dataUrl: string): Blob {
  if (!dataUrl.startsWith('data:image/')) {
    throw new Error('Capture returned empty data URL');
  }
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), c => c.charCodeAt(0));
  return new Blob([bytes], { type: 'image/jpeg' });
}

/** Web Share API Level 2(파일 공유) 지원 여부. SSR에서는 항상 false. */
export function canShareTicketFile(): boolean {
  if (typeof navigator === 'undefined' || typeof File === 'undefined') return false;
  if (typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function') {
    return false;
  }
  try {
    const probe = new File([new Uint8Array(1)], 'phototicket.jpg', { type: 'image/jpeg' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/** 캡처 결과(JPEG data URL)를 공유 시트에 실을 File로 바꾼다. */
export function jpegFileFromDataUrl(dataUrl: string, filename: string): File {
  return new File([dataUrlToJpegBlob(dataUrl)], filename, { type: 'image/jpeg' });
}

/**
 * 이미 만든 티켓 파일을 OS 공유 시트로 보낸다. `navigator.share`를 첫 문장에서 부르므로, 클릭 핸들러가
 * await 없이 부르면 share가 그 클릭 안에서 불린다 — iOS Safari는 캡처 뒤에 부른 share를 사용자 활성
 * 소실로 거절했다(#858). 사용자가 시트를 닫으면(AbortError) 에러가 아니라 'cancelled'로 돌려준다.
 */
export async function shareTicketFile(file: File, shareTitle: string): Promise<'shared' | 'cancelled'> {
  try {
    await navigator.share({ files: [file], title: shareTitle });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    throw err;
  }
}

/**
 * 티켓 노드를 캡처해 OS 공유 시트로 보낸다(미리 만든 파일이 없을 때의 경로).
 * 사용자가 공유 시트를 닫으면(AbortError) 에러가 아니라 'cancelled'로 돌려준다.
 */
export async function shareTicketAsJpeg(
  node: HTMLElement,
  options: CaptureOptions & { shareTitle?: string }
): Promise<'shared' | 'cancelled'> {
  const dataUrl = await captureNodeToJpeg(node, options);
  const file = jpegFileFromDataUrl(dataUrl, options.filename);
  return shareTicketFile(file, options.shareTitle ?? options.filename);
}

export async function downloadTicketAsJpeg(
  node: HTMLElement,
  options: CaptureOptions
): Promise<void> {
  downloadJpegDataUrl(await captureNodeToJpeg(node, options), options.filename);
}

/** 이미 캡처한 JPEG data URL을 파일로 내려받는다 — 캡처와 내려받기 사이에 최신성을 확인하려는 호출자용. */
export function downloadJpegDataUrl(dataUrl: string, filename: string): void {
  // Go through Blob + ObjectURL: Chrome rejects very large `data:` hrefs on <a download>
  // and Safari sometimes ignores the download attribute on data URLs.
  const blob = dataUrlToJpegBlob(dataUrl);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = filename;
  link.href = objectUrl;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
