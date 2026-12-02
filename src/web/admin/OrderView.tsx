import { ChevronLeft, MapPin, MessageCircle, Phone } from 'lucide-preact';
import { useEffect, useState } from 'preact/hooks';
import { lineAddons, lineTitle, whenLabel } from '../../shared/describe';
import { formatMoney, formatPhone, l10n } from '../../shared/format';
import type { Fulfilment, OrderStatus } from '../../shared/order';
import { api } from '../api';
import { createdLabel } from './Orders';
import { config, loadOrders, type OrderDetail, onAuthError, PAYMENT_LABEL, STATUS_LABEL } from './state';

/** The next step for the kitchen, and the way back. Delivery goes through "on the way", pickup through "ready". */
function next(status: OrderStatus, f: Fulfilment): { primary?: [OrderStatus, string]; secondary?: [OrderStatus, string] } {
  switch (status) {
    case 'new':
      return { primary: ['cooking', 'Начать готовить'], secondary: ['cancelled', 'Отменить'] };
    case 'cooking':
      return { primary: f === 'delivery' ? ['delivering', 'Передать курьеру'] : ['ready', 'Готов к выдаче'], secondary: ['cancelled', 'Отменить'] };
    case 'delivering':
    case 'ready':
      return { primary: ['done', f === 'delivery' ? 'Доставлен' : 'Выдан'], secondary: ['cooking', 'Вернуть в «Готовится»'] };
    case 'done':
      return { secondary: [f === 'delivery' ? 'delivering' : 'ready', 'Вернуть на шаг назад'] };
    case 'cancelled':
      return { secondary: ['new', 'Восстановить'] };
  }
}

export function OrderView({ id }: { id: number }) {
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState('');
  const [noteState, setNoteState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api<OrderDetail>('GET', `/admin/orders/${id}`)
      .then((o) => {
        if (!alive) return;
        setOrder(o);
        setNote(o.adminNote);
      })
      .catch((e) => {
        if (!onAuthError(e)) setMissing(true);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (missing) {
    return (
      <div class="col a-page">
        <a href="#/orders" class="back">
          <ChevronLeft size={20} /> Все заказы
        </a>
        <p style="margin-top:16px">Такого заказа нет.</p>
      </div>
    );
  }
  if (!order) return <div class="col a-page">Загружаем…</div>;

  const q = order.quote;
  const company = config.value?.company;
  const address = order.address;
  const wa = `https://wa.me/${order.phone}?text=${encodeURIComponent(`Здравствуйте, ${order.customerName}! Это ${company?.name ?? 'кафе'}, по заказу №${order.number}.`)}`;

  async function setPaid(paid: boolean) {
    if (!order) return;
    setBusy(true);
    try {
      await api('PATCH', `/admin/orders/${order.id}`, { paid });
      setOrder({ ...order, paid });
      void loadOrders();
    } catch (e) {
      onAuthError(e);
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: OrderStatus) {
    if (!order) return;
    setBusy(true);
    try {
      await api('PATCH', `/admin/orders/${order.id}`, { status });
      setOrder({ ...order, status });
      void loadOrders();
    } catch (e) {
      onAuthError(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveNote() {
    if (!order || note === order.adminNote) return;
    setNoteState('saving');
    try {
      await api('PATCH', `/admin/orders/${order.id}`, { adminNote: note });
      setOrder({ ...order, adminNote: note });
      setNoteState('saved');
    } catch (e) {
      onAuthError(e);
      setNoteState('idle');
    }
  }

  const step = next(order.status, order.fulfilment);

  return (
    <div class="col a-page">
      <a href="#/orders" class="back" style="margin-top:0">
        <ChevronLeft size={20} /> Все заказы
      </a>
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:6px">
        <h1 class="num" style="font-size:28px">
          №{order.number}
        </h1>
        <span class={`status s-${order.status}`}>{STATUS_LABEL[order.status]}</span>
      </div>
      <p class="small muted" style="margin-top:4px">
        Создан {createdLabel(order.createdAt)}
        {order.lang === 'kk' ? ', клиент выбрал казахский язык' : ''}
      </p>

      <div class="card">
        <div class="big-num">{formatMoney(order.total)}</div>
        <p class="small">
          {PAYMENT_LABEL[order.payment]}
          {order.payment === 'cash' && order.changeFrom ? `, сдача с ${formatMoney(order.changeFrom)}` : ''}
        </p>
        <label class="toggle" style="margin-top:10px">
          <input type="checkbox" checked={order.paid} disabled={busy} onChange={(e) => void setPaid((e.target as HTMLInputElement).checked)} />
          Оплачено
        </label>
      </div>

      <div class="card">
        <h3>{order.customerName}</h3>
        <div class="num" style="font-size:18px">
          {formatPhone(order.phone)}
        </div>
        <div class="actions">
          <a class="btn btn-primary btn-small" href={`tel:+${order.phone}`}>
            <Phone size={18} /> Позвонить
          </a>
          <a class="btn btn-ghost btn-small" href={wa} target="_blank" rel="noopener">
            <MessageCircle size={18} /> WhatsApp
          </a>
        </div>
        <hr class="rule" style="margin:14px 0" />
        <div class="kv">
          <div>
            <b>{order.fulfilment === 'delivery' ? `Доставка${order.zone ? `, ${order.zone}` : ''}` : 'Самовывоз'}</b>
          </div>
          <div class={order.when ? '' : 'asap'}>{whenLabel(order.when, new Date(), 'ru')}</div>
          {order.fulfilment === 'delivery' && <div>{address}</div>}
        </div>
        {order.fulfilment === 'delivery' && address && (
          <div class="actions">
            <a class="btn btn-ghost btn-small" href={`https://2gis.kz/search/${encodeURIComponent(address)}`} target="_blank" rel="noopener">
              <MapPin size={18} /> Открыть в 2ГИС
            </a>
          </div>
        )}
      </div>

      <div class="card" style="padding:0">
        {q.lines.map((l, i) => (
          <div class="line" key={i}>
            {l.photo ? <img class="line-photo" src={l.photo} alt="" width="48" height="48" loading="lazy" /> : <span class="line-photo" />}
            <div>
              <div class="line-title">
                {l.qty} × {lineTitle(l, 'ru')}
              </div>
              {lineAddons(l, 'ru') && <div class="line-meta">{lineAddons(l, 'ru')}</div>}
              <div class="line-meta">{`${formatMoney(l.unitPrice)} за шт.`}</div>
            </div>
            <span class="line-price">{formatMoney(l.total)}</span>
          </div>
        ))}
        {q.delivery && (
          <div class="order-extra">
            <span>Доставка</span>
            <span class="num">{q.delivery.free ? 'бесплатно' : formatMoney(q.delivery.price)}</span>
          </div>
        )}
        {q.services.map((o) => (
          <div class="order-extra" key={o.id}>
            <span>{l10n(o.name, 'ru')}</span>
            <span class="num">{o.amount ? formatMoney(o.amount) : 'да'}</span>
          </div>
        ))}
      </div>

      {order.comment && (
        <div class="card">
          <h3>Комментарий клиента</h3>
          <p style="white-space:pre-wrap">{order.comment}</p>
        </div>
      )}

      <div class="card">
        <label class="field">
          <span class="label">Заметка для себя</span>
          <textarea
            class="textarea"
            value={note}
            placeholder="Например: курьер Ерлан, позвонить за 10 минут"
            onInput={(e) => {
              setNote((e.target as HTMLTextAreaElement).value);
              setNoteState('idle');
            }}
            onBlur={() => void saveNote()}
          />
        </label>
        <div class="field-hint">{noteState === 'saving' ? 'Сохраняем…' : noteState === 'saved' ? 'Заметка сохранена' : 'Клиент её не видит. Сохраняется, когда вы выходите из поля.'}</div>
      </div>

      <div class="status-bar">
        {step.secondary && (
          <button type="button" class="btn btn-ghost" disabled={busy} onClick={() => void setStatus(step.secondary![0])}>
            {step.secondary[1]}
          </button>
        )}
        {step.primary && (
          <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void setStatus(step.primary![0])}>
            {step.primary[1]}
          </button>
        )}
      </div>
    </div>
  );
}
