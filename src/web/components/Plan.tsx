import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { IconKey } from '../../shared/catalog';
import { formatArea, formatMeters } from '../../shared/format';
import { SIZE_MAX, SIZE_MIN } from '../../shared/pricing';
import { CategoryIcon } from '../icons';

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Follows `target` with a short ease-out, so the drawing grows instead of jumping. */
function useTween(target: number, ms = 240): number {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (reducedMotion()) {
      setValue(target);
      from.current = target;
      return;
    }
    const start = performance.now();
    const v0 = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      const v = v0 + (target - v0) * (1 - (1 - k) ** 3);
      from.current = v;
      setValue(v);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

const clampSize = (v: number) => (Number.isFinite(v) ? Math.min(SIZE_MAX, Math.max(SIZE_MIN, v)) : 1);

function Pill({ x, y, text }: { x: number; y: number; text: string }) {
  const w = 18 + text.length * 8.2;
  return (
    <g class="plan-dim-label">
      <rect x={x - w / 2} y={y - 12} width={w} height={24} rx={12} fill="var(--tape)" />
      <text x={x} y={y + 4.5} text-anchor="middle" fill="var(--tape-ink)" style="font: 600 13px var(--font-num)">
        {text}
      </text>
    </g>
  );
}

const W = 360;
const H = 232;
const M = { left: 26, right: 78, top: 26, bottom: 62 };
const MAX_SCALE = 58; // px per metre, so a small rug looks small

/** The carpet drawn to scale on graph paper, with dimension lines and the area in the middle. */
export function CarpetPlan({ length, width }: { length: number; width: number }) {
  const id = useId();
  const L = useTween(clampSize(length));
  const Wd = useTween(clampSize(width));
  const availW = W - M.left - M.right;
  const availH = H - M.top - M.bottom;
  const s = Math.min(MAX_SCALE, availW / L, availH / Wd);
  const rw = L * s;
  const rh = Wd * s;
  const x = M.left + (availW - rw) / 2;
  const y = M.top + (availH - rh) / 2;
  const inset = Math.min(rw, rh) * 0.14;
  const fringeOnSides = rw >= rh;
  const fringe: preact.JSX.Element[] = [];
  const edge = fringeOnSides ? rh : rw;
  const count = Math.max(3, Math.floor(edge / 5));
  for (let i = 0; i <= count; i++) {
    const t = 3 + ((edge - 6) * i) / count;
    if (fringeOnSides) {
      fringe.push(<line key={`a${i}`} x1={x} y1={y + t} x2={x - 6} y2={y + t} />, <line key={`b${i}`} x1={x + rw} y1={y + t} x2={x + rw + 6} y2={y + t} />);
    } else {
      fringe.push(<line key={`a${i}`} x1={x + t} y1={y} x2={x + t} y2={y - 6} />, <line key={`b${i}`} x1={x + t} y1={y + rh} x2={x + t} y2={y + rh + 6} />);
    }
  }
  const dy = y + rh + (fringeOnSides ? 26 : 32);
  const dx = x + rw + (fringeOnSides ? 30 : 24);
  const tick = 5;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${formatMeters(length)} × ${formatMeters(width)}, ${formatArea(Math.round(length * width * 100) / 100)}`}>
      <defs>
        <pattern id={`pile${id}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="7" stroke="var(--line)" stroke-width="1.6" />
        </pattern>
      </defs>
      <g class="plan-carpet">
        <rect x={x} y={y} width={rw} height={rh} rx="2" fill="#fff" />
        <rect x={x} y={y} width={rw} height={rh} rx="2" fill={`url(#pile${id})`} stroke="var(--ink)" stroke-width="1.6" />
        {inset > 6 && <rect x={x + inset} y={y + inset} width={rw - 2 * inset} height={rh - 2 * inset} rx="1" fill="none" stroke="var(--ink)" stroke-opacity="0.3" stroke-width="1.2" />}
        <g stroke="var(--ink)" stroke-width="1.1" stroke-linecap="round">
          {fringe}
        </g>
      </g>
      <g class="plan-dims" stroke="var(--ink-2)" stroke-width="1.1" fill="none">
        <line x1={x} y1={y + rh + 8} x2={x} y2={dy + 6} stroke-dasharray="2 3" />
        <line x1={x + rw} y1={y + rh + 8} x2={x + rw} y2={dy + 6} stroke-dasharray="2 3" />
        <line x1={x} y1={dy} x2={x + rw} y2={dy} />
        <path d={`M${x + tick} ${dy - tick}L${x - tick} ${dy + tick}M${x + rw + tick} ${dy - tick}L${x + rw - tick} ${dy + tick}`} stroke="var(--ink)" stroke-width="1.5" />
        <line x1={x + rw + 8} y1={y} x2={dx + 6} y2={y} stroke-dasharray="2 3" />
        <line x1={x + rw + 8} y1={y + rh} x2={dx + 6} y2={y + rh} stroke-dasharray="2 3" />
        <line x1={dx} y1={y} x2={dx} y2={y + rh} />
        <path d={`M${dx - tick} ${y + tick}L${dx + tick} ${y - tick}M${dx - tick} ${y + rh + tick}L${dx + tick} ${y + rh - tick}`} stroke="var(--ink)" stroke-width="1.5" />
      </g>
      <Pill x={x + rw / 2} y={dy} text={formatMeters(length)} />
      <Pill x={dx} y={y + rh / 2} text={formatMeters(width)} />
      <text
        x={x + rw / 2}
        y={y + rh / 2 + 7}
        text-anchor="middle"
        fill="var(--ink)"
        stroke="#fff"
        stroke-width="7"
        paint-order="stroke"
        stroke-linejoin="round"
        style="font: 600 20px var(--font-num)"
      >
        {formatArea(Math.round(length * width * 100) / 100)}
      </text>
    </svg>
  );
}

/** A sofa seen from the front with one cushion per seat. */
export function SofaPlan({ seats, label }: { seats: number; label: string }) {
  const n = Math.max(1, Math.min(seats, 12));
  const cw = Math.min(46, 236 / n);
  const arm = 20;
  const seatW = cw * n;
  const total = seatW + arm * 2;
  const x0 = (W - total) / 2 + arm;
  const cushions: preact.JSX.Element[] = [];
  for (let i = 0; i < n; i++) {
    const cx = x0 + i * cw;
    cushions.push(
      <g key={i} class="plan-cushion">
        <rect x={cx + 1.5} y={58} width={cw - 3} height={40} rx={7} fill="#fff" stroke="var(--ink)" stroke-width="1.5" />
        <rect x={cx + 1.5} y={100} width={cw - 3} height={26} rx={6} fill="#fff" stroke="var(--ink)" stroke-width="1.5" />
      </g>,
    );
  }
  return (
    <svg viewBox={`0 0 ${W} 200`} role="img" aria-label={label}>
      <g fill="none" stroke="var(--ink)" stroke-width="1.6" stroke-linejoin="round">
        <rect x={x0 - 6} y={48} width={seatW + 12} height={82} rx={12} fill="var(--sunken)" />
        {cushions}
        <rect x={x0 - arm} y={84} width={arm} height={50} rx={9} fill="#fff" />
        <rect x={x0 + seatW} y={84} width={arm} height={50} rx={9} fill="#fff" />
        <rect x={x0 - arm + 4} y={130} width={total - 8} height={10} rx={3} fill="var(--sunken)" />
        <path d={`M${x0 - arm + 10} 140v10M${x0 + seatW + arm - 10} 140v10`} stroke-linecap="round" />
      </g>
      <Pill x={W / 2} y={176} text={label} />
    </svg>
  );
}

/** Pieces: the category icon repeated, up to six, then "+N". */
export function PieceRow({ icon, qty, label }: { icon: IconKey; qty: number; label: string }) {
  const shown = Math.min(qty, 6);
  const size = 54;
  const gap = 6;
  const rowW = shown * size + (shown - 1) * gap + (qty > 6 ? 46 : 0);
  const x0 = (W - rowW) / 2;
  return (
    <svg viewBox={`0 0 ${W} 170`} role="img" aria-label={label}>
      {Array.from({ length: shown }, (_, i) => (
        <svg key={i} x={x0 + i * (size + gap)} y={36} width={size} height={size} viewBox="0 0 48 48" overflow="visible" class="plan-cushion" style="color: var(--ink)">
          <CategoryIcon icon={icon} />
        </svg>
      ))}
      {qty > 6 && (
        <text x={x0 + shown * (size + gap) + 4} y={70} fill="var(--ink-2)" style="font: 600 16px var(--font-num)">
          +{qty - 6}
        </text>
      )}
      <Pill x={W / 2} y={140} text={label} />
    </svg>
  );
}
