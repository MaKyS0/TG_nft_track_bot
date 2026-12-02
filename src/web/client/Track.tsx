import { Check, Copy, MessageCircle, Phone } from 'lucide-preact';
import { useEffect, useState } from 'preact/hooks';
import type { L10n } from '../../shared/catalog';
import type { Fulfilment, OrderStatus, Payment } from '../../shared/constants';
import { lineAddons, lineTitle, whenLabel } from '../../shared/describe';
import { formatMoney, formatPhone, l10n } from '../../shared/format';
import { ApiError, api } from '../api';
import { Sheet } from '../components/ui';
import { lang, t } from '../i18n';
import { catalog, company, lastOrder, loadCatalog, serverNow } from './store';

interface Tracked {
  number: number;
  status: OrderStatus;
  fulfilment: Fulfilment;
  when: string | null;
  payment: Payment;
  paid: boolean;
  total: number;
  lines: { name: L10n; variant: { id: string; name: L10n; price: number } | null; addons: { id: string; name: L10n; amount: number }[]; qty: number; total: number; photo: string | null }[];
  services: { id: string; name: L10n; amount: number }[];
  delivery: { price: number; free: boolean } | null;
}

const FINAL = new Set<OrderStatus>(['done', 'cancelled']);

/** The customer's own order: what it is now, step by step. Opens from the private link "#/order/<token>". */
export function Track({ token }: { token: string }) {
  const L = lang.value;
  const co = company.value;
  const [order, setOrder] = useState<Tracked | null>(null);
  const [missing, setMissing] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!catalog.value) void loadCatalog(t('menuChanged'));
    let stop = false;
    const load = async () => {
      try {
        const o = await api<Tracked>('GET', `/orders/track/${token}`);
        if (stop) return;
        setOrder(o);
        setMissing(false);
      } catch (e) {
        if (!stop && e instanceof ApiError && e.status === 404) setMissing(true);
      }
    };
    void load();
    // Status changes in the kitchen show up here without reloading.
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), 20_000);
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token]);

  const toMenu = () => {
    location.hash = '';
  };

  if (missing) {
    return (
      <div class="page">
        <div class="col narrow track">
          <p class="empty">{t('notFound')}</p>
          <button type="button" class="btn btn-ghost" onClick={toMenu}>
            {t('back')}
          </button>
        </div>
      </div>
    );
  }
  if (!order) {
    return (
      <div class="col" style="padding-top:64px">
        <span class="spinner" style="color:var(--ink-3)" aria-label="…" />
      </div>
    );
  }

  const steps: OrderStatus[] = ['new', 'cooking', order.fulfilment === 'delivery' ? 'delivering' : 'ready', 'done'];
  const reached = order.status === 'cancelled' ? -1 : steps.indexOf(order.status);
  const menu = catalog.value;
  const kaspi = order.payment === 'kaspi' && !order.paid && menu?.payments.kaspiPhone && order.status !== 'cancelled';
  const wa = co?.whatsapp ? `https://wa.me/${co.whatsapp}?text=${encodeURIComponent(t('waMessage', { number: order.number }))}` : null;
  const link = `${location.origin}/#/order/${token}`;

  return (
    <div class="page">
      <div class="col narrow track">
        <h1>{t('orderTitle', { number: order.number })}</h1>
        <p class={`track-status s-${order.status}`} role="status" aria-live="polite">
          {t(`status_${order.status}` as 'status_new')}
        </p>

        {order.status !== 'cancelled' && (
          <ol class="steps-line">
            {steps.map((s, i) => (
              <li key={s} class={i < reached ? 'past' : i === reached ? 'now' : ''}>
                <span class="dot" aria-hidden="true">
                  {i <= reached && <Check size={14} strokeWidth={3} />}
                </span>
                <span>{t(`step_${s}` as 'step_new')}</span>
              </li>
            ))}
          </ol>
        )}

        {kaspi && menu && (
          <div class="notice kaspi">
            {t('kaspiPay', { total: formatMoney(order.total), phone: formatPhone(menu.payments.kaspiPhone), name: menu.payments.kaspiName, number: order.number })}
          </div>
        )}

        <section class="block">
          <div class="total-row">
            <span>{t('whenLabel')}</span>
            <span>{whenLabel(order.when, serverNow(), L)}</span>
          </div>
          <div class="total-row">
            <span>{t('howToGet')}</span>
            <span>{order.fulfilment === 'delivery' ? t('delivery') : t('pickup')}</span>
          </div>
          {order.fulfilment === 'pickup' && menu?.delivery.pickupAddress && (
            <div class="total-row">
              <span>{t('address')}</span>
              <span>{menu.delivery.pickupAddress}</span>
            </div>
          )}
          <div class="total-row">
            <span>{t('payment')}</span>
            <span>{t(`pay_${order.payment}` as 'pay_cash')}</span>
          </div>
        </section>

        <ul class="lines">
          {order.lines.map((l, i) => (
            <li class="line" key={i}>
              <span class="line-main static">
                {l.photo ? <img src={l.photo} alt="" width="56" height="56" loading="lazy" /> : <span class="line-thumb" aria-hidden="true" />}
                <span>
                  <span class="line-title">
                    {l.qty} × {lineTitle(l, L)}
                  </span>
                  {lineAddons(l, L) && <span class="line-sub">{lineAddons(l, L)}</span>}
                </span>
              </span>
              <span class="num">{formatMoney(l.total)}</span>
            </li>
          ))}
        </ul>
        {order.delivery && (
          <div class="total-row">
            <span>{t('deliveryFee')}</span>
            <span class="num">{order.delivery.free || !order.delivery.price ? t('free') : formatMoney(order.delivery.price)}</span>
          </div>
        )}
        {(order.services ?? []).map((s) => (
          <div class="total-row" key={s.id}>
            <span>{l10n(s.name, L)}</span>
            <span class="num">{s.amount ? formatMoney(s.amount) : t('free')}</span>
          </div>
        ))}
        <div class="total-row grand">
          <span>
            {t('total')}
            {order.paid && <span class="paid"> {t('paidMark')}</span>}
          </span>
          <span class="num">{formatMoney(order.total)}</span>
        </div>

        {!FINAL.has(order.status) && <p class="small muted">{t('trackHint')}</p>}

        <div class="track-actions">
          {wa && (
            <a class="btn btn-ghost btn-block" href={wa} target="_blank" rel="noopener">
              <MessageCircle size={18} /> {t('writeWhatsapp')}
            </a>
          )}
          {co?.phone && (
            <a class="btn btn-ghost btn-block" href={`tel:+${co.phone}`}>
              <Phone size={18} /> {t('call')}
            </a>
          )}
          <button
            type="button"
            class="btn btn-ghost btn-block"
            onClick={() =>
              void navigator.clipboard?.writeText(link).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              })
            }
          >
            <Copy size={18} /> {copied ? t('copied') : t('copyLink')}
          </button>
          <button
            type="button"
            class="btn btn-primary btn-block"
            onClick={() => {
              if (FINAL.has(order.status) && lastOrder.value?.track === token) lastOrder.value = null;
              toMenu();
            }}
          >
            {t('newOrder')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Privacy({ onClose }: { onClose: () => void }) {
  const co = company.value;
  return (
    <Sheet title={t('privacyTitle')} onClose={onClose} closeLabel={t('close')}>
      <div class="privacy">
        <p>{t('privacyText1', { company: co?.name ?? '' })}</p>
        <p>{t('privacyText2')}</p>
        <p>{t('privacyText3')}</p>
        {co?.phone && (
          <p>
            <a href={`tel:+${co.phone}`}>{formatPhone(co.phone)}</a>
          </p>
        )}
      </div>
    </Sheet>
  );
}
