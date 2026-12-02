// Renders the default app icons (public/icons/*) from SVG with the preinstalled Chromium.
// Customer app: petrol tile with a carpet and a yellow dimension line. Cabinet: ink tile with a yellow dot.
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Playwright is preinstalled globally (resolvable by require, not by ESM import).
const { chromium } = createRequire(import.meta.url)('playwright');

const PETROL = '#0B6E78';
const INK = '#0F1E2A';
const TAPE = '#FFC83D';

/** The mark on a 512 grid: carpet outline with fringe, inner frame, dimension line below. */
function mark(stroke, { dot = false, scale = 1 } = {}) {
  const fringe = [];
  for (let y = 186; y <= 310; y += 15.5) fringe.push(`M136 ${y}h-24M376 ${y}h24`);
  return `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <rect x="136" y="172" width="240" height="152" rx="8" stroke="${stroke}" stroke-width="16"/>
    <rect x="166" y="200" width="180" height="96" rx="4" stroke="${stroke}" stroke-width="8" opacity="0.55"/>
    <path d="M256 214l48 34-48 34-48-34z" stroke="${stroke}" stroke-width="10"/>
    <path d="${fringe.join('')}" stroke="${stroke}" stroke-width="7"/>
    <path d="M136 376h240M136 354v44M376 354v44" stroke="${TAPE}" stroke-width="16"/>
    ${dot ? `<circle cx="392" cy="140" r="46" fill="${TAPE}" stroke="none"/>` : ''}
  </g>`;
}

const tile = (bg, opts) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/>${mark('#fff', opts)}</svg>`;
const rounded = (bg, opts) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${bg}"/>${mark('#fff', opts)}</svg>`;
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${mark('#fff', { scale: 1.25 }).replaceAll(TAPE, '#fff')}</svg>`;

const files = [
  ['icon-192.png', tile(PETROL), 192],
  ['icon-512.png', tile(PETROL), 512],
  ['maskable-512.png', tile(PETROL, { scale: 0.78 }), 512],
  ['apple-touch-icon.png', tile(PETROL), 180],
  ['admin-192.png', tile(INK, { dot: true }), 192],
  ['admin-512.png', tile(INK, { dot: true }), 512],
  ['admin-apple-touch-icon.png', tile(INK, { dot: true }), 180],
  ['badge-96.png', badge, 96, true],
];

await mkdir('public/icons', { recursive: true });
await writeFile('public/icons/favicon.svg', rounded(PETROL));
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
