import { Check, ChevronLeft, Minus, Plus } from 'lucide-preact';
import { useRef, useState } from 'preact/hooks';
import type { Payment } from '../../shared/constants';
import { lineAddons, lineTitle } from '../../shared/describe';
import { formatMoney, formatPhone, l10n, normalizePhone } from '../../shared/format';
import { ApiError, api, isNetworkError } from '../api';
import { Field, Segmented } from '../components/ui';
import { lang, t } from '../i18n';
import { setQty } from './cart';
import { opensLabel } from './Menu';
import {
  activeZones,
  cart,
  catalog,
  customer,
  draft,
  lastOrder,
  loadCatalog,
  newKey,
  openNow,
  opensAt,
  pendingKey,
  priced,
  privacyOpen,
  serverNow,
  sheet,
  slots,
  step,
} from './store';

type ErrorKey = 'name' | 'phone' | 'address' | 'zone' | 'when' | 'payment' | 'consent';
type Errors = Partial<Record<ErrorKey, string>>;

const FIELD_FROM_SERVER: Record<string, ErrorKey> = {
  'customer.name': 'name',
  'customer.phone': 'phone',
  'customer.address': 'address',
  zoneId: 'zone',
  when: 'when',
  payment: 'payment',
  consent: 'consent',
};

/** "сегодня 19:30" / "завтра 11:00" for a Kazakhstan wall-clock time. */
function slotLabel(at: string): string {
  const now = serverNow();
  const today = new Date(now.getTime() + 5 * 3600_000).toISOString().slice(0, 10);
  const day = at.slice(0, 10) === today ? t('today') : t('tomorrow');
  return `${day} ${at.slice(11, 16)}`;
}

function Lines() {
  const c = catalog.value;
  const L = lang.value;
  const q = priced.value.quote;
  if (!c || !q) return null;
  return (
    <ul class="lines">
      {cart.value.map((line, i) => {
        const priced = q.lines[i];
        const dish = c.dishes.find((d) => d.id === line.dishId);
        if (!priced || !dish) return null;
        const addons = lineAddons(priced, L);
        return (
          <li key={line.key} class="line">
            <button type="button" class="line-main" onClick={() => (sheet.value = { dish, line })}>
              {priced.photo ? <img src={priced.photo} alt="" width="56" height="56" loading="lazy" /> : <span class="line-thumb" aria-hidden="true" />}
              <span>
                <span class="line-title">{lineTitle(priced, L)}</span>
                {addons && <span class="line-sub">{addons}</span>}
                <span class="line-sub num">{formatMoney(priced.total)}</span>
              </span>
            </button>
            <span class="mini-stepper">
              <button type="button" onClick={() => (cart.value = setQty(cart.value, line.key, line.qty - 1))} aria-label={`${t('less')}: ${lineTitle(priced, L)}`}>
                <Minus size={16} />
              </button>
              <span class="num" aria-live="polite">
                {line.qty}
              </span>
              <button type="button" onClick={() => (cart.value = setQty(cart.value, line.key, line.qty + 1))} disabled={line.qty >= 50} aria-label={`${t('more')}: ${lineTitle(priced, L)}`}>
                <Plus size={16} />
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function Checkout() {
  const c = catalog.value;
  const L = lang.value;
  const { quote: q } = priced.value;
  const [errors, setErrors] = useState<Errors>({});
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const honeypot = useRef<HTMLInputElement>(null);

  const back = () => {
    step.value = 'menu';
    window.scrollTo({ top: 0 });
  };

  if (!c) return null;
  if (!q || cart.value.length === 0) {
    return (
      <div class="page">
        <div class="col narrow">
          <button type="button" class="back" onClick={back}>
            <ChevronLeft size={18} /> {t('back')}
          </button>
          <p class="empty">{t('emptyCart')}</p>
        </div>
      </div>
    );
  }

  const d = draft.value;
  const setDraft = (patch: Partial<typeof d>) => {
    draft.value = { ...d, ...patch };
  };
  const who = customer.value;
  const setWho = (patch: Partial<typeof who>) => {
    customer.value = { ...who, ...patch };
  };
  const zones = activeZones.value;
  const zone = zones.find((z) => z.id === d.zoneId) ?? null;
  const delivering = d.fulfilment === 'delivery';
  const open = openNow.value;
  const asap = open && d.when === 'asap';
  const times = slots.value;
  const payments = (['cash', 'card', 'kaspi'] as Payment[]).filter((p) => c.payments[p]);
  const payment = d.payment && c.payments[d.payment] ? d.payment : payments.length === 1 ? payments[0] : null;
  const services = c.services.filter((s) => s.active);
  const belowMin = delivering && zone ? q.itemsTotal < zone.minOrder : false;
  const freeLeft = delivering && zone && zone.freeFrom > 0 && q.itemsTotal < zone.freeFrom ? zone.freeFrom - q.itemsTotal : 0;

  function validate(): Errors {
    const e: Errors = {};
    if (!who.name.trim()) e.name = t('required');
    if (!normalizePhone(who.phone)) e.phone = t('phoneError');
    if (delivering && !d.zoneId) e.zone = t('zoneError');
    if (delivering && who.address.trim().length < 3) e.address = t('required');
    if (!asap && !times.includes(d.when)) e.when = t('timeError');
    if (!payment) e.payment = t('required');
    if (!consent) e.consent = t('consentError');
    return e;
  }

  async function submit() {
    setProblem(null);
    const e = validate();
    setErrors(e);
    const first = Object.keys(e)[0];
    if (first) {
      document.getElementById(`f-${first}`)?.focus();
      return;
    }
    if (belowMin) return;
    const clientKey = pendingKey.value ?? newKey();
    pendingKey.value = clientKey;
    setSending(true);
    try {
      const change = Number(d.changeFrom.replace(/\D/g, ''));
      const res = await api<{ number: number; total: number; track: string }>('POST', '/orders', {
        clientKey,
        lang: L,
        items: cart.value.map(({ key: _key, ...rest }) => rest),
        fulfilment: d.fulfilment,
        zoneId: delivering ? d.zoneId : null,
        services: d.services,
        when: asap ? 'asap' : { at: d.when },
        payment,
        changeFrom: payment === 'cash' && change > 0 ? change : null,
        customer: { name: who.name, phone: normalizePhone(who.phone) ?? who.phone, address: delivering ? who.address : '', comment: who.comment },
        consent: true,
        website: honeypot.current?.value ?? '',
      });
      lastOrder.value = { number: res.number, track: res.track };
      cart.value = [];
      pendingKey.value = null;
      draft.value = { ...d, when: 'asap', services: [], changeFrom: '' };
      customer.value = { ...who, comment: '' };
      step.value = 'menu';
      location.hash = `#/order/${res.track}`;
    } catch (err) {
      const body = err instanceof ApiError ? err.body : null;
      if (isNetworkError(err)) setProblem(t('offline'));
      else if (body?.error === 'unavailable' && typeof body.index === 'number') {
        const dish = c?.dishes.find((x) => x.id === cart.value[body.index as number]?.dishId);
        setProblem(t('unavailable', { name: dish ? l10n(dish.name, L) : '' }));
        await loadCatalog(t('menuChanged'));
      } else if (body?.error === 'catalog_changed') {
        await loadCatalog(t('menuChanged'));
        setProblem(t('catalogChanged'));
      } else if (body?.error === 'closed') {
        setDraft({ when: '' });
        setProblem(t('closedError', { when: opensLabel((body.opensAt as string) ?? null, L) }));
      } else if (body?.error === 'below_min') {
        setProblem(t('minOrderLeft', { amount: formatMoney(Number(body.minOrder) - (q?.itemsTotal ?? 0)) }));
      } else if (err instanceof ApiError && err.status === 429) setProblem(t('rateLimited'));
      else if (body?.fields?.length) {
        const mapped: Errors = {};
        for (const f of body.fields) {
          const key = FIELD_FROM_SERVER[f];
          if (key) mapped[key] = key === 'phone' ? t('phoneError') : key === 'when' ? t('timeError') : key === 'zone' ? t('zoneError') : t('required');
        }
        setErrors(mapped);
        setProblem(Object.keys(mapped).length ? null : t('serverError'));
      } else setProblem(t('serverError'));
    } finally {
      setSending(false);
    }
  }

  const ways = [
    ...(c.delivery.enabled ? [{ value: 'delivery' as const, label: t('delivery') }] : []),
    ...(c.delivery.pickup ? [{ value: 'pickup' as const, label: t('pickup') }] : []),
  ];

  return (
    <div class="page with-bar">
      <div class="col narrow checkout">
        <button type="button" class="back" onClick={back}>
          <ChevronLeft size={18} /> {t('back')}
        </button>
        <h1>{t('checkoutTitle')}</h1>

        <section class="block">
          <h2>{t('yourOrder')}</h2>
          <Lines />
        </section>

        <section class="block">
          <h2>{t('howToGet')}</h2>
          {ways.length > 1 && <Segmented label={t('howToGet')} options={ways} value={d.fulfilment} onChange={(v) => setDraft({ fulfilment: v })} />}
          {delivering ? (
            <>
              <fieldset class="choices" id="f-zone" tabIndex={-1} aria-invalid={errors.zone ? true : undefined}>
                <legend>{t('zone')}</legend>
                {zones.map((z) => (
                  <label key={z.id} class={`choice zone${d.zoneId === z.id ? ' on' : ''}`}>
                    <input type="radio" name="zone" checked={d.zoneId === z.id} onChange={() => setDraft({ zoneId: z.id })} />
                    <span>
                      <span>{l10n(z.name, L)}</span>
                      <span class="choice-sub">
                        {[z.minOrder > 0 && t('zoneMin', { amount: formatMoney(z.minOrder) }), z.freeFrom > 0 && t('zoneFree', { amount: formatMoney(z.freeFrom) })].filter(Boolean).join(', ')}
                      </span>
                    </span>
                    <span class="num">{z.price ? formatMoney(z.price) : t('free')}</span>
                  </label>
                ))}
                {errors.zone && <p class="field-error">{errors.zone}</p>}
              </fieldset>
              <Field label={t('address')} htmlFor="f-address" error={errors.address}>
                <textarea id="f-address" class="input" rows={2} autoComplete="street-address" placeholder={t('addressPlaceholder')} value={who.address} onInput={(e) => setWho({ address: (e.target as HTMLTextAreaElement).value })} />
              </Field>
            </>
          ) : (
            <p class="pickup-note">{t('pickupFrom', { address: c.delivery.pickupAddress || '—' })}</p>
          )}
        </section>

        <section class="block">
          <h2>{t('when')}</h2>
          {open ? (
            <Segmented
              label={t('when')}
              options={[
                { value: 'asap', label: t('asap'), sub: t('asapHint', { min: delivering ? c.delivery.deliveryMinutes : c.delivery.pickupMinutes }) },
                { value: 'later', label: t('later') },
              ]}
              value={asap ? 'asap' : 'later'}
              onChange={(v) => setDraft({ when: v === 'asap' ? 'asap' : (times[0] ?? '') })}
            />
          ) : (
            <p class="pickup-note">{t('closedChooseTime')}</p>
          )}
          {!asap && (
            <Field label={t('chooseTime')} htmlFor="f-when" error={errors.when}>
              <select id="f-when" class="select" value={times.includes(d.when) ? d.when : ''} onChange={(e) => setDraft({ when: (e.target as HTMLSelectElement).value })}>
                <option value="" disabled>
                  {t('chooseTime')}
                </option>
                {times.map((s) => (
                  <option key={s} value={s}>
                    {slotLabel(s)}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </section>

        {services.length > 0 && (
          <section class="block">
            <h2>{t('extras')}</h2>
            <div class="choices">
              {services.map((s) => {
                const on = d.services.includes(s.id);
                return (
                  <label key={s.id} class={`choice${on ? ' on' : ''}`}>
                    <input type="checkbox" checked={on} onChange={() => setDraft({ services: on ? d.services.filter((x) => x !== s.id) : [...d.services, s.id] })} />
                    <span class="tick" aria-hidden="true">
                      {on && <Check size={14} strokeWidth={3} />}
                    </span>
                    <span>
                      <span>{l10n(s.name, L)}</span>
                      {l10n(s.description, L) && <span class="choice-sub">{l10n(s.description, L)}</span>}
                    </span>
                    <span class="num">{s.price ? `+${formatMoney(s.price)}` : t('free')}</span>
                  </label>
                );
              })}
            </div>
          </section>
        )}

        <section class="block">
          <h2>{t('payment')}</h2>
          <fieldset class="choices" id="f-payment" tabIndex={-1}>
            <legend class="visually-hidden">{t('payment')}</legend>
            {payments.map((p) => (
              <label key={p} class={`choice${payment === p ? ' on' : ''}`}>
                <input type="radio" name="payment" checked={payment === p} onChange={() => setDraft({ payment: p })} />
                <span>{t(`pay_${p}` as 'pay_cash')}</span>
              </label>
            ))}
            {errors.payment && <p class="field-error">{errors.payment}</p>}
          </fieldset>
          {payment === 'cash' && (
            <Field label={t('changeFrom')} htmlFor="f-change">
              <input id="f-change" class="input" inputMode="numeric" placeholder={t('changePlaceholder')} value={d.changeFrom} onInput={(e) => setDraft({ changeFrom: (e.target as HTMLInputElement).value })} />
            </Field>
          )}
          {payment === 'kaspi' && <p class="pickup-note">{t('kaspiHint', { phone: formatPhone(c.payments.kaspiPhone), name: c.payments.kaspiName })}</p>}
        </section>

        <section class="block">
          <h2>{t('contacts')}</h2>
          <div class="stack" style="--gap:14px">
            <Field label={t('name')} htmlFor="f-name" error={errors.name}>
              <input id="f-name" class="input" autoComplete="name" value={who.name} onInput={(e) => setWho({ name: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label={t('phone')} htmlFor="f-phone" error={errors.phone}>
              <input id="f-phone" class="input" type="tel" autoComplete="tel" inputMode="tel" placeholder={t('phonePlaceholder')} value={who.phone} onInput={(e) => setWho({ phone: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label={t('comment')} htmlFor="f-comment">
              <textarea id="f-comment" class="input" rows={2} placeholder={t('commentPlaceholder')} value={who.comment} onInput={(e) => setWho({ comment: (e.target as HTMLTextAreaElement).value })} />
            </Field>
            <input ref={honeypot} class="hp" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
          </div>
        </section>

        <section class="block totals">
          <div class="total-row">
            <span>{t('food')}</span>
            <span class="num">{formatMoney(q.itemsTotal)}</span>
          </div>
          {delivering && zone && (
            <div class="total-row">
              <span>{t('deliveryFee')}</span>
              <span class="num">{q.delivery && !q.delivery.free && q.delivery.price ? formatMoney(q.delivery.price) : t('free')}</span>
            </div>
          )}
          {q.services.map((s) => (
            <div class="total-row" key={s.id}>
              <span>{l10n(s.name, L)}</span>
              <span class="num">{s.amount ? formatMoney(s.amount) : t('free')}</span>
            </div>
          ))}
          <div class="total-row grand">
            <span>{t('total')}</span>
            <span class="num">{formatMoney(q.total)}</span>
          </div>
          {belowMin && zone && <p class="notice error">{t('minOrderLeft', { amount: formatMoney(zone.minOrder - q.itemsTotal) })}</p>}
          {!belowMin && freeLeft > 0 && <p class="small muted">{t('freeLeft', { amount: formatMoney(freeLeft) })}</p>}
        </section>

        <label class={`consent${errors.consent ? ' invalid' : ''}`}>
          <input id="f-consent" type="checkbox" checked={consent} onChange={(e) => setConsent((e.target as HTMLInputElement).checked)} />
          <span>
            {t('consent')}.{' '}
            <button type="button" class="link-btn" onClick={() => (privacyOpen.value = true)}>
              {t('privacyMore')}
            </button>
          </span>
        </label>
        {errors.consent && <p class="field-error">{errors.consent}</p>}
        {problem && (
          <div class="notice error" role="alert">
            {problem}
          </div>
        )}
      </div>
      <div class="bar">
        <div class="col narrow bar-inner">
          <button type="button" class="btn btn-primary btn-block add-btn" onClick={() => void submit()} disabled={sending || belowMin}>
            <span>{sending ? t('sending') : t('submit')}</span>
            <span class="num">{formatMoney(q.total)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
