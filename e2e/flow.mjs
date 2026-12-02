// End-to-end: a customer orders food, follows it on the private order page, the owner starts cooking it, takes a dish
// off the menu and uploads a photo, and the customer sees each change.
// Pages must load under the Content-Security-Policy without a single violation. In local mode the owner also
// turns on two-step sign-in and signs in again with a code from the "authenticator app".
//
//   node e2e/flow.mjs                      starts the built server (dist/, dist-server/) on a throwaway database
//   E2E_SHOWROOM=1 node e2e/flow.mjs       the same as a showroom, plus the demo cabinet (entrance, limits, reset)
//   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… node e2e/flow.mjs     runs against a deployed copy
//
// Local mode needs TEST_DATABASE_URL (default postgres://postgres:postgres@localhost:5432/postgres) and `npm run build`.
// The menu change is reverted, and photos are only uploaded locally, so a deployed copy keeps its menu.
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
const pages = [];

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
  pages.push([name, page]);
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && /CSP violation|Content Security Policy/i.test(m.text())) errors.push(`${name}: ${m.text()}`);
  });
  return page;
}

async function startLocal() {
  const base = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
  const name = `food_e2e_${Date.now()}`;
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
  step('customer opens Margarita, picks 40 cm with double cheese and adds it');
  await customer.getByRole('button', { name: 'Маргарита', exact: true }).click();
  const sheet = customer.getByRole('dialog', { name: 'Маргарита' });
  await sheet.getByRole('radio', { name: /40 см/ }).check();
  await sheet.getByText('Двойной сыр').click();
  await expectText(sheet.locator('.add-btn .num'), money(4400), 'dish sheet price');
  await sheet.getByRole('button', { name: /Добавить в корзину/ }).click();
  await sheet.waitFor({ state: 'detached' });

  step('adds beshbarmak with the quick "+" button');
  await customer.getByRole('button', { name: 'Добавить Бешбармак', exact: true }).click();
  await expectText(customer.locator('.cart-btn .amount'), money(8300), 'cart bar');

  step('checks out: delivery to the centre (+600 ₸), cash with change from 10 000');
  await customer.locator('.cart-btn').click();
  await customer.getByRole('heading', { name: 'Оформление заказа' }).waitFor();
  await customer.locator('#f-zone').getByText('Центр').click();
  await customer.locator('#f-address').fill('ул. Тестовая, 1, кв. 5');
  if (await customer.locator('#f-when').count()) {
    // The café is closed right now: the order goes for the first time on offer.
    await customer.locator('#f-when').selectOption({ index: 1 });
  }
  await customer.locator('#f-payment').getByText('Наличными').click();
  await customer.locator('#f-change').fill('10000');
  await customer.locator('#f-name').fill('Тест Е2Е');
  await customer.locator('#f-phone').fill('8 701 000 00 01');
  await expectText(customer.locator('.totals .grand .num'), money(8900), 'total with delivery');
  await customer.locator('#f-consent').check();
  await customer.locator('.bar').getByRole('button', { name: /Заказать/ }).click();
  const title = customer.getByRole('heading', { name: /Заказ №\d+/ });
  await title.waitFor({ timeout: 15000 });
  const number = Number((await title.innerText()).match(/№(\d+)/)[1]);
  const trackUrl = customer.url();
  if (!/#\/order\/[A-Za-z0-9_-]{43}$/.test(trackUrl)) throw new Error(`no private order link: ${trackUrl}`);
  await expectText(customer.locator('.track-status'), 'Принят', 'status on the order page');
  step(`order №${number} accepted, the customer is on its private page`);

  // ---------------------------------------------------------------- owner
  const owner = await watchedPage(browser, 'owner', pageErrors);
  await owner.goto(`${BASE}/admin/`);
  step('owner signs in and finds the order among the new ones');
  await owner.locator('#l-email').fill(EMAIL);
  await owner.locator('#l-pass').fill(PASSWORD);
  await owner.getByRole('button', { name: 'Войти' }).click();
  const row = owner.locator('.o-row', { hasText: `№${number}` });
  await row.waitFor({ timeout: 15000 });
  await expectText(row.locator('.sum'), money(8900), 'order in the list');
  await row.click();
  await expectText(owner.locator('.big-num'), money(8900), 'order card total');
  await owner.getByText('Маргарита, 40 см').waitFor();
  await owner.getByText(/сдача с 10/).waitFor();
  step('starts cooking it');
  await owner.getByRole('button', { name: 'Начать готовить' }).click();
  await expectText(owner.locator('.status').first(), 'Готовится', 'status after starting');

  step('the customer sees "cooking" on the order page');
  await customer.reload();
  await expectText(customer.locator('.track-status'), 'Готовится', 'status on the order page after the change');

  step('owner marks beshbarmak as out of stock');
  await owner.goto(`${BASE}/admin/#/menu`);
  const beshRow = owner.locator('.ed-dish-row', { hasText: 'Бешбармак' });
  await beshRow.waitFor();
  await beshRow.getByText('В наличии').click();
  await owner.getByRole('button', { name: 'Сохранить' }).click();
  await owner.getByText('Меню сохранено.').waitFor();

  step('the customer sees it greyed out right away');
  await customer.getByRole('button', { name: 'Новый заказ' }).click();
  await customer.reload();
  const besh = customer.getByRole('button', { name: 'Бешбармак', exact: true });
  await besh.waitFor();
  // The page first shows its saved copy of the menu, then the fresh one: give the fresh one up to 10 s.
  for (let i = 0; i < 50 && !(await besh.isDisabled()); i++) await new Promise((r) => setTimeout(r, 200));
  if (!(await besh.isDisabled())) throw new Error('an out-of-stock dish can still be opened');

  step('puts beshbarmak back on');
  await beshRow.getByText('В наличии').click();
  await owner.getByRole('button', { name: 'Сохранить' }).click();
  await owner.getByText('Меню сохранено.').waitFor();

  if (local) {
    step('owner uploads a new photo for Caesar salad; the customer sees it');
    const caesar = owner.locator('.ed-dish', { hasText: 'Цезарь с курицей' });
    await caesar.locator('.ed-dish-head').click();
    await caesar.locator('input[type=file]').setInputFiles('public/icons/icon-512.png');
    await caesar.locator('.ed-photo img[src^="/api/img/"]').waitFor({ timeout: 15000 });
    await owner.getByRole('button', { name: 'Сохранить' }).click();
    await owner.getByText('Меню сохранено.').waitFor();
    await customer.reload();
    const photo = customer.getByRole('button', { name: 'Цезарь с курицей', exact: true }).locator('img');
    const src = await photo.getAttribute('src');
    if (!src?.startsWith('/api/img/')) throw new Error(`the new photo is not on the menu: ${src}`);
    const img = await customer.request.get(`${BASE}${src}`);
    if (!img.ok() || !/^image\/(webp|jpeg|png)$/.test(img.headers()['content-type'] ?? '')) throw new Error('the uploaded photo is not served as an image');
  }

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

    step('the demo cabinet changes the menu but not the owner account or notifications');
    await buyer.goto(`${BASE}/admin/#/menu`);
    const demoDish = buyer.locator('.ed-dish-row', { hasText: 'Плов' });
    await demoDish.waitFor();
    await demoDish.getByText('В наличии').click();
    await buyer.getByRole('button', { name: 'Сохранить' }).click();
    await buyer.getByText('Меню сохранено.').waitFor();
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

    step('"back to the sample" wipes the demo orders and menu changes');
    buyer.once('dialog', (d) => d.accept());
    await buyer.getByRole('button', { name: 'Вернуть к образцу сейчас' }).click();
    await buyer.getByText('Готово: демо как новое.').waitFor();
    const left = await buyer.evaluate(() => fetch('/api/admin/orders').then((r) => r.json()));
    if (left.orders.length !== 0) throw new Error(`orders left after the reset: ${left.orders.length}`);
    const sample = await buyer.evaluate(() => fetch('/api/catalog').then((r) => r.json()));
    if (!sample.catalog.dishes.find((d) => d.id === 'plov')?.available) throw new Error('the demo menu change survived the reset');
  }

  if (pageErrors.length) throw new Error(`page errors:\n${pageErrors.join('\n')}`);
  console.log('E2E passed');
}

try {
  await main();
} catch (e) {
  console.error(`E2E FAILED: ${e.message.split("\nCall log")[0]}`);
  if (process.env.SHOTS_DIR) for (const [name, page] of pages) await page.screenshot({ path: `${process.env.SHOTS_DIR}/failed-${name.replace(/\W+/g, '-')}.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  for (const fn of cleanup) await fn().catch(() => {});
}
