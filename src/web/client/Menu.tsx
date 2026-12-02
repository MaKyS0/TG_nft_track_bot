import { Clock, Phone, Plus, ShoppingBag } from 'lucide-preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Dish } from '../../shared/catalog';
import { formatMoney, formatPhone, type Lang, l10n } from '../../shared/format';
import { startingPrice } from '../../shared/pricing';
import { lang, setLang, t } from '../i18n';
import { addLine, countOf, needsChoice } from './cart';
import { cart, cartCount, catalog, company, lastOrder, newKey, notice, openNow, opensAt, priced, privacyOpen, sheet, step } from './store';

/** "в 10:00", "завтра в 10:00", "в пн 10:00" for the next opening (Kazakhstan wall clock). */
export function opensLabel(at: string | null, L: Lang): string {
  if (!at) return '';
  const time = at.slice(11, 16);
  const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 29 * 3600_000).toISOString().slice(0, 10);
  const day = at.slice(0, 10);
  if (L === 'kk') return day === today ? `бүгін ${time}` : day === tomorrow ? `ертең ${time}` : `${day.slice(8, 10)}.${day.slice(5, 7)} ${time}`;
  return day === today ? `в ${time}` : day === tomorrow ? `завтра в ${time}` : `${day.slice(8, 10)}.${day.slice(5, 7)} в ${time}`;
}

function Header() {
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

function Status() {
  const c = catalog.value;
  const co = company.value;
  const L = lang.value;
  if (!c || !co) return null;
  const open = openNow.value;
  return (
    <section class="col intro">
      {l10n(co.tagline, L) && <p class="tagline">{l10n(co.tagline, L)}</p>}
      <p class={`status-line ${open ? 'is-open' : 'is-closed'}`}>
        <Clock size={16} aria-hidden="true" />
        <span>
          {open ? t('openNow') : opensAt.value ? `${t('closedNow')}. ${t('opensAt', { when: opensLabel(opensAt.value, L) })}` : t('closedNow')}
          {', '}
          {c.delivery.enabled ? t('deliveryIn', { min: c.delivery.deliveryMinutes }) : t('pickupOnly')}
        </span>
      </p>
      {lastOrder.value && (
        <a class="last-order" href={`#/order/${lastOrder.value.track}`}>
          {t('lastOrder', { number: lastOrder.value.number })}
        </a>
      )}
      {notice.value && (
        <div class="notice" role="status">
          {notice.value}
        </div>
      )}
    </section>
  );
}

/** Sections the menu actually has dishes in, with a rail that follows the scroll. */
function useSections() {
  const c = catalog.value;
  const sections = c ? c.categories.filter((cat) => c.dishes.some((d) => d.categoryId === cat.id)) : [];
  const [active, setActive] = useState(sections[0]?.id ?? '');
  useEffect(() => {
    const onScroll = () => {
      let current = sections[0]?.id ?? '';
      for (const s of sections) {
        const el = document.getElementById(`sec-${s.id}`);
        if (el && el.getBoundingClientRect().top < 140) current = s.id;
      }
      setActive(current);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [sections.map((s) => s.id).join()]);
  return { sections, active };
}

function Rail({ sections, active }: ReturnType<typeof useSections>) {
  const L = lang.value;
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rail.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [active]);
  if (sections.length < 2) return null;
  return (
    <nav class="rail" aria-label={t('menu')} ref={rail}>
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          aria-current={active === s.id ? 'true' : undefined}
          onClick={() => {
            const el = document.getElementById(`sec-${s.id}`);
            if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 64, behavior: 'smooth' });
          }}
        >
          {l10n(s.name, L)}
        </button>
      ))}
    </nav>
  );
}

function DishCard({ dish }: { dish: Dish }) {
  const L = lang.value;
  const price = startingPrice(dish);
  const n = countOf(cart.value, dish.id);
  const name = l10n(dish.name, L);
  const open = () => (sheet.value = { dish, line: null });
  const quickAdd = () => {
    if (needsChoice(dish)) return open();
    cart.value = addLine(cart.value, { key: newKey(), dishId: dish.id, variantId: null, addons: [], qty: 1 });
  };
  return (
    <article class={`dish${dish.available ? '' : ' off'}`}>
      <button type="button" class="dish-open" onClick={open} aria-label={name} disabled={!dish.available}>
        <span class="dish-photo">
          {dish.photo ? <img src={dish.photo} alt="" loading="lazy" decoding="async" width="400" height="300" /> : <span class="dish-initial" aria-hidden="true">{name.charAt(0)}</span>}
          {dish.badges.length > 0 && (
            <span class="badges">
              {dish.badges.map((b) => (
                <span key={b} class={`badge-${b}`}>
                  {t(`badge_${b}` as 'badge_hit')}
                </span>
              ))}
            </span>
          )}
          {dish.available && (
            <span class="price-tag num">
              {price.from && <small>{t('from')} </small>}
              {formatMoney(price.price)}
            </span>
          )}
        </span>
        <span class="dish-name">{name}</span>
        {dish.weight && <span class="dish-weight">{dish.weight}</span>}
        {!dish.available && <span class="dish-weight">{t('outOfStock')}</span>}
      </button>
      {dish.available && (
        <button type="button" class={`dish-add${n ? ' has' : ''}`} onClick={quickAdd} aria-label={n ? `${t('add')} ${name}, ${t('inCart', { n })}` : `${t('add')} ${name}`}>
          {n ? <span class="num">{n}</span> : <Plus size={20} />}
        </button>
      )}
    </article>
  );
}

function CartBar() {
  const n = cartCount.value;
  const q = priced.value.quote;
  if (n === 0) return null;
  return (
    <div class="bar">
      <div class="col bar-inner">
        <button
          type="button"
          class="btn btn-primary btn-block cart-btn"
          onClick={() => {
            step.value = 'checkout';
            window.scrollTo({ top: 0 });
          }}
        >
          <span class="cart-icon" aria-hidden="true">
            <ShoppingBag size={20} />
            <span class="cart-count num">{n}</span>
          </span>
          <span class="cart-label">{t('cart')}</span>
          <span class="visually-hidden">{t('itemsCount', { n })}</span>
          {q && <span class="amount num">{formatMoney(q.itemsTotal)}</span>}
        </button>
      </div>
    </div>
  );
}

export function Menu() {
  const c = catalog.value;
  const co = company.value;
  const L = lang.value;
  const nav = useSections();
  if (!c || !co) return null;
  const demoPhotos = c.dishes.some((d) => d.photo?.startsWith('/demo/'));
  return (
    <div class={`page${cartCount.value ? ' with-bar' : ''}`}>
      <Header />
      <Status />
      <Rail {...nav} />
      <main class="col">
        {nav.sections.map((s) => (
          <section key={s.id} id={`sec-${s.id}`} class="menu-section">
            <h2>{l10n(s.name, L)}</h2>
            <div class="dish-grid">
              {c.dishes
                .filter((d) => d.categoryId === s.id)
                .map((d) => (
                  <DishCard key={d.id} dish={d} />
                ))}
            </div>
          </section>
        ))}
      </main>
      <footer class="col foot">
        {c.delivery.pickup && c.delivery.pickupAddress && <p>{t('pickupFrom', { address: c.delivery.pickupAddress })}</p>}
        <p>
          <button type="button" class="link-btn" onClick={() => (privacyOpen.value = true)}>
            {t('privacyTitle')}
          </button>
          {demoPhotos && (
            <>
              {' · '}
              <a href="/demo/credits.html">{t('photoCredits')}</a>
            </>
          )}
        </p>
      </footer>
      <CartBar />
    </div>
  );
}
