import { Bell, Copy, Download, KeyRound, LogOut, RotateCcw, Send, ShieldCheck } from 'lucide-preact';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Company } from '../../shared/catalog';
import { formatPhone, normalizePhone } from '../../shared/format';
import { applyAccent } from '../accent';
import { ApiError, api } from '../api';
import { Field } from '../components/ui';
import { config, loadConfig, loadOrders, me, onAuthError, type TelegramInfo } from './state';

const SWATCHES = ['#0B6E78', '#2747D9', '#127C56', '#7A3E8E', '#C8553D', '#33414D'];

function Section({ title, id, children }: { title: string; id?: string; children: preact.ComponentChildren }) {
  return (
    <section class="card" style="margin-top:18px" id={id}>
      <h2 style="margin-bottom:14px">{title}</h2>
      {children}
    </section>
  );
}

function CompanyForm() {
  const cfg = config.value;
  const [form, setForm] = useState<Company | null>(cfg ? { ...cfg.company, phone: cfg.company.phone ? formatPhone(cfg.company.phone) : '', whatsapp: cfg.company.whatsapp ? formatPhone(cfg.company.whatsapp) : '' } : null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errors, setErrors] = useState<string[]>([]);
  if (!cfg || !form) return null;
  const set = (patch: Partial<Company>) => {
    setForm({ ...form, ...patch });
    setState('idle');
  };

  async function save() {
    const phone = form?.phone ? normalizePhone(form.phone) : '';
    const whatsapp = form?.whatsapp ? normalizePhone(form.whatsapp) : '';
    const bad: string[] = [];
    if (!form?.name.trim()) bad.push('name');
    if (phone === null) bad.push('phone');
    if (whatsapp === null) bad.push('whatsapp');
    setErrors(bad);
    if (bad.length || !form || !cfg) return;
    setState('saving');
    try {
      const res = await api<{ company: Company }>('PUT', '/admin/company', { ...form, phone, whatsapp });
      config.value = { ...cfg, company: res.company };
      setState('saved');
    } catch (e) {
      if (!onAuthError(e)) setState('error');
    }
  }

  return (
    <div class="stack" style="--gap:14px">
      <Field label="Название" htmlFor="co-name" error={errors.includes('name') ? 'Нужно название' : null}>
        <input id="co-name" class="input" value={form.name} onInput={(e) => set({ name: (e.target as HTMLInputElement).value })} />
      </Field>
      <Field label="Строка под заголовком" htmlFor="co-tag">
        <input id="co-tag" class="input" value={form.tagline.ru} onInput={(e) => set({ tagline: { ...form.tagline, ru: (e.target as HTMLInputElement).value } })} />
      </Field>
      <Field label="Она же на казахском" htmlFor="co-tag-kk">
        <input id="co-tag-kk" class="input" value={form.tagline.kk ?? ''} onInput={(e) => set({ tagline: { ...form.tagline, kk: (e.target as HTMLInputElement).value } })} />
      </Field>
      <div class="ed-row">
        <Field label="Телефон для звонков" htmlFor="co-phone" error={errors.includes('phone') ? 'Номер: +7 и 10 цифр' : null}>
          <input id="co-phone" class="input" type="tel" value={form.phone} onInput={(e) => set({ phone: (e.target as HTMLInputElement).value })} />
        </Field>
        <Field label="WhatsApp" htmlFor="co-wa" error={errors.includes('whatsapp') ? 'Номер: +7 и 10 цифр' : null}>
          <input id="co-wa" class="input" type="tel" value={form.whatsapp} onInput={(e) => set({ whatsapp: (e.target as HTMLInputElement).value })} />
        </Field>
      </div>
      <div class="ed-row">
        <Field label="Часы работы" htmlFor="co-hours">
          <input id="co-hours" class="input" value={form.hours.ru} onInput={(e) => set({ hours: { ...form.hours, ru: (e.target as HTMLInputElement).value } })} />
        </Field>
        <Field label="На казахском" htmlFor="co-hours-kk">
          <input id="co-hours-kk" class="input" value={form.hours.kk ?? ''} onInput={(e) => set({ hours: { ...form.hours, kk: (e.target as HTMLInputElement).value } })} />
        </Field>
      </div>
      <Field label="Instagram" htmlFor="co-ig" hint="Например, tazala.kz">
        <input id="co-ig" class="input" value={form.instagram} onInput={(e) => set({ instagram: (e.target as HTMLInputElement).value })} />
      </Field>
      <div>
        <span class="label" style="display:block;font-size:14px;font-weight:600;margin-bottom:8px">
          Цвет кнопок
        </span>
        <div class="swatches">
          {SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              class="swatch"
              style={`background:${hex}`}
              aria-label={hex}
              aria-pressed={form.accent.toLowerCase() === hex.toLowerCase()}
              onClick={() => {
                set({ accent: hex });
                applyAccent(hex);
              }}
            />
          ))}
          <input
            type="color"
            aria-label="Свой цвет"
            value={form.accent}
            onInput={(e) => {
              const hex = (e.target as HTMLInputElement).value;
              set({ accent: hex });
              applyAccent(hex);
            }}
            style="width:44px;height:40px;border:0;background:none;padding:0"
          />
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:12px">
        <button type="button" class="btn btn-primary" disabled={state === 'saving'} onClick={() => void save()}>
          {state === 'saving' ? 'Сохраняем…' : 'Сохранить'}
        </button>
        {state === 'saved' && <span class="small" style="color:var(--ok)">Сохранено</span>}
        {state === 'error' && <span class="small" style="color:var(--danger)">Не сохранилось, попробуйте ещё раз</span>}
      </div>
    </div>
  );
}

async function loadImage(file: File): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  return img;
}

function render(img: HTMLImageElement, w: number, h: number, box: number, background: string | null): string {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
  }
  const iw = img.naturalWidth || 512;
  const ih = img.naturalHeight || 512;
  const k = Math.min((w * box) / iw, (h * box) / ih);
  ctx.drawImage(img, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k);
  return canvas.toDataURL('image/png');
}

function LogoForm() {
  const cfg = config.value;
  const [state, setState] = useState<string | null>(null);
  if (!cfg) return null;
  const v = cfg.company.logoVersion;

  async function upload(file: File | undefined) {
    if (!file || !cfg) return;
    setState('Готовим иконки…');
    try {
      const img = await loadImage(file);
      const iw = img.naturalWidth || 512;
      const ih = img.naturalHeight || 512;
      const scale = Math.min(1, 512 / Math.max(iw, ih));
      const logo = render(img, Math.round(iw * scale), Math.round(ih * scale), 1, null);
      const icons = { '192': render(img, 192, 192, 0.72, '#ffffff'), '512': render(img, 512, 512, 0.72, '#ffffff'), '180': render(img, 180, 180, 0.76, '#ffffff') };
      const res = await api<{ logoVersion: number }>('POST', '/admin/logo', { logo, icons });
      config.value = { ...cfg, company: { ...cfg.company, logoVersion: res.logoVersion } };
      setState('Логотип обновлён. Иконка приложения у клиентов сменится при следующей установке.');
    } catch (e) {
      if (!onAuthError(e)) setState('Не получилось. Подойдёт PNG, JPG или SVG, лучше квадратный и не больше 2 МБ.');
    }
  }

  async function remove() {
    if (!cfg) return;
    await api('DELETE', '/admin/logo').catch(onAuthError);
    config.value = { ...cfg, company: { ...cfg.company, logoVersion: null } };
    setState(null);
  }

  return (
    <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
      {v ? <img class="logo-preview" src={`/api/asset/logo?v=${v}`} alt="Логотип" /> : <div class="logo-preview" style="display:grid;place-items:center;color:var(--ink-3)">нет</div>}
      <div class="stack" style="--gap:8px">
        <label class="btn btn-ghost btn-small" style="position:relative">
          {v ? 'Заменить' : 'Загрузить логотип'}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" style="position:absolute;inset:0;opacity:0" onChange={(e) => void upload((e.target as HTMLInputElement).files?.[0])} />
        </label>
        {v && (
          <button type="button" class="link-btn" onClick={() => void remove()}>
            Убрать логотип
          </button>
        )}
      </div>
      {state && <p class="small muted" style="flex-basis:100%">{state}</p>}
    </div>
  );
}

function urlBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (ch) => ch.charCodeAt(0));
}

const DEMO_NOTE = 'В демо-кабинете это не настраивается: уведомления о заказах получает владелец.';

function PushBlock() {
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const standalone = typeof window !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
  const ios = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  const [on, setOn] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    void navigator.serviceWorker.getRegistration('/').then(async (reg) => setOn(Boolean(await reg?.pushManager.getSubscription())));
  }, []);

  if (me.value?.demo) return <p class="small muted">{DEMO_NOTE}</p>;

  if (!supported) {
    return <p class="small muted">{ios && !standalone ? 'На iPhone сначала добавьте кабинет на экран «Домой» (Поделиться, затем «На экран Домой») и откройте его оттуда.' : 'Этот браузер не умеет показывать уведомления. Подключите Telegram ниже.'}</p>;
  }

  async function enable() {
    setMsg(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setMsg('Уведомления запрещены в настройках браузера. Разрешите их для этого сайта и нажмите ещё раз.');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await api<{ publicKey: string }>('GET', '/admin/push/key');
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(publicKey) });
      await api('POST', '/admin/push/subscribe', sub.toJSON());
      setOn(true);
      setMsg('Готово. Нажмите «Проверить», чтобы получить пробное уведомление.');
    } catch (e) {
      if (!onAuthError(e)) setMsg('Не получилось включить. Обновите страницу и попробуйте ещё раз.');
    }
  }

  async function disable() {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api('POST', '/admin/push/unsubscribe', { endpoint: sub.endpoint }).catch(onAuthError);
      await sub.unsubscribe();
    }
    setOn(false);
  }

  return (
    <div class="stack">
      <p class="small muted">Уведомление о новом заказе приходит на этот телефон, даже когда кабинет закрыт.</p>
      <div class="actions" style="margin-top:0">
        {on ? (
          <>
            <button type="button" class="btn btn-ghost btn-small" onClick={() => void api('POST', '/admin/push/test').catch(onAuthError)}>
              <Bell size={16} /> Проверить
            </button>
            <button type="button" class="link-btn" onClick={() => void disable()}>
              Выключить на этом устройстве
            </button>
          </>
        ) : (
          <button type="button" class="btn btn-primary btn-small" onClick={() => void enable()}>
            <Bell size={16} /> Включить уведомления
          </button>
        )}
      </div>
      {msg && <p class="small">{msg}</p>}
      {ios && !standalone && <p class="tiny muted">На iPhone уведомления работают, только если кабинет открыт с экрана «Домой».</p>}
    </div>
  );
}

function TelegramBlock() {
  const cfg = config.value;
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (!cfg) return null;
  if (me.value?.demo) return <p class="small muted">{DEMO_NOTE}</p>;
  const tg = cfg.telegram;
  const setTg = (next: TelegramInfo) => (config.value = { ...cfg, telegram: next });

  async function connect() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ botUsername: string; linkUrl: string; chats: TelegramInfo['chats'] }>('POST', '/admin/telegram', { token: token.trim() });
      setTg({ connected: r.chats.length > 0, botUsername: r.botUsername, chats: r.chats, linkUrl: r.linkUrl });
      setToken('');
    } catch (e) {
      if (!onAuthError(e)) setMsg(e instanceof ApiError && e.body.message ? `Telegram не принял токен: ${e.body.message}` : 'Не получилось подключить бота.');
    } finally {
      setBusy(false);
    }
  }

  async function link() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ chats: TelegramInfo['chats'] }>('POST', '/admin/telegram/link', {});
      setTg({ ...tg, connected: true, chats: r.chats });
      setMsg('Чат подключён. В него пришло сообщение от бота.');
    } catch (e) {
      if (!onAuthError(e)) setMsg(e instanceof ApiError && e.status === 404 ? 'Бот пока не получил команду. Откройте ссылку, нажмите «Запустить» и проверьте ещё раз.' : 'Не получилось проверить. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  if (!tg.botUsername) {
    return (
      <div class="stack">
        <ol class="steps">
          <li>
            Откройте{' '}
            <a href="https://t.me/BotFather" target="_blank" rel="noopener">
              @BotFather
            </a>{' '}
            в Telegram, отправьте /newbot и придумайте имя.
          </li>
          <li>Скопируйте токен, который пришлёт BotFather, и вставьте сюда.</li>
        </ol>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <input class="input" style="flex:1;min-width:220px" placeholder="123456789:AA…" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn btn-primary" disabled={busy || token.trim().length < 5} onClick={() => void connect()}>
            Подключить
          </button>
        </div>
        {msg && <p class="small" style="color:var(--danger)">{msg}</p>}
      </div>
    );
  }

  return (
    <div class="stack">
      <p class="small">
        Бот <b>@{tg.botUsername}</b>
        {tg.chats.length > 0 ? `, заказы приходят в: ${tg.chats.map((c) => c.title).join(', ')}` : ''}
      </p>
      {!tg.connected && <p class="small muted">Откройте бота, нажмите «Запустить», затем «Проверить». Так бот узнает, куда писать.</p>}
      <div class="actions" style="margin-top:0">
        {tg.linkUrl && (
          <a class={`btn ${tg.connected ? 'btn-ghost' : 'btn-primary'} btn-small`} href={tg.linkUrl} target="_blank" rel="noopener">
            <Send size={16} /> {tg.connected ? 'Добавить ещё чат' : 'Открыть бота'}
          </a>
        )}
        <button type="button" class="btn btn-ghost btn-small" disabled={busy} onClick={() => void link()}>
          Проверить
        </button>
        {tg.connected && (
          <button type="button" class="btn btn-ghost btn-small" onClick={() => void api('POST', '/admin/telegram/test').then(() => setMsg('Проверочное сообщение отправлено.')).catch(onAuthError)}>
            Отправить проверку
          </button>
        )}
        <button
          type="button"
          class="link-btn"
          onClick={() =>
            confirm('Отключить Telegram? Заказы перестанут приходить в чаты.') &&
            void api('DELETE', '/admin/telegram')
              .then(() => setTg({ connected: false, botUsername: null, chats: [], linkUrl: null }))
              .catch(onAuthError)
          }
        >
          Отключить
        </button>
      </div>
      {msg && <p class="small">{msg}</p>}
    </div>
  );
}

const qrDataUrl = (text: string) => {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }))}`;
};

function twoFactorProblem(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Нет связи с сервером';
  if (e.status === 429) return 'Слишком много попыток. Подождите 15 минут.';
  if (e.body.error === 'bad_code') return 'Код не подошёл. Введите свежий код из приложения.';
  if (e.body.error === 'bad_credentials') return 'Пароль не подходит';
  return 'Не получилось. Попробуйте ещё раз.';
}

/** Two-step sign-in: a code from an authenticator app on the owner's phone on top of the password. */
function TwoFactorBlock() {
  const on = me.value?.totp ?? false;
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const qr = useMemo(() => (setup ? qrDataUrl(setup.uri) : null), [setup?.uri]);
  const ready = code.replace(/\s/g, '').length === 6 && password.length > 0;

  function clear() {
    setPassword('');
    setCode('');
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await action();
    } catch (e) {
      if (!onAuthError(e)) setMsg({ ok: false, text: twoFactorProblem(e) });
    } finally {
      setBusy(false);
    }
  }

  const start = () =>
    run(async () => {
      setSetup(await api<{ secret: string; uri: string }>('POST', '/admin/2fa/setup', {}));
    });

  const enable = () =>
    run(async () => {
      const r = await api<{ signedOut: number }>('POST', '/admin/2fa/enable', { password, code });
      if (me.value) me.value = { ...me.value, totp: true };
      setSetup(null);
      clear();
      setMsg({ ok: true, text: r.signedOut > 0 ? `Двухэтапный вход включён. На других устройствах выполнен выход: ${r.signedOut}.` : 'Двухэтапный вход включён.' });
    });

  const disable = () =>
    run(async () => {
      await api('POST', '/admin/2fa/disable', { password, code });
      if (me.value) me.value = { ...me.value, totp: false };
      setTurningOff(false);
      clear();
      setMsg({ ok: true, text: 'Двухэтапный вход выключен.' });
    });

  const fields = (
    <div class="ed-row">
      <Field label="Код из приложения" htmlFor="tf-code">
        <input id="tf-code" class="input num" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
      </Field>
      <Field label="Пароль от кабинета" htmlFor="tf-pass">
        <input id="tf-pass" class="input" type="password" autoComplete="current-password" value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
      </Field>
    </div>
  );
  const note = msg && (
    <p class="small" style={`color:${msg.ok ? 'var(--ok)' : 'var(--danger)'}`} role={msg.ok ? 'status' : 'alert'}>
      {msg.text}
    </p>
  );

  if (on) {
    return (
      <div class="stack" style="--gap:12px">
        <p class="small twofa-on">
          <ShieldCheck size={18} aria-hidden="true" /> Включён. При входе кабинет спрашивает код из приложения на телефоне.
        </p>
        <p class="tiny muted">Потеряли телефон? Двухэтапный вход можно выключить на сервере командой disable-2fa (она описана в README).</p>
        {turningOff ? (
          <>
            {fields}
            <div class="actions" style="margin-top:0">
              <button type="button" class="btn btn-ghost btn-small" disabled={busy || !ready} onClick={() => void disable()}>
                Выключить двухэтапный вход
              </button>
              <button
                type="button"
                class="link-btn"
                onClick={() => {
                  setTurningOff(false);
                  clear();
                }}
              >
                Отмена
              </button>
            </div>
          </>
        ) : (
          <div class="actions" style="margin-top:0">
            <button type="button" class="link-btn" onClick={() => setTurningOff(true)}>
              Выключить
            </button>
          </div>
        )}
        {note}
      </div>
    );
  }

  if (!setup) {
    return (
      <div class="stack" style="--gap:12px">
        <p class="small">Кроме пароля кабинет будет спрашивать код из приложения на вашем телефоне. Даже если пароль узнают, без телефона в кабинет не войти.</p>
        <p class="tiny muted">Подойдёт любое приложение для кодов: Google Authenticator, Microsoft Authenticator, Яндекс Ключ, 1Password.</p>
        <div class="actions" style="margin-top:0">
          <button type="button" class="btn btn-primary btn-small" disabled={busy} onClick={() => void start()}>
            <KeyRound size={16} /> Включить
          </button>
        </div>
        {note}
      </div>
    );
  }

  return (
    <div class="stack" style="--gap:14px">
      <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start">
        {qr && <img class="qr" src={qr} alt="QR-код для приложения с кодами" />}
        <ol class="steps" style="flex:1;min-width:220px">
          <li>
            Откройте приложение для кодов и отсканируйте QR-код. Если кабинет открыт на этом же телефоне, нажмите «Добавить в приложение» или введите ключ вручную.
          </li>
          <li>Введите 6 цифр, которые покажет приложение, и пароль от кабинета.</li>
        </ol>
      </div>
      <div class="twofa-key" aria-label="Ключ для ручного ввода">
        {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
      </div>
      <div class="actions" style="margin-top:0">
        <a class="btn btn-ghost btn-small" href={setup.uri}>
          <KeyRound size={16} /> Добавить в приложение
        </a>
        <button
          type="button"
          class="btn btn-ghost btn-small"
          onClick={() =>
            void navigator.clipboard.writeText(setup.secret).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            })
          }
        >
          <Copy size={16} /> {copied ? 'Скопировано' : 'Скопировать ключ'}
        </button>
      </div>
      {fields}
      <div class="actions" style="margin-top:0">
        <button type="button" class="btn btn-primary btn-small" disabled={busy || !ready} onClick={() => void enable()}>
          Подтвердить
        </button>
        <button
          type="button"
          class="link-btn"
          onClick={() => {
            setSetup(null);
            clear();
          }}
        >
          Отмена
        </button>
      </div>
      {note}
    </div>
  );
}

/** Showroom only: put the demo back to the sample now (it also happens every night at 04:00). */
function ShowroomBlock() {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  async function reset() {
    if (!confirm('Вернуть демо к образцу? Заказы, изменения цен, компании и логотип удалятся.')) return;
    setState('busy');
    try {
      await api('POST', '/admin/demo/reset', {});
      await Promise.all([loadConfig(), loadOrders()]);
      setState('done');
    } catch (e) {
      if (!onAuthError(e)) setState('error');
    }
  }
  return (
    <div class="stack" style="--gap:12px">
      <p class="small">Это витрина для показа. Каждую ночь в 04:00 заказы, цены, данные компании и логотип возвращаются к образцу.</p>
      <div class="actions" style="margin-top:0">
        <button type="button" class="btn btn-ghost btn-small" disabled={state === 'busy'} onClick={() => void reset()}>
          <RotateCcw size={16} /> Вернуть к образцу сейчас
        </button>
      </div>
      {state === 'done' && (
        <p class="small" style="color:var(--ok)" role="status">
          Готово: демо как новое.
        </p>
      )}
      {state === 'error' && (
        <p class="small" style="color:var(--danger)" role="alert">
          Не получилось. Попробуйте ещё раз.
        </p>
      )}
    </div>
  );
}

function LinkBlock() {
  const url = `${location.origin}/`;
  const src = useMemo(() => qrDataUrl(url), [url]);
  const [copied, setCopied] = useState(false);
  return (
    <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start">
      <img class="qr" src={src} alt={`QR-код: ${url}`} />
      <div class="stack" style="flex:1;min-width:200px">
        <p class="small muted">Отправляйте ссылку клиентам, печатайте QR-код на визитках и машине.</p>
        <div class="num" style="font-size:14px;word-break:break-all">
          {url}
        </div>
        <div class="actions" style="margin-top:0">
          <button
            type="button"
            class="btn btn-ghost btn-small"
            onClick={() =>
              void navigator.clipboard.writeText(url).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              })
            }
          >
            <Copy size={16} /> {copied ? 'Скопировано' : 'Скопировать'}
          </button>
          <a class="btn btn-ghost btn-small" download="qr-zakaz.svg" href={src}>
            <Download size={16} /> QR-код
          </a>
        </div>
      </div>
    </div>
  );
}

const logout = () =>
  void api('POST', '/admin/logout')
    .catch(() => undefined)
    .then(() => (me.value = null));

function AccountBlock() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function change() {
    if (next.length < 8) {
      setMsg({ ok: false, text: 'Новый пароль: не меньше 8 символов' });
      return;
    }
    try {
      const r = await api<{ signedOut: number }>('POST', '/admin/password', { current, next });
      setCurrent('');
      setNext('');
      setMsg({ ok: true, text: r.signedOut > 0 ? `Пароль изменён. На других устройствах выполнен выход: ${r.signedOut}.` : 'Пароль изменён.' });
    } catch (e) {
      if (!onAuthError(e)) setMsg({ ok: false, text: e instanceof ApiError && e.status === 403 ? 'Текущий пароль не подходит' : 'Не получилось сменить пароль' });
    }
  }
  async function signOutOthers() {
    if (!confirm('Выйти из кабинета на всех других телефонах и компьютерах? Здесь вы останетесь.')) return;
    try {
      const r = await api<{ signedOut: number }>('POST', '/admin/sessions/revoke-others', {});
      setMsg({ ok: true, text: r.signedOut > 0 ? `Выполнен выход на других устройствах: ${r.signedOut}.` : 'Других входов нет.' });
    } catch (e) {
      if (!onAuthError(e)) setMsg({ ok: false, text: 'Не получилось. Попробуйте ещё раз.' });
    }
  }
  if (me.value?.demo) {
    return (
      <div class="stack" style="--gap:12px">
        <p class="small">Вы в демо-кабинете. Пароль и вход владельца здесь не меняются.</p>
        <div class="actions" style="margin-top:0">
          <button type="button" class="btn btn-ghost btn-small" onClick={logout}>
            <LogOut size={16} /> Выйти из демо
          </button>
        </div>
      </div>
    );
  }
  return (
    <div class="stack" style="--gap:12px">
      <p class="small">Вы вошли как {me.value?.email}</p>
      <p class="tiny muted">После смены пароля кабинет закроется на всех других устройствах, здесь вы останетесь.</p>
      <div class="ed-row">
        <Field label="Текущий пароль" htmlFor="pw-cur">
          <input id="pw-cur" class="input" type="password" autoComplete="current-password" value={current} onInput={(e) => setCurrent((e.target as HTMLInputElement).value)} />
        </Field>
        <Field label="Новый пароль" htmlFor="pw-new">
          <input id="pw-new" class="input" type="password" autoComplete="new-password" value={next} onInput={(e) => setNext((e.target as HTMLInputElement).value)} />
        </Field>
      </div>
      <div class="actions" style="margin-top:0">
        <button type="button" class="btn btn-ghost btn-small" onClick={() => void change()}>
          Сменить пароль
        </button>
        <button type="button" class="btn btn-ghost btn-small" onClick={() => void signOutOthers()}>
          Выйти на других устройствах
        </button>
        <button type="button" class="btn btn-ghost btn-small" onClick={logout}>
          <LogOut size={16} /> Выйти
        </button>
      </div>
      {msg && <p class="small" style={`color:${msg.ok ? 'var(--ok)' : 'var(--danger)'}`}>{msg.text}</p>}
    </div>
  );
}

export function Settings() {
  const loaded = config.value !== null;
  // The banner about two-step sign-in links here (#/settings/2fa).
  useEffect(() => {
    if (loaded && location.hash === '#/settings/2fa') document.getElementById('twofa')?.scrollIntoView({ block: 'start' });
  }, [loaded]);
  if (!config.value) return <div class="col a-page">Загружаем…</div>;
  return (
    <div class="col a-page">
      <h1>Настройки</h1>
      <Section title="Уведомления о заказах">
        <PushBlock />
        <hr class="rule" style="margin:18px 0" />
        <h3 style="margin-bottom:10px">Telegram</h3>
        <TelegramBlock />
      </Section>
      <Section title="Ссылка для клиентов">
        <LinkBlock />
      </Section>
      <Section title="Компания">
        <CompanyForm />
      </Section>
      <Section title="Логотип">
        <LogoForm />
      </Section>
      {me.value?.showroom && (
        <Section title="Демо-данные">
          <ShowroomBlock />
        </Section>
      )}
      <Section title="Вход">
        <AccountBlock />
      </Section>
      {!me.value?.demo && (
        <Section title="Двухэтапный вход" id="twofa">
          <TwoFactorBlock />
        </Section>
      )}
    </div>
  );
}
