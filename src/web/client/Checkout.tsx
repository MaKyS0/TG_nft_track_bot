import { Camera, ChevronDown, ChevronLeft, X } from 'lucide-preact';
import { useRef, useState } from 'preact/hooks';
import { formatMoney, formatPhone, l10n, normalizePhone, toISODate } from '../../shared/format';
import { ApiError, api, isNetworkError } from '../api';
import { Field } from '../components/ui';
import { lang, t } from '../i18n';
import { OrderLines, TotalBar } from './Home';
import { loadCatalog } from './store';
import { activeCities, catalog, cityId, customer, items, lastOrder, newKey, options, pendingKey, photos, priced, privacyOpen, step } from './store';

const MAX_PHOTOS = 3;

/** Reads a picked image and re-encodes it as a JPEG of at most 1280 px, so it uploads quickly. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  let url = canvas.toDataURL('image/jpeg', 0.8);
  if (url.length > 1_100_000) url = canvas.toDataURL('image/jpeg', 0.6);
  return url;
}

function days(count: number) {
  const out: Date[] = [];
  const d = new Date();
  for (let i = 0; i < count; i++) out.push(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i));
  return out;
}

type Errors = Partial<Record<'name' | 'phone' | 'address' | 'date' | 'slot' | 'city' | 'consent', string>>;

const FIELD_FROM_SERVER: Record<string, keyof Errors> = {
  'customer.name': 'name',
  'customer.phone': 'phone',
  'customer.address': 'address',
  'customer.date': 'date',
  'customer.slot': 'slot',
  cityId: 'city',
  consent: 'consent',
};

export function Checkout() {
  const c = catalog.value;
  const L = lang.value;
  const { quote: q } = priced.value;
  const [errors, setErrors] = useState<Errors>({});
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [photoProblem, setPhotoProblem] = useState<string | null>(null);
  const honeypot = useRef<HTMLInputElement>(null);
  if (!c || !q) return null;

  const draft = customer.value;
  const set = (patch: Partial<typeof draft>) => {
    customer.value = { ...draft, ...patch };
  };
  const cities = activeCities.value;
  const dateFmt = new Intl.DateTimeFormat(L === 'kk' ? 'kk-KZ' : 'ru-RU', { weekday: 'short' });
  const monFmt = new Intl.DateTimeFormat(L === 'kk' ? 'kk-KZ' : 'ru-RU', { month: 'short' });
  const today = toISODate(new Date());

  function validate(): Errors {
    const e: Errors = {};
    if (!draft.name.trim()) e.name = t('required');
    if (!normalizePhone(draft.phone)) e.phone = t('phoneError');
    if (draft.address.trim().length < 3) e.address = t('required');
    if (!draft.date || draft.date < today) e.date = t('dateError');
    if (!draft.slot || !c?.timeSlots.includes(draft.slot)) e.slot = t('slotError');
    if (cities.length > 0 && !cityId.value) e.city = t('cityError');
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
    const clientKey = pendingKey.value ?? newKey();
    pendingKey.value = clientKey;
    setSending(true);
    try {
      const res = await api<{ number: number; total: number }>('POST', '/orders', {
        clientKey,
        lang: L,
        cityId: cityId.value,
        items: items.value.map(({ key: _key, ...rest }) => rest),
        options: options.value,
        customer: { ...draft, phone: normalizePhone(draft.phone) ?? draft.phone },
        photos: photos.value,
        consent: true,
        website: honeypot.current?.value ?? '',
      });
      lastOrder.value = res;
      items.value = [];
      options.value = [];
      photos.value = [];
      pendingKey.value = null;
      customer.value = { ...draft, date: '', slot: '', comment: '' };
      step.value = 'done';
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (isNetworkError(err)) setProblem(t('offline'));
      else if (err instanceof ApiError && err.status === 409) {
        await loadCatalog({ changed: t('pricesChanged'), removed: t('removedItems') });
        setProblem(t('catalogChanged'));
      } else if (err instanceof ApiError && err.status === 429) setProblem(t('rateLimited'));
      else if (err instanceof ApiError && err.body.error === 'photo_too_large') setProblem(t('photoTooLarge'));
      else if (err instanceof ApiError && err.body.fields?.length) {
        const mapped: Errors = {};
        for (const f of err.body.fields) {
          const key = FIELD_FROM_SERVER[f];
          if (key) mapped[key] = t(key === 'phone' ? 'phoneError' : key === 'date' ? 'dateError' : key === 'slot' ? 'slotError' : key === 'city' ? 'cityError' : 'required');
        }
        setErrors(mapped);
        setProblem(Object.keys(mapped).length ? null : t('serverError'));
      } else setProblem(t('serverError'));
    } finally {
      setSending(false);
    }
  }

  async function addPhotos(files: FileList | null) {
    setPhotoProblem(null);
    if (!files) return;
    for (const file of Array.from(files).slice(0, MAX_PHOTOS - photos.value.length)) {
      try {
        photos.value = [...photos.value, await shrink(file)];
      } catch {
        setPhotoProblem(t('photoFailed'));
      }
    }
  }

  const activeOptions = c.options.filter((o) => o.active);

  return (
    <div class="page with-bar">
      <div class="col narrow">
        <button type="button" class="back" onClick={() => (step.value = 'items')}>
          <ChevronLeft size={20} /> {t('back')}
        </button>
        <h1 style="margin-top:8px">{t('checkoutTitle')}</h1>

        <details class="summary">
          <summary>
            <span>{t('orderSummary', { items: t('itemsCount', { n: q.lines.length }), total: formatMoney(q.total, q.currency) })}</span>
            <ChevronDown size={18} />
          </summary>
          <OrderLines quote={q} editable={false} />
        </details>

        <form
          id="checkout"
          noValidate
          onSubmit={(ev) => {
            ev.preventDefault();
            void submit();
          }}
        >
          <section class="form-section stack" style="--gap:16px">
            <Field label={t('name')} htmlFor="f-name" error={errors.name}>
              <input id="f-name" class="input" autoComplete="name" value={draft.name} onInput={(e) => set({ name: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label={t('phone')} htmlFor="f-phone" error={errors.phone}>
              <input
                id="f-phone"
                class="input"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder={t('phonePlaceholder')}
                value={draft.phone}
                onInput={(e) => set({ phone: (e.target as HTMLInputElement).value })}
                onBlur={() => {
                  const n = normalizePhone(draft.phone);
                  if (n) set({ phone: formatPhone(n) });
                }}
              />
            </Field>
            {cities.length > 1 && (
              <Field label={t('city')} htmlFor="f-city" error={errors.city}>
                <select id="f-city" class="select" value={cityId.value ?? ''} onChange={(e) => (cityId.value = (e.target as HTMLSelectElement).value || null)}>
                  <option value="" disabled>
                    {t('chooseCity')}
                  </option>
                  {cities.map((x) => (
                    <option key={x.id} value={x.id}>
                      {l10n(x.name, L)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={t('address')} htmlFor="f-address" error={errors.address}>
              <input id="f-address" class="input" autoComplete="street-address" placeholder={t('addressPlaceholder')} value={draft.address} onInput={(e) => set({ address: (e.target as HTMLInputElement).value })} />
            </Field>
          </section>

          <section class="form-section">
            <h2>{t('when')}</h2>
            <div class="days" role="radiogroup" aria-label={t('when')} id="f-date" tabIndex={-1}>
              {days(14).map((d, i) => {
                const iso = toISODate(d);
                return (
                  <button key={iso} type="button" class="day" role="radio" aria-checked={draft.date === iso} onClick={() => set({ date: iso })}>
                    <span class="dow">{i === 0 ? t('today') : i === 1 ? t('tomorrow') : dateFmt.format(d)}</span>
                    <span class="dom">{d.getDate()}</span>
                    <span class="mon">{monFmt.format(d).replace('.', '')}</span>
                  </button>
                );
              })}
            </div>
            {errors.date && <div class="field-error">{errors.date}</div>}
            <div class="slots" role="radiogroup" aria-label={t('slot')} id="f-slot" tabIndex={-1}>
              {c.timeSlots.map((slot) => (
                <button key={slot} type="button" class="chip" role="radio" aria-checked={draft.slot === slot} onClick={() => set({ slot })}>
                  {slot}
                </button>
              ))}
            </div>
            {errors.slot && <div class="field-error">{errors.slot}</div>}
          </section>

          {activeOptions.length > 0 && (
            <section class="form-section">
              <h2>{t('conditions')}</h2>
              {activeOptions.map((o) => (
                <label class="check" key={o.id}>
                  <input
                    type="checkbox"
                    checked={options.value.includes(o.id)}
                    onChange={(e) => {
                      const on = (e.target as HTMLInputElement).checked;
                      options.value = on ? [...options.value, o.id] : options.value.filter((id) => id !== o.id);
                    }}
                  />
                  <span class="check-text">
                    {l10n(o.name, L)}
                    {o.description && <span class="tiny muted" style="display:block">{l10n(o.description, L)}</span>}
                  </span>
                  <span class="check-price small">{o.mode === 'percent' ? `+${o.value}%` : `+${formatMoney(o.value, c.currency)}`}</span>
                </label>
              ))}
            </section>
          )}

          <section class="form-section">
            <h2>{t('photos')}</h2>
            <p class="small muted" style="margin:-6px 0 12px">
              {t('photosHint')}
            </p>
            <div class="photos">
              {photos.value.map((p, i) => (
                <div class="photo" key={p.slice(-24)}>
                  <img src={p} alt="" />
                  <button type="button" aria-label={t('removePhoto')} onClick={() => (photos.value = photos.value.filter((_, j) => j !== i))}>
                    <X size={16} />
                  </button>
                </div>
              ))}
              {photos.value.length < MAX_PHOTOS && (
                <label class="photo-add" aria-label={t('addPhoto')}>
                  <Camera size={24} />
                  <input type="file" accept="image/*" multiple onChange={(e) => void addPhotos((e.target as HTMLInputElement).files)} />
                </label>
              )}
            </div>
            {photoProblem && <div class="field-error">{photoProblem}</div>}
          </section>

          <section class="form-section">
            <Field label={t('comment')} htmlFor="f-comment">
              <textarea id="f-comment" class="textarea" placeholder={t('commentPlaceholder')} value={draft.comment} onInput={(e) => set({ comment: (e.target as HTMLTextAreaElement).value })} />
            </Field>
            <div aria-hidden="true" class="visually-hidden">
              <input ref={honeypot} name="website" tabIndex={-1} autoComplete="off" />
            </div>
            <label class="check" style="margin-top:8px">
              <input id="f-consent" type="checkbox" checked={consent} onChange={(e) => setConsent((e.target as HTMLInputElement).checked)} />
              <span class="check-text small">
                {t('consent')}.{' '}
                <button type="button" class="link-btn" style="padding:0;font-weight:500" onClick={(e) => { e.preventDefault(); privacyOpen.value = true; }}>
                  {t('privacyMore')}
                </button>
              </span>
            </label>
            {errors.consent && <div class="field-error">{errors.consent}</div>}
          </section>

          {problem && (
            <div class="notice error" role="alert" style="margin-top:20px">
              {problem}
            </div>
          )}
        </form>
      </div>
      <TotalBar always>
        <button type="submit" form="checkout" class="btn btn-primary" disabled={sending}>
          {sending ? (
            <>
              <span class="spinner" aria-hidden="true" /> {t('sending')}
            </>
          ) : (
            t('submit')
          )}
        </button>
      </TotalBar>
    </div>
  );
}
