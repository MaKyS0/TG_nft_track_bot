import { ChevronLeft, MapPin, Phone } from 'lucide-preact';
import { useEffect, useState } from 'preact/hooks';
import { formatVisitDate, fullAddress, lineSize, lineTitle } from '../../shared/describe';
import { formatMoney, formatPhone, l10n } from '../../shared/format';
import type { OrderStatus } from '../../shared/order';
import { api } from '../api';
import { ChatPhoneIcon } from '../icons';
import { createdLabel } from './Orders';
import { config, loadOrders, type OrderDetail, onAuthError, STATUS_LABEL } from './state';

const NEXT: Record<OrderStatus, { primary?: [OrderStatus, string]; secondary?: [OrderStatus, string] }> = {
  new: { primary: ['confirmed', 'Подтвердить'], secondary: ['cancelled', 'Отменить'] },
  confirmed: { primary: ['done', 'Выполнен'], secondary: ['cancelled', 'Отменить'] },
  done: { secondary: ['confirmed', 'Вернуть в работу'] },
  cancelled: { secondary: ['new', 'Восстановить'] },
};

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
  const address = fullAddress(order.city, order.address);
  const wa = `https://wa.me/${order.phone}?text=${encodeURIComponent(`Здравствуйте, ${order.customerName}! Это ${company?.name ?? 'химчистка'}, по заказу №${order.number}.`)}`;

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

  const next = NEXT[order.status];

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
        <p class="small muted">Оплата после чистки</p>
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
            <ChatPhoneIcon size={18} /> WhatsApp
          </a>
        </div>
        <hr class="rule" style="margin:14px 0" />
        <div class="kv">
          <div>{address}</div>
          <div class="muted">{`${formatVisitDate(order.date, 'ru')}, ${order.slot}`}</div>
        </div>
        <div class="actions">
          <a class="btn btn-ghost btn-small" href={`https://2gis.kz/search/${encodeURIComponent(address)}`} target="_blank" rel="noopener">
            <MapPin size={18} /> Открыть в 2ГИС
          </a>
        </div>
      </div>

      <div class="card" style="padding:0">
        {q.lines.map((l, i) => (
          <div class="line" key={i} style="grid-template-columns:minmax(0,1fr) auto">
            <div>
              <div class="line-title">{lineTitle(l, 'ru')}</div>
              <div class="line-meta">
                {[lineSize(l, 'ru'), l10n(l.tariffName, 'ru'), `${formatMoney(l.unitPrice)} за ед.`].join(', ')}
                {l.minChargeApplied ? ', минимум за вещь' : ''}
              </div>
              {l.extras.length > 0 && <div class="line-meta">{l.extras.map((x) => `${l10n(x.name, 'ru')} ${formatMoney(x.amount)}`).join('; ')}</div>}
            </div>
            <span class="line-price">{formatMoney(l.total)}</span>
          </div>
        ))}
        {q.options.map((o) => (
          <div class="order-extra" key={o.id}>
            <span>{l10n(o.name, 'ru')}</span>
            <span class="num">{formatMoney(o.amount)}</span>
          </div>
        ))}
        {q.city && q.city.amount !== 0 && (
          <div class="order-extra">
            <span>{`${l10n(q.city.name, 'ru')}, ${q.city.percent > 0 ? '+' : ''}${q.city.percent}%`}</span>
            <span class="num">{formatMoney(q.city.amount)}</span>
          </div>
        )}
        {q.minOrderApplied && (
          <div class="order-extra">
            <span>{`Минимальный заказ ${formatMoney(q.minOrder)}`}</span>
          </div>
        )}
      </div>

      {order.comment && (
        <div class="card">
          <h3>Комментарий клиента</h3>
          <p style="white-space:pre-wrap">{order.comment}</p>
        </div>
      )}

      {order.photos.length > 0 && (
        <div class="card">
          <h3>Фото</h3>
          <div class="photo-grid">
            {order.photos.map((p) => (
              <a key={p} href={`/api/admin/orders/${order.id}/photos/${p}`} target="_blank" rel="noopener">
                <img src={`/api/admin/orders/${order.id}/photos/${p}`} alt="Фото от клиента" loading="lazy" />
              </a>
            ))}
          </div>
        </div>
      )}

      <div class="card">
        <label class="field">
          <span class="label">Заметка для себя</span>
          <textarea
            class="textarea"
            value={note}
            placeholder="Например: перезвонить после 18:00, нужен экстрактор"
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
        {next.secondary && (
          <button type="button" class="btn btn-ghost" disabled={busy} onClick={() => void setStatus(next.secondary![0])}>
            {next.secondary[1]}
          </button>
        )}
        {next.primary && (
          <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void setStatus(next.primary![0])}>
            {next.primary[1]}
          </button>
        )}
      </div>
    </div>
  );
}
