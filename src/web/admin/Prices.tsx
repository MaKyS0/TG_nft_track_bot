import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from 'lucide-preact';
import { useEffect, useState } from 'preact/hooks';
import type { Catalog, L10n } from '../../shared/catalog';
import { ICONS, type IconKey, type Unit } from '../../shared/constants';
import { ApiError, api } from '../api';
import { CategoryIcon } from '../icons';
import { config, onAuthError } from './state';

const UNIT_LABEL: Record<Unit, string> = { m2: 'за м² (длина × ширина)', seat: 'за посадочное место', piece: 'за штуку' };
const UNIT_SHORT: Record<Unit, string> = { m2: 'м²', seat: 'место', piece: 'шт.' };
const ICON_LABEL: Record<IconKey, string> = {
  carpet: 'Ковёр',
  sofa: 'Диван',
  corner_sofa: 'Угловой диван',
  armchair: 'Кресло',
  chair: 'Стул',
  mattress: 'Матрас',
  pillow: 'Подушка',
  curtain: 'Шторы',
  car: 'Автокресло',
  stroller: 'Коляска',
  other: 'Другое',
};

const newId = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 8)}`;

function TextIn({ label, value, onInput, placeholder }: { label: string; value: string; onInput: (v: string) => void; placeholder?: string }) {
  return (
    <label>
      <span class="ed-label">{label}</span>
      <input class="input" value={value} placeholder={placeholder} onInput={(e) => onInput((e.target as HTMLInputElement).value)} />
    </label>
  );
}

function L10nIn({ label, value, onChange }: { label: string; value: L10n | undefined; onChange: (v: L10n) => void }) {
  const v = value ?? { ru: '' };
  return (
    <div class="ed-row">
      <TextIn label={label} value={v.ru} onInput={(ru) => onChange({ ...v, ru })} />
      <TextIn label={`${label} на казахском`} value={v.kk ?? ''} placeholder="как на русском" onInput={(kk) => onChange({ ...v, kk })} />
    </div>
  );
}

/** Whole tenge; empty means "no value" (for tariff prices: not offered in that tariff). */
function NumIn({ label, value, onChange, unit = '₸', placeholder }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void; unit?: string; placeholder?: string }) {
  return (
    <label>
      <span class="ed-label">{label}</span>
      <span class="price-input" style="display:block">
        <input
          class="input"
          inputMode="numeric"
          value={value ?? ''}
          placeholder={placeholder}
          onInput={(e) => {
            const raw = (e.target as HTMLInputElement).value.replace(/[^\d-]/g, '');
            onChange(raw === '' || raw === '-' ? undefined : Number(raw));
          }}
        />
        <span class="unit">{unit}</span>
      </span>
    </label>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label class="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      {label}
    </label>
  );
}

function Remove({ onClick, label = 'Удалить' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" class="btn btn-danger btn-small" onClick={onClick}>
      <Trash2 size={16} /> {label}
    </button>
  );
}

/** Plain-language problems the server would reject anyway. */
function check(c: Catalog): string[] {
  const out: string[] = [];
  const named = (v: L10n) => v.ru.trim().length > 0;
  c.categories.forEach((x, i) => !named(x.name) && out.push(`Категория №${i + 1}: нужно название`));
  c.tariffs.forEach((x, i) => !named(x.name) && out.push(`Тариф №${i + 1}: нужно название`));
  for (const s of c.services) {
    const where = c.categories.find((x) => x.id === s.categoryId)?.name.ru ?? '';
    if (!named(s.name)) out.push(`В категории «${where}» есть услуга без названия`);
    if (Object.keys(s.prices).length === 0) out.push(`Услуга «${s.name.ru || 'без названия'}»: укажите цену хотя бы в одном тарифе`);
    if (Object.values(s.prices).some((p) => p < 0)) out.push(`Услуга «${s.name.ru}»: цена не может быть меньше нуля`);
  }
  c.extras.forEach((x) => !named(x.name) && out.push('Есть доп. услуга без названия'));
  c.options.forEach((x) => !named(x.name) && out.push('Есть условие заказа без названия'));
  c.cities.forEach((x) => !named(x.name) && out.push('Есть город без названия'));
  if (c.timeSlots.filter((s) => s.trim()).length === 0) out.push('Нужно хотя бы одно время визита');
  return out;
}

function move<T>(list: T[], i: number, dir: -1 | 1) {
  const j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
}

export function Prices() {
  const cfg = config.value;
  const [draft, setDraft] = useState<Catalog | null>(null);
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (cfg && !draft) setDraft(structuredClone(cfg.catalog));
  }, [cfg]);

  if (!cfg || !draft) return <div class="col a-page">Загружаем…</div>;
  const c = draft;
  const dirty = JSON.stringify(c) !== JSON.stringify(cfg.catalog);
  const up = (fn: (x: Catalog) => void) => {
    setSaved(false);
    setDraft((prev) => {
      const next = structuredClone(prev as Catalog);
      fn(next);
      return next;
    });
  };

  async function save() {
    const cleaned: Catalog = { ...c, timeSlots: c.timeSlots.map((s) => s.trim()).filter(Boolean) };
    const local = check(cleaned);
    setProblems(local);
    if (local.length > 0) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSaving(true);
    try {
      const res = await api<{ catalog: Catalog }>('PUT', '/admin/catalog', cleaned);
      if (cfg) config.value = { ...cfg, catalog: res.catalog };
      setDraft(structuredClone(res.catalog));
      setSaved(true);
    } catch (e) {
      if (onAuthError(e)) return;
      const issues = e instanceof ApiError ? ((e.body.issues as { path: string; message: string }[] | undefined) ?? []) : [];
      setProblems(issues.length ? issues.map((i) => `${i.path}: ${i.message}`) : ['Не удалось сохранить. Проверьте интернет и попробуйте ещё раз.']);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div class="col a-page" style={dirty ? 'padding-bottom:160px' : undefined}>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
        <h1>Цены</h1>
        <a class="btn btn-ghost btn-small" href="/" target="_blank" rel="noopener">
          <ExternalLink size={16} /> Калькулятор
        </a>
      </div>
      <p class="small muted" style="margin-top:6px">
        Изменения увидят клиенты сразу после сохранения. Заказы, которые уже пришли, остаются по старым ценам.
      </p>
      {problems.length > 0 && (
        <div class="notice error" role="alert" style="margin-top:14px">
          {problems.map((p) => (
            <div key={p}>{p}</div>
          ))}
        </div>
      )}
      {saved && !dirty && (
        <div class="notice ok" role="status" style="margin-top:14px">
          Цены сохранены.
        </div>
      )}

      {c.categories.map((cat, ci) => {
        const services = c.services.map((s, si) => ({ s, si })).filter(({ s }) => s.categoryId === cat.id);
        return (
          <section class="ed-section" key={cat.id}>
            <div class="head">
              <h2 style="display:flex;align-items:center;gap:10px">
                <CategoryIcon icon={cat.icon} class="" />
                {cat.name.ru || 'Новая категория'}
              </h2>
            </div>
            <div class="ed-card">
              <L10nIn label="Категория" value={cat.name} onChange={(v) => up((x) => (x.categories[ci].name = v))} />
              <div class="ed-foot">
                <label style="flex:1;min-width:180px">
                  <span class="ed-label">Значок</span>
                  <select class="select" value={cat.icon} onChange={(e) => up((x) => (x.categories[ci].icon = (e.target as HTMLSelectElement).value as IconKey))}>
                    {ICONS.map((icon) => (
                      <option key={icon} value={icon}>
                        {ICON_LABEL[icon]}
                      </option>
                    ))}
                  </select>
                </label>
                <span style="display:flex;gap:6px;align-self:flex-end">
                  <button type="button" class="icon-btn" aria-label="Категорию выше" disabled={ci === 0} onClick={() => up((x) => move(x.categories, ci, -1))}>
                    <ArrowUp size={18} />
                  </button>
                  <button type="button" class="icon-btn" aria-label="Категорию ниже" disabled={ci === c.categories.length - 1} onClick={() => up((x) => move(x.categories, ci, 1))}>
                    <ArrowDown size={18} />
                  </button>
                  {services.length === 0 && c.categories.length > 1 && <Remove onClick={() => up((x) => x.categories.splice(ci, 1))} />}
                </span>
              </div>
            </div>

            {services.map(({ s, si }) => (
              <div class={`ed-card${s.active ? '' : ' off'}`} key={s.id}>
                <L10nIn label="Услуга" value={s.name} onChange={(v) => up((x) => (x.services[si].name = v))} />
                <div class="ed-row">
                  <label>
                    <span class="ed-label">Считаем</span>
                    <select class="select" value={s.unit} onChange={(e) => up((x) => (x.services[si].unit = (e.target as HTMLSelectElement).value as Unit))}>
                      {(Object.keys(UNIT_LABEL) as Unit[]).map((u) => (
                        <option key={u} value={u}>
                          {UNIT_LABEL[u]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <NumIn label="Минимум за вещь" value={s.minCharge || undefined} placeholder="нет" onChange={(v) => up((x) => (x.services[si].minCharge = Math.max(0, v ?? 0)))} />
                </div>
                <div class="ed-label" style="margin-top:10px">{`Цена за ${UNIT_SHORT[s.unit]}. Пусто: услуги нет в этом тарифе`}</div>
                <div class="ed-row">
                  {c.tariffs.map((tariff) => (
                    <NumIn
                      key={tariff.id}
                      label={tariff.name.ru || 'Тариф'}
                      value={s.prices[tariff.id]}
                      placeholder="нет"
                      onChange={(v) =>
                        up((x) => {
                          if (v === undefined) delete x.services[si].prices[tariff.id];
                          else x.services[si].prices[tariff.id] = Math.max(0, v);
                        })
                      }
                    />
                  ))}
                </div>
                <details style="margin-top:10px">
                  <summary class="small muted" style="cursor:pointer">Пояснение для клиента</summary>
                  <div style="margin-top:8px">
                    <L10nIn label="Пояснение" value={s.description} onChange={(v) => up((x) => (x.services[si].description = v))} />
                  </div>
                </details>
                <div class="ed-foot">
                  <Toggle checked={s.active} label="Видна клиентам" onChange={(v) => up((x) => (x.services[si].active = v))} />
                  <Remove onClick={() => confirm(`Удалить «${s.name.ru}»?`) && up((x) => x.services.splice(si, 1))} />
                </div>
              </div>
            ))}
            <button
              type="button"
              class="btn btn-ghost btn-small"
              style="margin-top:8px"
              onClick={() =>
                up((x) =>
                  x.services.push({ id: newId('s'), categoryId: cat.id, name: { ru: '' }, unit: services[0]?.s.unit ?? 'piece', prices: { [x.tariffs[0].id]: 0 }, minCharge: 0, active: true }),
                )
              }
            >
              <Plus size={16} /> Услуга в «{cat.name.ru || 'категории'}»
            </button>
          </section>
        );
      })}
      <div style="margin-top:12px">
        <button type="button" class="btn btn-ghost btn-small" onClick={() => up((x) => x.categories.push({ id: newId('c'), name: { ru: '' }, icon: 'other' }))}>
          <Plus size={16} /> Категория
        </button>
      </div>

      <section class="ed-section">
        <div class="head">
          <h2>Тарифы</h2>
          <span class="tiny muted">до 6</span>
        </div>
        {c.tariffs.map((tariff, i) => (
          <div class="ed-card" key={tariff.id}>
            <L10nIn label="Название" value={tariff.name} onChange={(v) => up((x) => (x.tariffs[i].name = v))} />
            <div style="margin-top:8px">
              <L10nIn label="Что входит" value={tariff.description} onChange={(v) => up((x) => (x.tariffs[i].description = v))} />
            </div>
            <div class="ed-foot">
              <span style="display:flex;gap:6px">
                <button type="button" class="icon-btn" aria-label="Выше" disabled={i === 0} onClick={() => up((x) => move(x.tariffs, i, -1))}>
                  <ArrowUp size={18} />
                </button>
                <button type="button" class="icon-btn" aria-label="Ниже" disabled={i === c.tariffs.length - 1} onClick={() => up((x) => move(x.tariffs, i, 1))}>
                  <ArrowDown size={18} />
                </button>
              </span>
              {c.tariffs.length > 1 && (
                <Remove
                  onClick={() => {
                    if (!confirm(`Удалить тариф «${tariff.name.ru}»? Цены этого тарифа у всех услуг тоже удалятся.`)) return;
                    up((x) => {
                      x.tariffs.splice(i, 1);
                      for (const s of x.services) delete s.prices[tariff.id];
                    });
                  }}
                />
              )}
            </div>
          </div>
        ))}
        {c.tariffs.length < 6 && (
          <button type="button" class="btn btn-ghost btn-small" style="margin-top:8px" onClick={() => up((x) => x.tariffs.push({ id: newId('t'), name: { ru: '' } }))}>
            <Plus size={16} /> Тариф
          </button>
        )}
      </section>

      <section class="ed-section">
        <div class="head">
          <h2>Дополнительные услуги</h2>
        </div>
        {c.extras.map((x0, i) => (
          <div class={`ed-card${x0.active ? '' : ' off'}`} key={x0.id}>
            <L10nIn label="Название" value={x0.name} onChange={(v) => up((x) => (x.extras[i].name = v))} />
            <div class="ed-row">
              <label>
                <span class="ed-label">Цена</span>
                <select class="select" value={x0.mode} onChange={(e) => up((x) => (x.extras[i].mode = (e.target as HTMLSelectElement).value as 'perUnit' | 'perItem'))}>
                  <option value="perUnit">за м², место или штуку</option>
                  <option value="perItem">за вещь</option>
                </select>
              </label>
              <NumIn label="Сумма" value={x0.price} onChange={(v) => up((x) => (x.extras[i].price = Math.max(0, v ?? 0)))} />
            </div>
            <div class="ed-label" style="margin-top:10px">Где предлагать (ничего не выбрано: везде)</div>
            <div class="mini-chips">
              {c.categories.map((cat) => {
                const on = x0.categoryIds.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      up((x) => {
                        const ids = x.extras[i].categoryIds;
                        x.extras[i].categoryIds = on ? ids.filter((id) => id !== cat.id) : [...ids, cat.id];
                      })
                    }
                  >
                    {cat.name.ru}
                  </button>
                );
              })}
            </div>
            <div class="ed-foot">
              <Toggle checked={x0.active} label="Предлагать" onChange={(v) => up((x) => (x.extras[i].active = v))} />
              <Remove onClick={() => up((x) => x.extras.splice(i, 1))} />
            </div>
          </div>
        ))}
        <button type="button" class="btn btn-ghost btn-small" style="margin-top:8px" onClick={() => up((x) => x.extras.push({ id: newId('e'), name: { ru: '' }, mode: 'perItem', price: 0, categoryIds: [], active: true }))}>
          <Plus size={16} /> Доп. услуга
        </button>
      </section>

      <section class="ed-section">
        <div class="head">
          <h2>Условия заказа</h2>
        </div>
        <p class="small muted" style="margin:-4px 0 6px">Клиент отмечает их при оформлении: срочность, выезд за город, доставка.</p>
        {c.options.map((o, i) => (
          <div class={`ed-card${o.active ? '' : ' off'}`} key={o.id}>
            <L10nIn label="Название" value={o.name} onChange={(v) => up((x) => (x.options[i].name = v))} />
            <div class="ed-row">
              <label>
                <span class="ed-label">Как считать</span>
                <select class="select" value={o.mode} onChange={(e) => up((x) => (x.options[i].mode = (e.target as HTMLSelectElement).value as 'fixed' | 'percent'))}>
                  <option value="fixed">сумма в тенге</option>
                  <option value="percent">процент от заказа</option>
                </select>
              </label>
              <NumIn label={o.mode === 'percent' ? 'Процент' : 'Сумма'} unit={o.mode === 'percent' ? '%' : '₸'} value={o.value} onChange={(v) => up((x) => (x.options[i].value = Math.max(0, v ?? 0)))} />
            </div>
            <div class="ed-foot">
              <Toggle checked={o.active} label="Предлагать" onChange={(v) => up((x) => (x.options[i].active = v))} />
              <Remove onClick={() => up((x) => x.options.splice(i, 1))} />
            </div>
          </div>
        ))}
        <button type="button" class="btn btn-ghost btn-small" style="margin-top:8px" onClick={() => up((x) => x.options.push({ id: newId('o'), name: { ru: '' }, mode: 'fixed', value: 0, active: true }))}>
          <Plus size={16} /> Условие
        </button>
      </section>

      <section class="ed-section">
        <div class="head">
          <h2>Города</h2>
        </div>
        <p class="small muted" style="margin:-4px 0 6px">Наценка или скидка в процентах ко всему заказу. Если городов нет, клиент город не выбирает.</p>
        {c.cities.map((city, i) => (
          <div class={`ed-card${city.active ? '' : ' off'}`} key={city.id}>
            <div class="ed-row">
              <TextIn label="Город" value={city.name.ru} onInput={(v) => up((x) => (x.cities[i].name = { ...x.cities[i].name, ru: v }))} />
              <TextIn label="На казахском" value={city.name.kk ?? ''} placeholder="как на русском" onInput={(v) => up((x) => (x.cities[i].name = { ...x.cities[i].name, kk: v }))} />
              <NumIn label="Наценка" unit="%" value={city.markupPercent} onChange={(v) => up((x) => (x.cities[i].markupPercent = Math.max(-50, Math.min(200, v ?? 0))))} />
            </div>
            <div class="ed-foot">
              <Toggle checked={city.active} label="Работаем" onChange={(v) => up((x) => (x.cities[i].active = v))} />
              <Remove onClick={() => up((x) => x.cities.splice(i, 1))} />
            </div>
          </div>
        ))}
        <button type="button" class="btn btn-ghost btn-small" style="margin-top:8px" onClick={() => up((x) => x.cities.push({ id: newId('city'), name: { ru: '' }, markupPercent: 0, active: true }))}>
          <Plus size={16} /> Город
        </button>
      </section>

      <section class="ed-section">
        <div class="head">
          <h2>Время визита и минимум</h2>
        </div>
        <div class="ed-card">
          <div class="ed-label">Окна, которые видит клиент</div>
          <div class="ed-row">
            {c.timeSlots.map((slot, i) => (
              <span key={i} style="display:flex;gap:6px">
                <input class="input" value={slot} aria-label={`Окно ${i + 1}`} onInput={(e) => up((x) => (x.timeSlots[i] = (e.target as HTMLInputElement).value))} />
                <button type="button" class="icon-btn" aria-label="Удалить окно" onClick={() => up((x) => x.timeSlots.splice(i, 1))}>
                  <Trash2 size={16} />
                </button>
              </span>
            ))}
          </div>
          {c.timeSlots.length < 12 && (
            <button type="button" class="btn btn-ghost btn-small" style="margin-top:8px" onClick={() => up((x) => x.timeSlots.push(''))}>
              <Plus size={16} /> Окно
            </button>
          )}
          <hr class="rule" style="margin:14px 0" />
          <div style="max-width:260px">
            <NumIn label="Минимальная сумма заказа" value={c.minOrder} onChange={(v) => up((x) => (x.minOrder = Math.max(0, v ?? 0)))} />
          </div>
        </div>
      </section>

      {dirty && (
        <div class="save-bar">
          <div class="col">
            <span class="msg">Изменения не сохранены</span>
            <button
              type="button"
              class="btn btn-ghost btn-small"
              onClick={() => {
                setDraft(structuredClone(cfg.catalog));
                setProblems([]);
              }}
            >
              Отменить
            </button>
            <button type="button" class="btn btn-primary btn-small" disabled={saving} onClick={() => void save()}>
              {saving ? 'Сохраняем…' : 'Сохранить'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
