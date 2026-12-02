import { Phone } from 'lucide-preact';
import { useEffect, useState } from 'preact/hooks';
import { lineSize, lineTitle } from '../../shared/describe';
import { formatMoney, formatPhone, type Lang, l10n } from '../../shared/format';
import type { Quote } from '../../shared/pricing';
import { startingPrice } from '../../shared/pricing';
import { CarpetPlan } from '../components/Plan';
import { CategoryIcon } from '../icons';
import { lang, setLang, t } from '../i18n';
import { newItem } from './cart';
import { activeCities, catalog, cityId, company, editor, items, newKey, notice, priced, step } from './store';

export function Header() {
  const co = company.value;
  const L = lang.value;
  if (!co) return null;
  const logo = co.logoVersion ? `/api/asset/logo?v=${co.logoVersion}` : null;
  return (
    <header class="top col">
      <div class="brand">
        {logo ? <img class="brand-logo" src={logo} alt="" /> : <div class="brand-mark" aria-hidden="true">{co.name.charAt(0)}</div>}
        <div class="brand-name">{co.name}</div>
      </div>
      <div class="lang" role="group" aria-label="Язык / Тіл">
        {(['ru', 'kk'] as Lang[]).map((l) => (
          <button key={l} type="button" aria-pressed={L === l} onClick={() => setLang(l)} lang={l}>
            {l === 'ru' ? 'RU' : 'KZ'}
          </button>
        ))}
      </div>
      {co.phone && (
        <a class="icon-btn" href={`tel:+${co.phone}`} aria-label={`${t('call')} ${formatPhone(co.phone)}`}>
          <Phone size={20} />
        </a>
      )}
    </header>
  );
}

function CityPicker() {
  const cities = activeCities.value;
  const L = lang.value;
  if (cities.length < 2) return null;
  return (
    <div class="city-row">
      <label class="small muted" htmlFor="city">
        {t('city')}
      </label>
      <select
        id="city"
        class="select"
        value={cityId.value ?? ''}
        onChange={(e) => {
          cityId.value = (e.target as HTMLSelectElement).value || null;
        }}
      >
        <option value="" disabled>
          {t('chooseCity')}
        </option>
        {cities.map((c) => (
          <option key={c.id} value={c.id}>
            {l10n(c.name, L)}
          </option>
        ))}
      </select>
    </div>
  );
}

function Tiles() {
  const c = catalog.value;
  const L = lang.value;
  if (!c) return null;
  const categories = c.categories.filter((cat) => c.services.some((s) => s.active && s.categoryId === cat.id));
  // The first category measured in square metres gets the wide tile with the size drawing.
  const featured = categories.find((cat) => c.services.some((s) => s.active && s.categoryId === cat.id && s.unit === 'm2'))?.id;
  return (
    <div class="tiles">
      {categories.map((cat) => {
        const from = startingPrice(c, cat.id);
        const open = () => {
          const draft = newItem(c, cat.id, newKey());
          if (draft) editor.value = { categoryId: cat.id, draft, editing: null };
        };
        const price = from && t('fromPrice', { price: formatMoney(from.price, c.currency), unit: t(`unitFor_${from.unit}` as 'unitFor_m2') });
        if (cat.id === featured) {
          return (
            <button key={cat.id} type="button" class="tile tile-feature" onClick={open}>
              <span class="tile-text">
                <span class="tile-name">{l10n(cat.name, L)}</span>
                {price && <span class="tile-price">{price}</span>}
                <span class="tile-cta">{t('measureCta')}</span>
              </span>
              <span class="tile-plan" aria-hidden="true">
                <CarpetPlan length={3} width={2} />
              </span>
            </button>
          );
        }
        return (
          <button key={cat.id} type="button" class="tile" onClick={open}>
            <CategoryIcon icon={cat.icon} class="tile-icon" />
            <span class="tile-name">{l10n(cat.name, L)}</span>
            {price && <span class="tile-price">{price}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function OrderLines({ quote: q, editable }: { quote: Quote; editable: boolean }) {
  const c = catalog.value;
  const L = lang.value;
  if (!c) return null;
  return (
    <>
      {q.lines.map((line, i) => {
        const item = items.value[i];
        const icon = c.categories.find((x) => x.id === line.categoryId)?.icon ?? 'other';
        const meta = [lineSize(line, L), l10n(line.tariffName, L), ...line.extras.map((x) => l10n(x.name, L).toLocaleLowerCase())].join(', ');
        const body = (
          <>
            <div class="line-title">{lineTitle(line, L)}</div>
            <div class="line-meta">{meta}</div>
          </>
        );
        return (
          <div class="line" key={item?.key ?? i}>
            <div class="line-icon">
              <CategoryIcon icon={icon} />
            </div>
            {editable && item ? (
              <button type="button" class="line-main" onClick={() => (editor.value = { categoryId: line.categoryId, draft: { ...item }, editing: item.key })} aria-label={`${t('edit')}: ${lineTitle(line, L)}`}>
                {body}
              </button>
            ) : (
              <div class="line-main">{body}</div>
            )}
            <div class="line-side">
              <span class="line-price">{formatMoney(line.total, q.currency)}</span>
              {editable && item && (
                <button type="button" class="line-remove" onClick={() => (items.value = items.value.filter((x) => x.key !== item.key))}>
                  {t('remove')}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {q.options.map((o) => (
        <div class="order-extra" key={o.id}>
          <span>{l10n(o.name, L)}</span>
          <span class="num">{formatMoney(o.amount, q.currency)}</span>
        </div>
      ))}
      {q.city && q.city.amount !== 0 && (
        <div class="order-extra">
          <span>{`${l10n(q.city.name, L)}, ${q.city.percent > 0 ? '+' : ''}${q.city.percent}%`}</span>
          <span class="num">{formatMoney(q.city.amount, q.currency)}</span>
        </div>
      )}
      {q.minOrderApplied && (
        <div class="order-extra">
          <span>{t('minOrderNote', { amount: formatMoney(q.minOrder, q.currency) })}</span>
        </div>
      )}
    </>
  );
}

function OrderPanel() {
  const { quote: q } = priced.value;
  return (
    <section class="order" aria-label={t('yourOrder')}>
      <div class="order-head">
        <h2>{t('yourOrder')}</h2>
        {q && <span class="small muted">{t('itemsCount', { n: q.lines.length })}</span>}
      </div>
      {q ? <OrderLines quote={q} editable /> : <p class="order-empty">{t('heroLead')}</p>}
      {q && (
        <div class="aside-total">
          <div>
            <div class="tiny muted">{t('total')}</div>
            <div class="amount">{formatMoney(q.total, q.currency)}</div>
          </div>
          <button type="button" class="btn btn-primary" onClick={goCheckout}>
            {t('checkout')}
          </button>
        </div>
      )}
    </section>
  );
}

function goCheckout() {
  step.value = 'checkout';
  window.scrollTo({ top: 0 });
}

export function TotalBar({ children, always }: { children?: preact.ComponentChildren; always?: boolean }) {
  const { quote: q } = priced.value;
  if (!q) return null;
  return (
    <div class={`bar${always ? ' always' : ''}`}>
      <div class="col bar-inner">
        <div class="bar-total">
          <div class="label">{q.minOrderApplied ? t('minOrderNote', { amount: formatMoney(q.minOrder, q.currency) }) : t('total')}</div>
          <div class="amount" aria-live="polite">
            {formatMoney(q.total, q.currency)}
          </div>
        </div>
        {children ?? (
          <button type="button" class="btn btn-primary" onClick={goCheckout}>
            {t('checkout')}
          </button>
        )}
      </div>
    </div>
  );
}

type InstallEvent = Event & { prompt: () => Promise<void> };

function useInstallPrompt() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      setEvt(e as InstallEvent);
    };
    window.addEventListener('beforeinstallprompt', on);
    return () => window.removeEventListener('beforeinstallprompt', on);
  }, []);
  return evt;
}

export function Home({ onPrivacy }: { onPrivacy: () => void }) {
  const install = useInstallPrompt();
  const hasItems = items.value.length > 0;
  const co = company.value;
  return (
    <div class="page">
      <Header />
      <div class="col">
        <section class="intro">
          <h1>{t('heroTitle')}</h1>
          <p class="lead">{(co && l10n(co.tagline, lang.value)) || t('heroLead')}</p>
          <CityPicker />
        </section>
        {notice.value && (
          <div class="notice" role="status" style="margin-top:16px">
            {notice.value}
          </div>
        )}
        <div class={`layout${hasItems ? ' has-items' : ''}`}>
          <aside class={`aside${hasItems ? '' : ' aside-empty'}`}>
            <OrderPanel />
          </aside>
          <div class="main">
            <section class="section">
              <div class="section-head">
                <h2>{hasItems ? t('addMore') : t('whatToClean')}</h2>
              </div>
              <Tiles />
            </section>
            <h2 class="section" style="margin-bottom:-18px">
              {t('howTitle')}
            </h2>
            <ol class="how">
              <li>{t('how1')}</li>
              <li>{t('how2')}</li>
              <li>{t('how3')}</li>
            </ol>
            <footer class="foot">
              {co && l10n(co.hours, lang.value) && <span>{l10n(co.hours, lang.value)}</span>}
              {co?.phone && (
                <a href={`tel:+${co.phone}`} style="color:inherit">
                  {formatPhone(co.phone)}
                </a>
              )}
              <button type="button" class="link-btn" style="color:inherit;font-weight:500" onClick={onPrivacy}>
                {t('privacyLink')}
              </button>
              {install && (
                <button type="button" class="link-btn" onClick={() => install.prompt()}>
                  {t('install')}
                </button>
              )}
              {co?.instagram && (
                <a href={`https://instagram.com/${co.instagram.replace(/^@/, '')}`} target="_blank" rel="noopener" style="color:inherit">
                  Instagram
                </a>
              )}
            </footer>
          </div>
        </div>
      </div>
      <TotalBar />
    </div>
  );
}
