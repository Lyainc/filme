import sharp from 'sharp';

/** 그림들을 번호 순서대로 격자 한 장에 앉힌다. capture-samples · mood-lab이 부른다. */
export const grid = (imgs, cols, w, h, g = 16, bg = '#8a8a8a') =>
  sharp({ create: { width: cols * (w + g) + g, height: Math.ceil(imgs.length / cols) * (h + g) + g, channels: 3, background: bg } })
    .composite(imgs.map((input, i) => ({ input, left: g + (i % cols) * (w + g), top: g + Math.floor(i / cols) * (h + g) }))).png();
