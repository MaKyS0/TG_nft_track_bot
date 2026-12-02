import { Plus } from 'lucide-preact';
import type { Catalog } from '../../shared/catalog';
import { formatMoney } from '../../shared/format';
import { L10nIn, move, NumIn, newId, Remove, TextIn, Toggle, useMenuDraft } from './editor';

type DeliveryPart = Pick<Catalog, 'zones' | 'services' | 'delivery' | 'hours' | 'payments'>;

const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function check(p: DeliveryPart): string[] {
  const out: string[] = [];
  if (!p.delivery.enabled && !p.delivery.pickup) out.push('Включите доставку или самовывоз');
  if (p.delivery.enabled && !p.zones.some((z) => z.active)) out.push('Для доставки нужна хотя бы одна включённая зона');
  if (p.delivery.pickup && !p.delivery.pickupAddress.trim()) out.push('Укажите адрес самовывоза');
  p.zones.forEach((z, i) => !z.name.ru.trim() && out.push(`Зона №${i + 1}: нужно название`));
  p.services.forEach((s, i) => !s.name.ru.trim() && out.push(`Услуга №${i + 1}: нужно название`));
  if (p.delivery.deliveryMinutes < 10 || p.delivery.deliveryMinutes > 300) out.push('Время доставки: от 10 до 300 минут');
  if (p.delivery.pickupMinutes < 5 || p.delivery.pickupMinutes > 300) out.push('Время сборки самовывоза: от 5 до 300 минут');
  if (!TIME_RE.test(p.hours.open) || !TIME_RE.test(p.hours.close)) out.push('Часы работы: время в виде 10:00');
  if (!p.hours.days.some(Boolean)) out.push('Отметьте хотя бы один рабочий день');
  if (!p.payments.cash && !p.payments.card && !p.payments.kaspi) out.push('Нужен хотя бы один способ оплаты');
  if (p.payments.kaspi && !/^7\d{10}$/.test(p.payments.kaspiPhone)) out.push('Kaspi: номер из 11 цифр, начиная с 7');
  return out;
}

export function DeliveryEditor() {
  const { draft, up, dirty, messages, saveBar } = useMenuDraft<DeliveryPart>(
    (c) => ({ zones: c.zones, services: c.services, delivery: c.delivery, hours: c.hours, payments: c.payments }),
    check,
    'Сохранено. Клиенты видят новые условия.',
  );
  if (!draft) return <div class="col a-page">Загружаем…</div>;
  const p = draft;
  const roundClock = p.hours.open === p.hours.close;

  return (
    <div class="col a-page" style={dirty ? 'padding-bottom:160px' : undefined}>
      <h1>Доставка и оплата</h1>
      {messages}

      <section class="ed-section">
        <h2>Часы работы</h2>
        <p class="small muted">Вне этих часов заказ можно оформить только на время, когда вы открыты. Закрытие раньше открытия: работаете после полуночи.</p>
        <div class="ed-card">
          <div class="ed-row">
            <TextIn label="Открываемся" type="time" value={p.hours.open} onInput={(v) => up((x) => (x.hours.open = v))} />
            <TextIn label="Закрываемся" type="time" value={p.hours.close} onInput={(v) => up((x) => (x.hours.close = v))} />
          </div>
          {roundClock && <p class="small muted">Одинаковое время: работаете круглосуточно.</p>}
          <div class="ed-days" role="group" aria-label="Рабочие дни">
            {DAYS.map((d, i) => (
              <label key={d} class={`ed-day${p.hours.days[i] ? ' on' : ''}`}>
                <input type="checkbox" checked={p.hours.days[i]} onChange={(e) => up((x) => (x.hours.days[i] = (e.target as HTMLInputElement).checked))} />
                {d}
              </label>
            ))}
          </div>
        </div>
      </section>

      <section class="ed-section">
        <h2>Доставка</h2>
        <div class="ed-card">
          <Toggle label="Доставляем" checked={p.delivery.enabled} onChange={(v) => up((x) => (x.delivery.enabled = v))} />
          {p.delivery.enabled && (
            <NumIn label="Примерно везём, минут" unit="мин" value={p.delivery.deliveryMinutes} onChange={(v) => up((x) => (x.delivery.deliveryMinutes = v ?? 0))} />
          )}
        </div>
        {p.delivery.enabled && (
          <>
            <p class="small muted" style="margin-top:12px">
              Клиент выбирает зону при оформлении. Минимальная сумма и бесплатная доставка считаются по еде, без доставки и услуг.
            </p>
            {p.zones.map((z, i) => (
              <div class={`ed-card${z.active ? '' : ' off'}`} key={z.id}>
                <L10nIn label="Зона" value={z.name} onChange={(v) => up((x) => (x.zones[i].name = v))} />
                <div class="ed-row three">
                  <NumIn label="Доставка" value={z.price} onChange={(v) => up((x) => (x.zones[i].price = v ?? 0))} />
                  <NumIn label="Заказ от" value={z.minOrder || undefined} placeholder="любой" onChange={(v) => up((x) => (x.zones[i].minOrder = v ?? 0))} />
                  <NumIn label="Бесплатно от" value={z.freeFrom || undefined} placeholder="никогда" onChange={(v) => up((x) => (x.zones[i].freeFrom = v ?? 0))} />
                </div>
                <p class="tiny muted">
                  {z.price ? `Доставка ${formatMoney(z.price)}` : 'Доставка бесплатно'}
                  {z.minOrder ? `, заказ от ${formatMoney(z.minOrder)}` : ''}
                  {z.freeFrom && z.price ? `, бесплатно от ${formatMoney(z.freeFrom)}` : ''}
                </p>
                <div class="ed-foot">
                  <Toggle label="Принимаем заказы" checked={z.active} onChange={(v) => up((x) => (x.zones[i].active = v))} />
                  <span style="flex:1" />
                  <button type="button" class="link-btn" onClick={() => up((x) => move(x.zones, i, -1))}>
                    Выше
                  </button>
                  <Remove onClick={() => up((x) => x.zones.splice(i, 1))} />
                </div>
              </div>
            ))}
            <button type="button" class="btn btn-ghost btn-small" style="margin-top:10px" onClick={() => up((x) => x.zones.push({ id: newId('z'), name: { ru: '' }, price: 0, minOrder: 0, freeFrom: 0, active: true }))}>
              <Plus size={16} /> Добавить зону
            </button>
          </>
        )}
      </section>

      <section class="ed-section">
        <h2>Самовывоз</h2>
        <div class="ed-card">
          <Toggle label="Можно забрать самому" checked={p.delivery.pickup} onChange={(v) => up((x) => (x.delivery.pickup = v))} />
          {p.delivery.pickup && (
            <>
              <TextIn label="Адрес, где забирать" value={p.delivery.pickupAddress} placeholder="Алматы, пр. Абая, 10" onInput={(v) => up((x) => (x.delivery.pickupAddress = v))} />
              <NumIn label="Готовим к выдаче, минут" unit="мин" value={p.delivery.pickupMinutes} onChange={(v) => up((x) => (x.delivery.pickupMinutes = v ?? 0))} />
            </>
          )}
        </div>
      </section>

      <section class="ed-section">
        <h2>Услуги к заказу</h2>
        <p class="small muted">Клиент отмечает их при оформлении: приборы, упаковка, открытка. Цена 0: бесплатно.</p>
        {p.services.map((s, i) => (
          <div class={`ed-card${s.active ? '' : ' off'}`} key={s.id}>
            <L10nIn label="Услуга" value={s.name} onChange={(v) => up((x) => (x.services[i].name = v))} />
            <L10nIn label="Пояснение" value={s.description} long onChange={(v) => up((x) => (x.services[i].description = v))} />
            <NumIn label="Цена" value={s.price} onChange={(v) => up((x) => (x.services[i].price = v ?? 0))} />
            <div class="ed-foot">
              <Toggle label="Предлагаем" checked={s.active} onChange={(v) => up((x) => (x.services[i].active = v))} />
              <span style="flex:1" />
              <Remove onClick={() => up((x) => x.services.splice(i, 1))} />
            </div>
          </div>
        ))}
        <button type="button" class="btn btn-ghost btn-small" style="margin-top:10px" onClick={() => up((x) => x.services.push({ id: newId('s'), name: { ru: '' }, price: 0, active: true }))}>
          <Plus size={16} /> Добавить услугу
        </button>
      </section>

      <section class="ed-section">
        <h2>Оплата</h2>
        <div class="ed-card">
          <Toggle label="Наличными курьеру или на кассе" checked={p.payments.cash} onChange={(v) => up((x) => (x.payments.cash = v))} />
          <Toggle label="Картой при получении" checked={p.payments.card} onChange={(v) => up((x) => (x.payments.card = v))} />
          <Toggle label="Переводом на Kaspi" checked={p.payments.kaspi} onChange={(v) => up((x) => (x.payments.kaspi = v))} />
          {p.payments.kaspi && (
            <>
              <TextIn
                label="Номер Kaspi для перевода"
                type="tel"
                value={p.payments.kaspiPhone}
                placeholder="77001234567"
                onInput={(v) => up((x) => (x.payments.kaspiPhone = v.replace(/\D/g, '').slice(0, 11)))}
              />
              <TextIn label="Имя получателя, как в Kaspi" value={p.payments.kaspiName} placeholder="Айгерим С." onInput={(v) => up((x) => (x.payments.kaspiName = v))} />
              <p class="tiny muted">Клиент увидит номер и сумму на странице заказа. Отметку «Оплачен» ставите вы в карточке заказа.</p>
            </>
          )}
        </div>
      </section>
      {saveBar}
    </div>
  );
}
