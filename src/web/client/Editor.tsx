import type { Service } from '../../shared/catalog';
import { formatArea, formatMoney, l10n, qtyLabel } from '../../shared/format';
import { QTY_MAX, type QuoteLine, quote, SIZE_MAX, SIZE_MIN } from '../../shared/pricing';
import { CarpetPlan, PieceRow, SofaPlan } from '../components/Plan';
import { Field, Segmented, Sheet, Stepper } from '../components/ui';
import { lang, t } from '../i18n';
import { type CartItem, extrasFor, switchService } from './cart';
import { catalog, editor, items } from './store';

const PRESETS: [number, number][] = [
  [1.5, 2],
  [2, 3],
  [2.5, 3.5],
  [3, 4],
  [3.5, 5],
];

function linePrice(draft: CartItem): QuoteLine | null {
  const c = catalog.value;
  if (!c) return null;
  try {
    return quote(c, { items: [draft] }).lines[0];
  } catch {
    return null;
  }
}

const unitFor = (s: Service) => t(`unitFor_${s.unit}` as 'unitFor_m2');

export function Editor() {
  const e = editor.value;
  const c = catalog.value;
  if (!e || !c) return null;
  const L = lang.value;
  const category = c.categories.find((x) => x.id === e.categoryId);
  const services = c.services.filter((s) => s.active && s.categoryId === e.categoryId);
  const service = services.find((s) => s.id === e.draft.serviceId) ?? services[0];
  if (!category || !service) return null;

  const update = (patch: Partial<CartItem>) => {
    editor.value = { ...e, draft: { ...e.draft, ...patch } };
  };
  const close = () => {
    editor.value = null;
  };
  const line = linePrice(e.draft);
  const commit = () => {
    if (!line) return;
    items.value = e.editing ? items.value.map((i) => (i.key === e.editing ? e.draft : i)) : [...items.value, e.draft];
    editor.value = null;
  };

  const lengthOk = typeof e.draft.length === 'number' && e.draft.length >= SIZE_MIN && e.draft.length <= SIZE_MAX;
  const widthOk = typeof e.draft.width === 'number' && e.draft.width >= SIZE_MIN && e.draft.width <= SIZE_MAX;
  const qty = e.draft.qty ?? 1;
  const extras = extrasFor(c, service);
  const tariffs = c.tariffs.map((tariff) => {
    const offered = service.prices[tariff.id] !== undefined;
    const p = offered ? linePrice({ ...e.draft, tariffId: tariff.id }) : null;
    return { value: tariff.id, label: l10n(tariff.name, L), sub: p ? formatMoney(p.total) : '—', disabled: !offered };
  });
  const tariff = c.tariffs.find((x) => x.id === e.draft.tariffId);

  let plan: preact.JSX.Element;
  if (service.unit === 'm2') {
    plan = <CarpetPlan length={lengthOk ? (e.draft.length as number) : 1} width={widthOk ? (e.draft.width as number) : 1} />;
  } else if (service.unit === 'seat') {
    plan = <SofaPlan seats={qty} label={t('seatsLabel', { n: qty })} />;
  } else {
    plan = <PieceRow icon={category.icon} qty={qty} label={qtyLabel('piece', qty, L)} />;
  }

  const extrasSum = line ? line.extras.reduce((sum, x) => sum + x.amount, 0) : 0;
  const math = line
    ? [
        line.minChargeApplied
          ? t('minCharge', { amount: formatMoney(service.minCharge) })
          : `${line.unit === 'm2' ? formatArea(line.qty) : qtyLabel(line.unit, line.qty, L)} × ${formatMoney(line.unitPrice)}`,
        extrasSum > 0 ? t('extrasPart', { amount: formatMoney(extrasSum) }) : '',
      ]
        .filter(Boolean)
        .join(' + ')
    : t('sizeError');

  return (
    <Sheet
      title={l10n(category.name, L)}
      onClose={close}
      closeLabel={t('close')}
      footer={
        <>
          <div class="foot-total" aria-live="polite">
            <div class="amount">{line ? formatMoney(line.total) : '—'}</div>
            <div class="math">{math}</div>
          </div>
          <button type="button" class="btn btn-primary" disabled={!line} onClick={commit}>
            {e.editing ? t('saveItem') : t('addToOrder')}
          </button>
        </>
      }
    >
      {services.length > 1 && (
        <div class="editor-types">
          <div class="chips" role="radiogroup" aria-label={t('type')}>
            {services.map((s) => (
              <button
                key={s.id}
                type="button"
                class="chip"
                role="radio"
                aria-checked={s.id === service.id}
                onClick={() => {
                  editor.value = { ...e, draft: switchService(c, e.draft, s.id) };
                }}
              >
                {l10n(s.name, L)}
              </button>
            ))}
          </div>
          {service.description && <p class="tariff-note">{l10n(service.description, L)}</p>}
        </div>
      )}

      <div class="plan-board sticky">{plan}</div>

      {service.unit === 'm2' ? (
        <>
          <div class="sizes">
            <Field label={t('length')} htmlFor="len" error={lengthOk ? null : t('sizeError')}>
              <Stepper id="len" label={t('length')} value={e.draft.length ?? null} onChange={(v) => update({ length: v ?? undefined })} step={0.5} min={SIZE_MIN} max={SIZE_MAX} />
            </Field>
            <Field label={t('width')} htmlFor="wid" error={widthOk ? null : t('sizeError')}>
              <Stepper id="wid" label={t('width')} value={e.draft.width ?? null} onChange={(v) => update({ width: v ?? undefined })} step={0.5} min={SIZE_MIN} max={SIZE_MAX} />
            </Field>
          </div>
          <div class="presets" aria-label={t('size')}>
            {PRESETS.map(([w, l]) => (
              <button key={`${w}x${l}`} type="button" class="preset" onClick={() => update({ length: l, width: w })}>
                {`${String(w).replace('.', ',')} × ${String(l).replace('.', ',')}`}
              </button>
            ))}
          </div>
          <p class="field-hint">{t('sizeHint')}</p>
        </>
      ) : (
        <div class="editor-block">
          <Field label={service.unit === 'seat' ? t('seats') : t('pieces')} htmlFor="qty">
            <Stepper id="qty" label={service.unit === 'seat' ? t('seats') : t('pieces')} value={e.draft.qty ?? null} onChange={(v) => update({ qty: v ?? undefined })} step={1} min={1} max={QTY_MAX} decimals={0} />
          </Field>
        </div>
      )}

      <div class="editor-block">
        <h3>{t('tariff')}</h3>
        <Segmented label={t('tariff')} options={tariffs} value={e.draft.tariffId} onChange={(id) => update({ tariffId: id })} />
        {tariff?.description && <p class="tariff-note">{l10n(tariff.description, L)}</p>}
      </div>

      {extras.length > 0 && (
        <div class="editor-block">
          <h3>{t('extras')}</h3>
          {extras.map((x) => (
            <label key={x.id} class="check">
              <input
                type="checkbox"
                checked={e.draft.extras.includes(x.id)}
                onChange={(ev) => {
                  const on = (ev.target as HTMLInputElement).checked;
                  update({ extras: on ? [...e.draft.extras, x.id] : e.draft.extras.filter((id) => id !== x.id) });
                }}
              />
              <span class="check-text">{l10n(x.name, L)}</span>
              <span class="check-price small">{x.mode === 'perUnit' ? t('perUnit', { price: formatMoney(x.price), unit: unitFor(service) }) : `+${formatMoney(x.price)}`}</span>
            </label>
          ))}
        </div>
      )}
    </Sheet>
  );
}
