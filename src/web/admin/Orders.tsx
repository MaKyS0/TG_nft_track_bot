import { useEffect } from 'preact/hooks';
import { lineSummary, whenLabel } from '../../shared/describe';
import { formatMoney, pluralRu } from '../../shared/format';
import { counts, filter, fresh, loadOrders, orders, STATUS_TABS, stats } from './state';

const dayFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

export function createdLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const time = timeFmt.format(d);
  if (d.toDateString() === today.toDateString()) return `сегодня в ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `вчера в ${time}`;
  return `${dayFmt.format(d)} в ${time}`;
}

function Stat({ title, count, sum }: { title: string; count: number; sum: number }) {
  return (
    <div class="stat">
      <div class="k">{title}</div>
      <div class="v">{formatMoney(sum)}</div>
      <div class="s">{`${count} ${pluralRu(count, ['заказ', 'заказа', 'заказов'])}`}</div>
    </div>
  );
}

export function Orders() {
  useEffect(() => {
    void loadOrders();
    const timer = setInterval(() => document.visibilityState === 'visible' && void loadOrders(), 20_000);
    const onVisible = () => document.visibilityState === 'visible' && void loadOrders();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const s = stats.value;
  return (
    <div class="col a-page">
      <h1>Заказы</h1>
      {s && (
        <div class="stats">
          <Stat title="Сегодня" {...s.today} />
          <Stat title="7 дней" {...s.week} />
          <Stat title="30 дней" {...s.month} />
        </div>
      )}
      <div class="tabs" role="group" aria-label="Статус">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            aria-pressed={filter.value === tab.value}
            onClick={() => {
              filter.value = tab.value;
              void loadOrders();
            }}
          >
            {tab.label}
            {tab.value !== 'all' && <span class="count">{counts.value[tab.value]}</span>}
          </button>
        ))}
      </div>
      {orders.value.length === 0 ? (
        <div class="empty">
          {filter.value === 'new' ? 'Новых заказов нет. Когда клиент оформит заказ, он появится здесь, а на телефон придёт уведомление.' : 'Здесь пока пусто.'}
        </div>
      ) : (
        <div class="o-list">
          {orders.value.map((o) => (
            <a key={o.id} href={`#/order/${o.id}`} class={`o-row s-${o.status}${fresh.value.has(o.id) ? ' fresh' : ''}`}>
              <div class="r1">
                <span class="no">№{o.number}</span>
                <span class="when">{createdLabel(o.createdAt)}</span>
              </div>
              <div class="who">{o.customerName}</div>
              <div class="what">{o.lines.map((l) => lineSummary(l, 'ru')).join('; ')}</div>
              <div class="r4">
                <span class={o.when ? '' : 'asap'}>
                  {o.fulfilment === 'delivery' ? `Доставка${o.zone ? `, ${o.zone}` : ''}` : 'Самовывоз'}, {whenLabel(o.when, new Date(), 'ru')}
                </span>
                <span class="sum">
                  {formatMoney(o.total)}
                  {o.paid && <span class="paid-mark"> оплачен</span>}
                </span>
              </div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
