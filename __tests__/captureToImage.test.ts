import { afterEach, describe, expect, test } from 'bun:test';
import {
  buildJpegOptions,
  canShareTicketFile,
  dataUrlToJpegBlob,
  jpegFileFromDataUrl,
  sharpenLuminance,
} from '../src/utils/captureToImage';
import { LAYOUTS } from '../src/utils/layouts';

describe('buildJpegOptions — AC12: capture dimensions invariant', () => {
  test('pixelRatio defaults to 2', () => {
    const opts = buildJpegOptions(960, 1477);
    expect(opts.pixelRatio).toBe(2);
  });

  test('canvasWidth = (width + 20px short-side margin * 2) * pixelRatio', () => {
    const opts = buildJpegOptions(960, 1534);
    expect(opts.canvasWidth).toBe((960 + 40) * 2);
  });

  test('canvasHeight = (height + 40px long-side margin * 2) * pixelRatio', () => {
    const opts = buildJpegOptions(960, 1534);
    expect(opts.canvasHeight).toBe((1534 + 80) * 2);
  });

  test('options.width/height include the export margin (SVG canvas size)', () => {
    const opts = buildJpegOptions(1534, 960);
    expect(opts.width).toBe(1534 + 80);
    expect(opts.height).toBe(960 + 40);
  });

  test('style.width/height restore the original node size (margin does not stretch the ticket)', () => {
    const opts = buildJpegOptions(1534, 960);
    expect(opts.style.width).toBe('1534px');
    expect(opts.style.height).toBe('960px');
  });

  test('style.margin offsets the node by the print margin inside the enlarged canvas', () => {
    const opts = buildJpegOptions(960, 1534);
    expect(opts.style.margin).toBe('40px 20px');
  });

  test('transform: none is set (capture wrapper fix)', () => {
    const opts = buildJpegOptions(960, 1477);
    expect(opts.style.transform).toBe('none');
  });

  test('backgroundColor is white (export margin frame, not the ticket background)', () => {
    const opts = buildJpegOptions(960, 1477);
    expect(opts.backgroundColor).toBe('#FFFFFF');
  });

  test.each(LAYOUTS.map((l) => [l.id, l.width, l.height] as const))(
    'layout %s: 긴 변(%i · %i 중 큰 쪽)에 40px, 짧은 변에 20px 여백',
    (id, width, height) => {
      const opts = buildJpegOptions(width, height);
      expect(opts.canvasWidth).toBe((width + (width > height ? 80 : 40)) * 2);
      expect(opts.canvasHeight).toBe((height + (width > height ? 40 : 80)) * 2);
      expect(opts.pixelRatio).toBe(2);
    }
  );
});

describe('sharpenLuminance — 인쇄용 샤픈(#847)', () => {
  const W = 40;
  const H = 30;
  const edge = (left: number[], right: number[]) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) d.set([...(i % W < W / 2 ? left : right), 255], i * 4);
    return d;
  };
  const at = (d: Uint8ClampedArray, x: number, y = 15) => Array.from(d.slice((y * W + x) * 4, (y * W + x) * 4 + 4));

  test('경계 양쪽의 밝기 차를 벌린다', () => {
    const d = edge([100, 100, 100], [160, 160, 160]);
    sharpenLuminance(d, W, H);
    expect(at(d, W / 2 - 1)[0]).toBeLessThan(100);
    expect(at(d, W / 2)[0]).toBeGreaterThan(160);
  });

  test('경계에서 먼 평평한 면과 이미지 끝, 알파는 그대로다', () => {
    const d = edge([100, 90, 80], [160, 150, 140]);
    sharpenLuminance(d, W, H);
    expect(at(d, 0, 0)).toEqual([100, 90, 80, 255]);
    expect(at(d, W - 1, H - 1)).toEqual([160, 150, 140, 255]);
  });

  test('세 채널을 같은 만큼 옮겨 색이 번지지 않는다', () => {
    const d = edge([120, 90, 60], [170, 140, 110]);
    sharpenLuminance(d, W, H);
    const [r, g, b] = at(d, W / 2);
    expect([r - g, g - b]).toEqual([30, 30]);
  });
});

describe('dataUrlToJpegBlob — CSP-safe base64 decode (no fetch(data:))', () => {
  test('decodes a base64 data URL into a JPEG Blob', async () => {
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]); // JPEG SOI marker
    const dataUrl = `data:image/jpeg;base64,${btoa(String.fromCharCode(...Array.from(bytes)))}`;
    const blob = dataUrlToJpegBlob(dataUrl);
    expect(blob.type).toBe('image/jpeg');
    expect(blob.size).toBe(4);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  });

  test('throws on non-image data URL (empty capture)', () => {
    expect(() => dataUrlToJpegBlob('data:,')).toThrow('Capture returned empty data URL');
  });

  test('throws on empty string', () => {
    expect(() => dataUrlToJpegBlob('')).toThrow('Capture returned empty data URL');
  });
});

describe('jpegFileFromDataUrl — 공유 시트에 실을 파일(#858)', () => {
  test('이름 · JPEG 타입 · 디코드한 바이트 크기를 그대로 싣는다', () => {
    const file = jpegFileFromDataUrl('data:image/jpeg;base64,AAAAAAAA', 'phototicket_stub_TITLE.jpg');
    expect(file.name).toBe('phototicket_stub_TITLE.jpg');
    expect(file.type).toBe('image/jpeg');
    expect(file.size).toBe(6);
  });

  test('빈 캡처는 dataUrlToJpegBlob과 같은 오류로 거절한다', () => {
    expect(() => jpegFileFromDataUrl('data:,', 'x.jpg')).toThrow('Capture returned empty data URL');
  });
});

describe('canShareTicketFile — Web Share API Level 2 guard', () => {
  // Omit으로 걷어내야 진짜 optional이 된다 — lib.dom의 Navigator는 canShare/share를 필수로
  // 선언하므로 그대로 교차하면 `undefined` 대입(= API 없는 데스크톱 재현)이 타입 에러가 난다.
  const nav = navigator as Omit<Navigator, 'canShare' | 'share'> & {
    canShare?: (data?: ShareData) => boolean;
    share?: (data?: ShareData) => Promise<void>;
  };
  const originalCanShare = nav.canShare;
  const originalShare = nav.share;

  afterEach(() => {
    nav.canShare = originalCanShare;
    nav.share = originalShare;
  });

  test('returns false when navigator.canShare is missing (desktop fallback)', () => {
    nav.canShare = undefined;
    nav.share = undefined;
    expect(canShareTicketFile()).toBe(false);
  });

  test('returns false when share exists but canShare rejects files', () => {
    nav.canShare = () => false;
    nav.share = async () => {};
    expect(canShareTicketFile()).toBe(false);
  });

  test('returns true when canShare accepts a JPEG file probe', () => {
    nav.canShare = (data?: ShareData) =>
      !!data?.files?.length && data.files[0].type === 'image/jpeg';
    nav.share = async () => {};
    expect(canShareTicketFile()).toBe(true);
  });

  test('returns false when canShare itself throws', () => {
    nav.canShare = () => {
      throw new TypeError('boom');
    };
    nav.share = async () => {};
    expect(canShareTicketFile()).toBe(false);
  });
});
