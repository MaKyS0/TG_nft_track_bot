type Rgb = [number, number, number];

const INK: Rgb = [15, 30, 42];

function parse(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

function luminance([r, g, b]: Rgb): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * Applies the company colour: buttons use it as is (text in white or ink, whichever reads better),
 * links and selected text use a version dark enough for 4.5:1 on white.
 */
export function applyAccent(hex: string, root: HTMLElement = document.documentElement) {
  const accent = parse(hex) ?? parse('#c2183f')!;
  let strong = accent;
  for (let i = 0; i < 20 && contrast(strong, [255, 255, 255]) < 4.6; i++) strong = mix(strong, INK, 0.12);
  const style = root.style;
  style.setProperty('--accent', toHex(accent));
  style.setProperty('--accent-ink', contrast(accent, [255, 255, 255]) >= contrast(accent, INK) ? '#ffffff' : toHex(INK));
  style.setProperty('--accent-strong', toHex(strong));
  style.setProperty('--accent-soft', toHex(mix(accent, [255, 255, 255], 0.88)));
}
