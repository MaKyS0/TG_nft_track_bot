import { Check, X } from 'lucide-preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { formatMoney, l10n } from '../../shared/format';
import { Stepper } from '../components/ui';
import { lang, t } from '../i18n';
import { addLine, setQty } from './cart';
import { cart, newKey, sheet } from './store';

/** A dish up close: photo, description, size, add-ons, how many. Also changes a basket line. */
export function DishSheet() {
  const open = sheet.value;
  const L = lang.value;
  const ref = useRef<HTMLDivElement>(null);
  const dish = open?.dish;
  const line = open?.line ?? null;
  const [variantId, setVariantId] = useState<string | null>(line?.variantId ?? dish?.variants[0]?.id ?? null);
  const [addons, setAddons] = useState<string[]>(line?.addons ?? []);
  const [qty, setQtyState] = useState<number | null>(line?.qty ?? 1);

  const close = () => (sheet.value = null);
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, []);

  if (!dish) return null;
  const name = l10n(dish.name, L);
  const base = dish.variants.length ? (dish.variants.find((v) => v.id === variantId)?.price ?? 0) : dish.price;
  const unit = base + dish.addons.filter((a) => addons.includes(a.id)).reduce((s, a) => s + a.price, 0);
  const count = qty ?? 1;

  function confirm() {
    if (!dish) return;
    const next = { key: line?.key ?? newKey(), dishId: dish.id, variantId: dish.variants.length ? variantId : null, addons, qty: count };
    cart.value = line ? addLine(cart.value.filter((l) => l.key !== line.key), next) : addLine(cart.value, next);
    close();
  }

  return (
    <>
      <div class="sheet-backdrop" onClick={close} />
      <div class="sheet dish-sheet" role="dialog" aria-modal="true" aria-label={name} tabIndex={-1} ref={ref}>
        <div class="sheet-body">
          <div class="dish-hero">
            {dish.photo ? <img src={dish.photo} alt="" width="800" height="600" /> : <span class="dish-initial" aria-hidden="true">{name.charAt(0)}</span>}
            <button type="button" class="icon-btn hero-close" onClick={close} aria-label={t('close')}>
              <X size={20} />
            </button>
          </div>
          <div class="dish-info">
            <h2>{name}</h2>
            {dish.weight && <p class="dish-weight">{dish.weight}</p>}
            {l10n(dish.description, L) && <p class="dish-desc">{l10n(dish.description, L)}</p>}

            {dish.variants.length > 0 && (
              <fieldset class="choices">
                <legend>{t('chooseVariant')}</legend>
                {dish.variants.map((v) => (
                  <label key={v.id} class={`choice${variantId === v.id ? ' on' : ''}`}>
                    <input type="radio" name="variant" checked={variantId === v.id} onChange={() => setVariantId(v.id)} />
                    <span>{l10n(v.name, L)}</span>
                    <span class="num">{formatMoney(v.price)}</span>
                  </label>
                ))}
              </fieldset>
            )}

            {dish.addons.length > 0 && (
              <fieldset class="choices">
                <legend>{t('addons')}</legend>
                {dish.addons.map((a) => {
                  const on = addons.includes(a.id);
                  return (
                    <label key={a.id} class={`choice${on ? ' on' : ''}`}>
                      <input type="checkbox" checked={on} onChange={() => setAddons(on ? addons.filter((x) => x !== a.id) : [...addons, a.id])} />
                      <span class="tick" aria-hidden="true">
                        {on && <Check size={14} strokeWidth={3} />}
                      </span>
                      <span>{l10n(a.name, L)}</span>
                      <span class="num">+{formatMoney(a.price)}</span>
                    </label>
                  );
                })}
              </fieldset>
            )}

            <div class="qty-row">
              <span id="qty-label">{t('qty')}</span>
              <Stepper id="qty" value={qty} onChange={setQtyState} step={1} min={1} max={50} decimals={0} label={t('qty')} />
            </div>
            {line && (
              <button
                type="button"
                class="link-btn"
                onClick={() => {
                  cart.value = setQty(cart.value, line.key, 0);
                  close();
                }}
              >
                {t('remove')}
              </button>
            )}
          </div>
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn btn-primary btn-block add-btn" onClick={confirm} disabled={dish.variants.length > 0 && !variantId}>
            <span>{line ? t('saveLine') : t('addToCart')}</span>
            <span class="num">{formatMoney(unit * count)}</span>
          </button>
        </div>
      </div>
    </>
  );
}
