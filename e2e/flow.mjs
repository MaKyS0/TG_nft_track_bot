// End-to-end: a customer orders, the owner sees and confirms it, changes a price, the customer sees the new price.
// Pages must load under the Content-Security-Policy without a single violation. In local mode the owner also
// turns on two-step sign-in and signs in again with a code from the "authenticator app".
//
//   node e2e/flow.mjs                      starts the built server (dist/, dist-server/) on a throwaway database
//   E2E_SHOWROOM=1 node e2e/flow.mjs       the same as a showroom, plus the demo cabinet (entrance, limits, reset)
//   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… node e2e/flow.mjs     runs against a deployed copy
//
// Local mode needs TEST_DATABASE_URL (default postgres://postgres:postgres@localhost:5432/postgres) and `npm run build`.
// The price change is reverted at the end, so a deployed copy keeps its prices.
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const postgres = require('postgres');

const NBSP = ' ';
const money = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)}${NBSP}₸`;

let BASE = process.env.BASE_URL;
let EMAIL = process.env.ADMIN_EMAIL ?? 'owner@example.kz';
let PASSWORD = process.env.ADMIN_PASSWORD ?? 'e2e-password-123';
const SHOWROOM = process.env.E2E_SHOWROOM === '1';
const cleanup = [];

function step(text) {
  console.log(`· ${text}`);
}

/** The 6-digit code an authenticator app shows for a base32 secret at `timeMs` (RFC 6238). */
function totpAt(secret, timeMs) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes = [];
  let bits = 0;
  let value = 0;
  for (const ch of secret.replace(/\s/g, '')) {
    value = ((value << 5) | alphabet.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / 30000)));
  const mac = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

/** A context whose pages report every CSP violation and page error into `errors`. */
async function watchedPage(browser, name, errors) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
  await context.addInitScript(() =>
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`)),
  );
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && /CSP violation|Content Security Policy/i.test(m.text())) errors.push(`${name}: ${m.text()}`);
  });
  return page;
}

async function startLocal() {
  const base = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
  const name = `cleaning_e2e_${Date.now()}`;
  const admin = postgres(base, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  await admin.end();
  const port = 8800 + Math.floor(Math.random() * 100);
  const server = spawn(process.execPath, ['dist-server/node.js'], {
    env: {
      ...process.env,
      DATABASE_URL: base.replace(/\/[^/]*$/, `/${name}`),
      PORT: String(port),
      STATIC_DIR: 'dist',
      ADMIN_EMAIL: EMAIL,
      ADMIN_PASSWORD: PASSWORD,
      SHOWROOM: SHOWROOM ? '1' : '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => process.stderr.write(d));
  cleanup.push(async () => {
    server.kill('SIGTERM');
    await new Promise((r) => server.once('exit', r));
    const a = postgres(base, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${name} with (force)`);
    await a.end();
  });
  BASE = `http://localhost:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

/** Waits up to 10 s for the locator's text to contain `text`. */
async function expectText(locator, text, what) {
  await locator.waitFor();
  let actual = '';
  for (let i = 0; i < 50; i++) {
    actual = (await locator.innerText()).trim();
    if (actual.includes(text)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${what}: expected "${text}", got "${actual}"`);
}

async function main() {
  const local = !BASE;
  if (local) await startLocal();
  step(`against ${BASE}`);
  const browser = await chromium.launch();
  cleanup.unshift(() => browser.close());
  const pageErrors = [];

  // ---------------------------------------------------------------- customer
  const customer = await watchedPage(browser, 'customer', pageErrors);
  const first = await customer.goto(`${BASE}/`);
  const csp = first?.headers()['content-security-policy'] ?? '';
  if (!csp.includes("script-src 'self'") || !csp.includes("frame-ancestors 'none'")) throw new Error(`page has no strict CSP: "${csp}"`);
  step('the page carries a strict Content-Security-Policy');
  await customer.evaluate(() => localStorage.clear());
  await customer.reload();
  step('customer chooses the city and a wool carpet 4 × 2,5 m, deep, with stains');
  await customer.locator('#city').selectOption('almaty');
  await customer.getByRole('button', { name: /^Ковры/ }).click();
  await customer.getByRole('radio', { name: 'Шерсть' }).click();
  await customer.locator('#len').fill('4');
  await customer.locator('#wid').fill('2,5');
  await customer.getByRole('radio', { name: /Глубокая/ }).click();
  await customer.getByText('Сложные пятна').click();
  // 10 m² × 1300 = 13000 + 1500
  await expectText(customer.locator('.foot-total .amount'), money(14500), 'carpet line');
  await customer.getByRole('button', { name: 'Добавить в заказ' }).click();

  step('adds a straight sofa, 3 seats, standard');
  await customer.getByRole('button', { name: /^Мягкая мебель/ }).click();
  await expectText(customer.locator('.foot-total .amount'), money(7500), 'sofa line');
  await customer.getByRole('button', { name: 'Добавить в заказ' }).click();
  await expectText(customer.locator('.bar .amount'), money(22000), 'order total');

  step('checks out with pick-up and delivery (+2 000 ₸)');
  await customer.locator('.bar').getByRole('button', { name: 'Оформить' }).click();
  await customer.locator('#f-name').fill('Тест Е2Е');
  await customer.locator('#f-phone').fill('8 701 000 00 01');
  await customer.locator('#f-address').fill('ул. Тестовая, 1');
  await customer.locator('.day').nth(1).click();
  await customer.locator('.slots .chip').first().click();
  await customer.getByText('Забрать и привезти ковры').click();
  await expectText(customer.locator('.bar .amount'), money(24000), 'total with pick-up');
  await customer.locator('#f-consent').check();
  await customer.getByRole('button', { name: 'Отправить заказ' }).click();
  const title = customer.getByRole('heading', { name: /Заказ №\d+ принят/ });
  await title.waitFor({ timeout: 15000 });
  const number = Number((await title.innerText()).match(/№(\d+)/)[1]);
  step(`order №${number} accepted`);

  // ---------------------------------------------------------------- owner
  const owner = await watchedPage(browser, 'owner', pageErrors);
  await owner.goto(`${BASE}/admin/`);
  step('owner signs in and finds the order among the new ones');
  await owner.locator('#l-email').fill(EMAIL);
  await owner.locator('#l-pass').fill(PASSWORD);
  await owner.getByRole('button', { name: 'Войти' }).click();
  const row = owner.locator('.o-row', { hasText: `№${number}` });
  await row.waitFor({ timeout: 15000 });
  await expectText(row.locator('.sum'), money(24000), 'order in the list');
  await row.click();
  await expectText(owner.locator('.big-num'), money(24000), 'order card total');
  step('confirms it');
  await owner.getByRole('button', { name: 'Подтвердить' }).click();
  await expectText(owner.locator('.status').first(), 'Подтверждён', 'status after confirming');

  step('raises the deep price of wool carpets to 1 500 ₸/m²');
  await owner.goto(`${BASE}/admin/#/prices`);
  await owner.locator('.ed-card input').first().waitFor();
  const woolCard = async () => {
    await owner.evaluate(() => {
      for (const input of document.querySelectorAll('.ed-card input')) {
        if (input.value === 'Шерсть') input.closest('.ed-card')?.setAttribute('data-e2e', 'wool');
      }
    });
    return owner.locator('[data-e2e=wool] label', { hasText: 'Глубокая' }).locator('input');
  };
  const deep = await woolCard();
  const before = await deep.inputValue();
  await deep.fill('1500');
  await owner.getByRole('button', { name: 'Сохранить' }).click();
  await owner.getByText('Цены сохранены.').waitFor();

  step('the customer sees the new price right away');
  await customer.getByRole('button', { name: 'Новый заказ' }).click();
  await customer.reload();
  await customer.getByRole('button', { name: /^Ковры/ }).click();
  await customer.getByRole('radio', { name: 'Шерсть' }).click();
  await customer.locator('#len').fill('4');
  await customer.locator('#wid').fill('2,5');
  await customer.getByRole('radio', { name: /Глубокая/ }).click();
  await expectText(customer.locator('.foot-total .amount'), money(15000), 'carpet line after the price change');

  step(`puts the price back (${before})`);
  const deepAgain = await woolCard();
  await deepAgain.fill(before);
  await owner.getByRole('button', { name: 'Сохранить' }).click();
  await owner.getByText('Цены сохранены.').waitFor();

  if (local) {
    // Only on the throwaway local copy: on a deployed copy this would switch on 2FA for the real owner.
    const shot = async (page, name) => {
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: false });
    };
    step('owner follows the reminder and turns on two-step sign-in');
    await owner.goto(`${BASE}/admin/#/orders`);
    const ordersHeading = owner.getByRole('heading', { name: 'Заказы' });
    await ordersHeading.waitFor();
    await owner.locator('.twofa-banner').waitFor();
    await shot(owner, '2fa-reminder');
    await owner.locator('.twofa-banner').click();
    const twofa = owner.locator('#twofa');
    await twofa.getByRole('button', { name: 'Включить', exact: true }).click();
    const secret = (await twofa.locator('.twofa-key').innerText()).replace(/\s/g, '');
    if (!/^[A-Z2-7]{32}$/.test(secret)) throw new Error(`unexpected secret format (${secret.length} characters)`);
    await twofa.locator('.qr').waitFor();
    await twofa.scrollIntoViewIfNeeded();
    await shot(owner, '2fa-setup');
    await twofa.locator('#tf-code').fill(totpAt(secret, Date.now()));
    await twofa.locator('#tf-pass').fill(PASSWORD);
    await twofa.getByRole('button', { name: 'Подтвердить' }).click();
    await twofa.getByText('Двухэтапный вход включён').waitFor();
    await shot(owner, '2fa-on');
    await owner.goto(`${BASE}/admin/#/orders`);
    await ordersHeading.waitFor();
    if (await owner.locator('.twofa-banner').count()) throw new Error('the 2FA reminder is still shown');

    step('signing in on another device now asks for the code');
    const phone = await watchedPage(browser, 'second device', pageErrors);
    await phone.goto(`${BASE}/admin/`);
    await phone.locator('#l-email').fill(EMAIL);
    await phone.locator('#l-pass').fill(PASSWORD);
    await phone.getByRole('button', { name: 'Войти' }).click();
    await phone.locator('#l-code').waitFor();
    await phone.locator('#l-code').fill('000000' === totpAt(secret, Date.now()) ? '111111' : '000000');
    await phone.getByRole('button', { name: 'Войти' }).click();
    await phone.getByText('Код не подошёл').waitFor();
    await shot(phone, '2fa-login-code');
    // The code used to switch 2FA on cannot be used again; the next one is accepted early (clock drift).
    await phone.locator('#l-code').fill(totpAt(secret, Date.now() + 30000));
    await phone.getByRole('button', { name: 'Войти' }).click();
    await phone.getByRole('heading', { name: 'Заказы' }).waitFor({ timeout: 15000 });
    if (await phone.locator('#l-code').count()) throw new Error('still on the sign-in form');
  }

  if (local && SHOWROOM) {
    const shot = async (page, name) => {
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: false });
    };
    step('a prospective buyer opens the demo cabinet from the sign-in page');
    const buyer = await watchedPage(browser, 'demo', pageErrors);
    await buyer.goto(`${BASE}/admin/`);
    await buyer.getByRole('button', { name: 'Открыть демо-кабинет' }).waitFor();
    await shot(buyer, 'demo-login');
    await buyer.getByRole('button', { name: 'Открыть демо-кабинет' }).click();
    await buyer.locator('.demo-banner').waitFor();
    await shot(buyer, 'demo-orders');

    step('the direct link /admin/#demo opens it too, without a password');
    const direct = await watchedPage(browser, 'demo link', pageErrors);
    await direct.goto(`${BASE}/admin/#demo`);
    await direct.locator('.demo-banner').waitFor();
    if ((await direct.evaluate(() => location.hash)) !== '#/orders') throw new Error('the #demo link was not cleared');

    step('the demo cabinet changes prices but not the owner account or notifications');
    await buyer.goto(`${BASE}/admin/#/prices`);
    await buyer.locator('.ed-card input').first().waitFor();
    const firstPrice = buyer.locator('.ed-card input[inputmode="numeric"]').first();
    await firstPrice.fill('999');
    await buyer.getByRole('button', { name: 'Сохранить' }).click();
    await buyer.getByText('Цены сохранены.').waitFor();
    await buyer.goto(`${BASE}/admin/#/settings`);
    await buyer.getByRole('heading', { name: 'Демо-данные' }).waitFor();
    if (await buyer.locator('#pw-cur').count()) throw new Error('the demo cabinet shows the password change');
    if (await buyer.locator('#twofa').count()) throw new Error('the demo cabinet shows two-step sign-in');
    if ((await buyer.getByText('В демо-кабинете это не настраивается').count()) !== 2) throw new Error('push and Telegram are not marked as unavailable');
    const refused = await buyer.evaluate(() =>
      fetch('/api/admin/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current: 'x', next: 'yyyyyyyy' }) }).then((r) => r.status),
    );
    if (refused !== 403) throw new Error(`the demo cabinet could reach the password change (${refused})`);
    await buyer.getByRole('heading', { name: 'Демо-данные' }).scrollIntoViewIfNeeded();
    await shot(buyer, 'demo-settings');

    step('"back to the sample" wipes the demo orders and prices');
    buyer.once('dialog', (d) => d.accept());
    await buyer.getByRole('button', { name: 'Вернуть к образцу сейчас' }).click();
    await buyer.getByText('Готово: демо как новое.').waitFor();
    const left = await buyer.evaluate(() => fetch('/api/admin/orders').then((r) => r.json()));
    if (left.orders.length !== 0) throw new Error(`orders left after the reset: ${left.orders.length}`);
    const sample = await buyer.evaluate(() => fetch('/api/catalog').then((r) => r.json()));
    if (JSON.stringify(sample.catalog).includes('999')) throw new Error('the demo price change survived the reset');
  }

  if (pageErrors.length) throw new Error(`page errors:\n${pageErrors.join('\n')}`);
  console.log('E2E passed');
}

try {
  await main();
} catch (e) {
  console.error(`E2E FAILED: ${e.message}`);
  process.exitCode = 1;
} finally {
  for (const fn of cleanup) await fn().catch(() => {});
}
