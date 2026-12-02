import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, ExternalLink, ImagePlus, Plus } from 'lucide-preact';
import { useState } from 'preact/hooks';
import type { Catalog, Choice, Dish, L10n } from '../../shared/catalog';
import { BADGES, type Badge } from '../../shared/constants';
import { formatMoney } from '../../shared/format';
import { ApiError, api } from '../api';
import { L10nIn, move, NumIn, newId, Remove, TextIn, Toggle, useMenuDraft } from './editor';
import { onAuthError } from './state';

type MenuPart = Pick<Catalog, 'categories' | 'dishes'>;

const BADGE_LABEL: Record<Badge, string> = { hit: 'Хит', new: 'Новинка', spicy: 'Острое', vegan: 'Без мяса' };
const MAX_PHOTO = 440 * 1024;

/** Plain-language problems the server would reject anyway. */
function check(m: MenuPart): string[] {
  const out: string[] = [];
  const named = (v: L10n) => v.ru.trim().length > 0;
  m.categories.forEach((x, i) => !named(x.name) && out.push(`Раздел №${i + 1}: нужно название`));
  if (m.categories.length === 0) out.push('Нужен хотя бы один раздел');
  if (m.dishes.length === 0) out.push('Нужно хотя бы одно блюдо');
  for (const d of m.dishes) {
    const title = d.name.ru.trim() || 'без названия';
    if (!named(d.name)) out.push('Есть блюдо без названия');
    if (d.variants.length === 1) out.push(`«${title}»: вариантов нужно два и больше, или ни одного`);
    if (d.variants.some((v) => !named(v.name)) || d.addons.some((a) => !named(a.name))) out.push(`«${title}»: у варианта или добавки нет названия`);
  }
  return out;
}

/** A picked photo → WebP (or JPEG) at most 1000 px wide and under the server's size limit. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1000 / bitmap.width, 1000 / bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    let url = canvas.toDataURL('image/webp', quality);
    if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', quality);
    if ((url.length * 3) / 4 < MAX_PHOTO) return url;
  }
  throw new Error('too large');
}

function ChoicesIn({ title, hint, items, onChange, idPrefix }: { title: string; hint: string; items: Choice[]; onChange: (v: Choice[]) => void; idPrefix: string }) {
  return (
    <div class="ed-choices">
      <div class="ed-label">{title}</div>
      <p class="tiny muted">{hint}</p>
      {items.map((c, i) => (
        <div class="ed-choice" key={c.id}>
          <TextIn label="Название" value={c.name.ru} onInput={(ru) => onChange(items.map((x, j) => (j === i ? { ...x, name: { ...x.name, ru } } : x)))} />
          <TextIn label="На казахском" value={c.name.kk ?? ''} placeholder="как на русском" onInput={(kk) => onChange(items.map((x, j) => (j === i ? { ...x, name: { ...x.name, kk } } : x)))} />
          <NumIn label="Цена" value={c.price} onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, price: v ?? 0 } : x)))} />
          <button type="button" class="link-btn" onClick={() => onChange(items.filter((_, j) => j !== i))}>
            Убрать
          </button>
        </div>
      ))}
      <button type="button" class="btn btn-ghost btn-small" onClick={() => onChange([...items, { id: newId(idPrefix), name: { ru: '' }, price: 0 }])}>
        <Plus size={16} /> Добавить
      </button>
    </div>
  );
}

function PhotoIn({ dish, onChange }: { dish: Dish; onChange: (photo: string | null) => void }) {
  const [state, setState] = useState<string | null>(null);
  async function upload(file: File | undefined) {
    if (!file) return;
    setState('Загружаем фото…');
    try {
      const image = await shrink(file);
      const res = await api<{ url: string }>('POST', '/admin/images', { image });
      onChange(res.url);
      setState(null);
    } catch (e) {
      if (onAuthError(e)) return;
      setState(e instanceof ApiError && e.status === 429 ? 'Слишком много фото за час. Попробуйте позже.' : 'Не получилось. Подойдёт JPG, PNG или WebP, снятое на телефон.');
    }
  }
  return (
    <div class="ed-photo">
      {dish.photo ? <img src={dish.photo} alt={`Фото: ${dish.name.ru}`} /> : <div class="ed-photo-empty">нет фото</div>}
      <div class="stack" style="--gap:8px">
        <label class="btn btn-ghost btn-small" style="position:relative">
          <ImagePlus size={16} /> {dish.photo ? 'Заменить фото' : 'Загрузить фото'}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" style="position:absolute;inset:0;opacity:0" onChange={(e) => void upload((e.target as HTMLInputElement).files?.[0])} />
        </label>
        {dish.photo && (
          <button type="button" class="link-btn" onClick={() => onChange(null)}>
            Убрать фото
          </button>
        )}
        {state && <p class="small muted">{state}</p>}
      </div>
    </div>
  );
}

function DishEditor({ dish, categories, update, remove, moveBy }: { dish: Dish; categories: Catalog['categories']; update: (fn: (d: Dish) => void) => void; remove: () => void; moveBy: (dir: -1 | 1) => void }) {
  return (
    <div class="ed-dish-body">
      <PhotoIn dish={dish} onChange={(photo) => update((d) => (d.photo = photo))} />
      <L10nIn label="Название" value={dish.name} onChange={(v) => update((d) => (d.name = v))} />
      <L10nIn label="Состав, описание" value={dish.description} long onChange={(v) => update((d) => (d.description = v))} />
      <div class="ed-row">
        <NumIn label={dish.variants.length ? 'Цена (если без вариантов)' : 'Цена'} value={dish.price} onChange={(v) => update((d) => (d.price = v ?? 0))} />
        <TextIn label="Вес или объём" value={dish.weight} placeholder="350 г, 0,5 л, 30 см" onInput={(v) => update((d) => (d.weight = v))} />
      </div>
      <ChoicesIn title="Варианты (размер, вид)" hint="Клиент выбирает один. Цена варианта полная. Нужно два и больше, или ни одного." items={dish.variants} idPrefix="v" onChange={(v) => update((d) => (d.variants = v))} />
      <ChoicesIn title="Добавки" hint="Клиент отмечает сколько угодно, цена прибавляется к блюду." items={dish.addons} idPrefix="a" onChange={(v) => update((d) => (d.addons = v))} />
      <div>
        <div class="ed-label">Отметки</div>
        <div class="ed-badges">
          {BADGES.map((b) => (
            <Toggle key={b} label={BADGE_LABEL[b]} checked={dish.badges.includes(b)} onChange={(on) => update((d) => (d.badges = on ? [...d.badges, b] : d.badges.filter((x) => x !== b)))} />
          ))}
        </div>
      </div>
      <div class="ed-row">
        <label>
          <span class="ed-label">Раздел</span>
          <select class="select" value={dish.categoryId} onChange={(e) => update((d) => (d.categoryId = (e.target as HTMLSelectElement).value))}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name.ru || 'Новый раздел'}
              </option>
            ))}
          </select>
        </label>
        <Toggle label="Скрыть из меню" checked={dish.hidden} onChange={(v) => update((d) => (d.hidden = v))} />
      </div>
      <div class="ed-foot">
        <button type="button" class="btn btn-ghost btn-small" onClick={() => moveBy(-1)} aria-label="Выше">
          <ArrowUp size={16} />
        </button>
        <button type="button" class="btn btn-ghost btn-small" onClick={() => moveBy(1)} aria-label="Ниже">
          <ArrowDown size={16} />
        </button>
        <span style="flex:1" />
        <Remove onClick={() => confirm(`Удалить «${dish.name.ru || 'блюдо'}»?`) && remove()} />
      </div>
    </div>
  );
}

export function MenuEditor() {
  const { draft, up, dirty, messages, saveBar } = useMenuDraft<MenuPart>((c) => ({ categories: c.categories, dishes: c.dishes }), check, 'Меню сохранено.');
  const [open, setOpen] = useState<string | null>(null);
  if (!draft) return <div class="col a-page">Загружаем…</div>;
  const m = draft;

  const addDish = (categoryId: string) => {
    const id = newId('d');
    up((x) => x.dishes.push({ id, categoryId, name: { ru: '' }, photo: null, price: 0, weight: '', variants: [], addons: [], badges: [], available: true, hidden: false }));
    setOpen(id);
  };

  return (
    <div class="col a-page" style={dirty ? 'padding-bottom:160px' : undefined}>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
        <h1>Меню</h1>
        <a class="btn btn-ghost btn-small" href="/" target="_blank" rel="noopener">
          <ExternalLink size={16} /> Как видят клиенты
        </a>
      </div>
      <p class="small muted" style="margin-top:6px">
        Клиенты видят изменения сразу после сохранения. Закончилось блюдо: снимите «В наличии», оно останется в меню серым.
      </p>
      {messages}

      {m.categories.map((cat, ci) => {
        const dishes = m.dishes.map((d, di) => ({ d, di })).filter(({ d }) => d.categoryId === cat.id);
        return (
          <section class="ed-section" key={cat.id}>
            <div class="ed-card">
              <L10nIn label="Раздел" value={cat.name} onChange={(v) => up((x) => (x.categories[ci].name = v))} />
              <div class="ed-foot">
                <button type="button" class="btn btn-ghost btn-small" onClick={() => up((x) => move(x.categories, ci, -1))} aria-label="Раздел выше">
                  <ArrowUp size={16} />
                </button>
                <button type="button" class="btn btn-ghost btn-small" onClick={() => up((x) => move(x.categories, ci, 1))} aria-label="Раздел ниже">
                  <ArrowDown size={16} />
                </button>
                <span style="flex:1" />
                {dishes.length === 0 && <Remove label="Удалить раздел" onClick={() => up((x) => x.categories.splice(ci, 1))} />}
              </div>
            </div>

            {dishes.map(({ d, di }) => {
              const expanded = open === d.id;
              const price = d.variants.length ? `от ${formatMoney(Math.min(...d.variants.map((v) => v.price)))}` : formatMoney(d.price);
              return (
                <div class={`ed-dish${d.available ? '' : ' off'}${d.hidden ? ' hidden' : ''}`} key={d.id}>
                  <div class="ed-dish-row">
                    <button type="button" class="ed-dish-head" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : d.id)}>
                      {d.photo ? <img src={d.photo} alt="" width="56" height="42" loading="lazy" /> : <span class="ed-thumb" aria-hidden="true" />}
                      <span class="ed-dish-name">
                        {d.name.ru || 'Новое блюдо'}
                        <span class="small muted">
                          {price}
                          {d.hidden ? ', скрыто' : ''}
                        </span>
                      </span>
                      {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </button>
                    <Toggle label="В наличии" checked={d.available} onChange={(v) => up((x) => (x.dishes[di].available = v))} />
                  </div>
                  {expanded && (
                    <DishEditor
                      dish={d}
                      categories={m.categories}
                      update={(fn) => up((x) => fn(x.dishes[di]))}
                      remove={() => up((x) => x.dishes.splice(di, 1))}
                      moveBy={(dir) =>
                        up((x) => {
                          // Swap with the neighbour in the same section.
                          const same = x.dishes.map((y, i) => ({ y, i })).filter(({ y }) => y.categoryId === d.categoryId);
                          const pos = same.findIndex(({ i }) => i === di);
                          const other = same[pos + dir];
                          if (other) [x.dishes[di], x.dishes[other.i]] = [x.dishes[other.i], x.dishes[di]];
                        })
                      }
                    />
                  )}
                </div>
              );
            })}
            <button type="button" class="btn btn-ghost btn-small" style="margin-top:10px" onClick={() => addDish(cat.id)}>
              <Plus size={16} /> Блюдо в «{cat.name.ru || 'раздел'}»
            </button>
          </section>
        );
      })}

      <button type="button" class="btn btn-ghost" style="margin-top:24px" onClick={() => up((x) => x.categories.push({ id: newId('c'), name: { ru: '' } }))}>
        <Plus size={18} /> Добавить раздел
      </button>
      {saveBar}
    </div>
  );
}
