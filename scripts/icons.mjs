// Renders the default app icons (public/icons/*) from SVG with the preinstalled Chromium.
// Customer app: pomegranate tile with a bowl and saffron steam. Cabinet: ink tile with a saffron dot.
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Playwright is preinstalled globally (resolvable by require, not by ESM import).
const { chromium } = createRequire(import.meta.url)('playwright');

const POMEGRANATE = '#C2183F';
const INK = '#1B1A17';
const TAPE = '#F2B705';

/** The mark on a 512 grid: a bowl on a rim line with three wisps of steam. */
function mark(stroke, { dot = false, scale = 1 } = {}) {
  return `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M120 262h272c0 76-61 126-136 126s-136-50-136-126z" fill="${stroke}" stroke="${stroke}" stroke-width="16"/>
    <path d="M206 388h100" stroke="${stroke}" stroke-width="20"/>
    <path d="M196 214c-18-22 18-38 0-62M256 214c-18-22 18-38 0-62M316 214c-18-22 18-38 0-62" stroke="${TAPE}" stroke-width="18"/>
    ${dot ? `<circle cx="400" cy="126" r="42" fill="${TAPE}" stroke="none"/>` : ''}
  </g>`;
}

const tile = (bg, opts) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/>${mark('#fff', opts)}</svg>`;
const rounded = (bg, opts) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${bg}"/>${mark('#fff', opts)}</svg>`;
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${mark('#fff', { scale: 1.25 }).replaceAll(TAPE, '#fff')}</svg>`;

const files = [
  ['icon-192.png', tile(POMEGRANATE), 192],
  ['icon-512.png', tile(POMEGRANATE), 512],
  ['maskable-512.png', tile(POMEGRANATE, { scale: 0.78 }), 512],
  ['apple-touch-icon.png', tile(POMEGRANATE), 180],
  ['admin-192.png', tile(INK, { dot: true }), 192],
  ['admin-512.png', tile(INK, { dot: true }), 512],
  ['admin-apple-touch-icon.png', tile(INK, { dot: true }), 180],
  ['badge-96.png', badge, 96, true],
];

await mkdir('public/icons', { recursive: true });
await writeFile('public/icons/favicon.svg', rounded(POMEGRANATE));
await writeFile('public/icons/favicon-admin.svg', rounded(INK, { dot: true }));

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, svg, size, transparent] of files) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: `public/icons/${name}`, omitBackground: Boolean(transparent) });
}
await browser.close();
console.log(`wrote ${files.length + 2} icons to public/icons`);
