import { ClipboardList, Eye, Settings as SettingsIcon, ShieldAlert, Truck, UtensilsCrossed } from 'lucide-preact';
import { useEffect, useState } from 'preact/hooks';
import { applyAccent } from '../accent';
import { ApiError, api } from '../api';
import { Field } from '../components/ui';
import { OrderView } from './OrderView';
import { Orders } from './Orders';
import { DeliveryEditor } from './DeliveryEditor';
import { MenuEditor } from './MenuEditor';
import { Settings } from './Settings';
import { config, counts, loadConfig, loadMe, loadOrders, me } from './state';

type Route = { name: 'orders' } | { name: 'order'; id: number } | { name: 'menu' } | { name: 'delivery' } | { name: 'settings' };

function parse(hash: string): Route {
  const m = /^#\/order\/(\d+)/.exec(hash);
  if (m) return { name: 'order', id: Number(m[1]) };
  if (hash.startsWith('#/menu')) return { name: 'menu' };
  if (hash.startsWith('#/delivery')) return { name: 'delivery' };
  if (hash.startsWith('#/settings')) return { name: 'settings' };
  return { name: 'orders' };
}

function useRoute(): Route {
  const [route, setRoute] = useState(parse(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parse(location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

function loginError(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Нет связи с сервером';
  if (err.status === 429) return 'Слишком много попыток. Подождите 15 минут.';
  if (err.body.error === 'bad_code') return 'Код не подошёл. Введите свежий код из приложения.';
  if (err.status === 401) return 'Неверная почта или пароль';
  return 'Не получилось войти. Попробуйте ещё раз.';
}

/** Opens the showroom's demo cabinet; the link /admin/#demo does it straight away. */
function DemoEntrance() {
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enter() {
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/admin/demo-login', {});
      if (location.hash === '#demo') history.replaceState(null, '', '#/orders');
      await loadMe();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? 'Слишком много входов в демо. Попробуйте через час.' : 'Не получилось открыть демо. Попробуйте ещё раз.');
      setBusy(false);
    }
  }

  useEffect(() => {
    void api<{ available: boolean }>('GET', '/admin/demo')
      .then((r) => {
        setAvailable(r.available);
        if (r.available && location.hash === '#demo') void enter();
      })
      .catch(() => setAvailable(false));
  }, []);

  if (!available) return null;
  return (
    <div class="stack demo-entrance" style="--gap:10px">
      <div class="or">или</div>
      <button type="button" class="btn btn-ghost btn-block" disabled={busy} onClick={() => void enter()}>
        <Eye size={18} /> {busy ? 'Открываем…' : 'Открыть демо-кабинет'}
      </button>
      <p class="tiny muted">Без пароля. Можно менять меню, фото, заказы и логотип: каждую ночь всё возвращается к образцу.</p>
      {error && (
        <div class="notice error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  /** The password was right and the account asks for a code from the authenticator app. */
  const [needCode, setNeedCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/admin/login', needCode ? { email, password, code } : { email, password });
      await loadMe();
    } catch (err) {
      if (err instanceof ApiError && err.body.error === 'totp_required') setNeedCode(true);
      else {
        if (err instanceof ApiError && err.body.error === 'bad_code') setCode('');
        setError(loginError(err));
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <form class="login stack" style="--gap:16px" onSubmit={submit}>
      <h1>Кабинет</h1>
      <p class="muted">Заказы, меню и доставка вашего кафе.</p>
      <Field label="Почта" htmlFor="l-email">
        <input id="l-email" class="input" type="email" autoComplete="username" required value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
      </Field>
      <Field label="Пароль" htmlFor="l-pass">
        <input id="l-pass" class="input" type="password" autoComplete="current-password" required value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
      </Field>
      {needCode && (
        <Field label="Код из приложения" htmlFor="l-code" hint="6 цифр из приложения для кодов на вашем телефоне">
          <input
            id="l-code"
            class="input num"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
            autoFocus
            value={code}
            onInput={(e) => setCode((e.target as HTMLInputElement).value)}
          />
        </Field>
      )}
      {error && (
        <div class="notice error" role="alert">
          {error}
        </div>
      )}
      <button type="submit" class="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Входим…' : 'Войти'}
      </button>
      <DemoEntrance />
    </form>
  );
}

const NAV = [
  { name: 'orders', href: '#/orders', label: 'Заказы', Icon: ClipboardList },
  { name: 'menu', href: '#/menu', label: 'Меню', Icon: UtensilsCrossed },
  { name: 'delivery', href: '#/delivery', label: 'Доставка', Icon: Truck },
  { name: 'settings', href: '#/settings', label: 'Настройки', Icon: SettingsIcon },
] as const;

export function AdminApp() {
  const route = useRoute();

  useEffect(() => {
    void loadMe();
  }, []);

  useEffect(() => {
    if (me.value) {
      void loadConfig();
      void loadOrders();
    }
  }, [me.value?.email]);

  const company = config.value?.company;
  useEffect(() => {
    if (company) applyAccent(company.accent);
  }, [company?.accent]);

  if (me.value === undefined) return null;
  if (me.value === null) return <Login />;

  const active = route.name === 'order' ? 'orders' : route.name;
  const fresh = counts.value.new;
  const links = (cls?: string) =>
    NAV.map(({ name, href, label, Icon }) => (
      <a key={name} href={href} class={cls} aria-current={active === name ? 'page' : undefined}>
        <Icon size={20} />
        <span>{label}</span>
        {name === 'orders' && fresh > 0 && <span class="badge">{fresh}</span>}
      </a>
    ));

  return (
    <>
      <header class="a-top">
        <div class="col a-top-inner">
          <div class="title">{company?.name ?? 'Кабинет'}</div>
          <nav class="a-nav" aria-label="Разделы">
            {links()}
          </nav>
        </div>
      </header>
      <main>
        {me.value.demo && (
          <div class="col">
            <div class="notice demo-banner" role="note">
              <Eye size={20} aria-hidden="true" />
              <span>
                <b>Демо-кабинет.</b> Меняйте меню и фото, статусы заказов и логотип, оформите заказ на сайте и посмотрите, как он приходит.
                Каждую ночь всё возвращается к образцу.
              </span>
            </div>
          </div>
        )}
        {!me.value.totp && !me.value.demo && route.name !== 'settings' && (
          <div class="col">
            <a class="notice warn twofa-banner" href="#/settings/2fa">
              <ShieldAlert size={20} aria-hidden="true" />
              <span>
                <b>Включите двухэтапный вход.</b> Тогда без кода с вашего телефона в кабинет не войдут, даже если узнают пароль.
              </span>
            </a>
          </div>
        )}
        {route.name === 'orders' && <Orders />}
        {route.name === 'order' && <OrderView id={route.id} />}
        {route.name === 'menu' && <MenuEditor />}
        {route.name === 'delivery' && <DeliveryEditor />}
        {route.name === 'settings' && <Settings />}
      </main>
      <nav class="a-tabbar" aria-label="Разделы">
        {links()}
      </nav>
    </>
  );
}
