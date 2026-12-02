import type { Sql } from './db';
import { redact } from './log';
import { getKv, setKv } from './repo';

export interface TelegramChat {
  id: number;
  title: string;
}

export interface TelegramState {
  token: string;
  botUsername: string;
  linkCode: string;
  chats: TelegramChat[];
}

export class TelegramError extends Error {}

/** Calls the Bot API; throws TelegramError with Telegram's own description on failure. */
export async function tg<T>(fetchImpl: typeof fetch, token: string, method: string, body: unknown = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    // Deno's fetch errors quote the URL, and the URL holds the bot token.
    throw new TelegramError(`network: ${redact((e as Error).message)}`);
  }
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!data.ok) throw new TelegramError(data.description ?? `HTTP ${res.status}`);
  return data.result as T;
}

export const getTelegram = (sql: Sql) => getKv<TelegramState>(sql, 'telegram');

/** Checks the token with getMe and stores it with a fresh link code. Keeps linked chats if the bot is the same. */
export async function connectBot(sql: Sql, fetchImpl: typeof fetch, token: string): Promise<TelegramState> {
  const me = await tg<{ username?: string }>(fetchImpl, token, 'getMe');
  const previous = await getTelegram(sql);
  const code = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('');
  const state: TelegramState = {
    token,
    botUsername: me.username ?? '',
    linkCode: code,
    chats: previous?.token === token ? previous.chats : [],
  };
  await setKv(sql, 'telegram', state);
  return state;
}

interface Update {
  update_id: number;
  message?: { text?: string; chat: { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string } };
}

const chatTitle = (c: NonNullable<Update['message']>['chat']) =>
  c.title ?? ([c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id));

/** Links every chat that sent "/start <code>" (also "/start@bot <code>" in groups). Returns the newly linked chats. */
export async function linkChats(sql: Sql, fetchImpl: typeof fetch): Promise<TelegramChat[]> {
  const state = await getTelegram(sql);
  if (!state) return [];
  const updates = await tg<Update[]>(fetchImpl, state.token, 'getUpdates', { allowed_updates: ['message'], timeout: 0 });
  const found: TelegramChat[] = [];
  for (const u of updates) {
    const text = u.message?.text?.trim() ?? '';
    const [command, arg] = text.split(/\s+/);
    if (!command?.startsWith('/start') || arg !== state.linkCode || !u.message) continue;
    if (state.chats.some((c) => c.id === u.message?.chat.id) || found.some((c) => c.id === u.message?.chat.id)) continue;
    found.push({ id: u.message.chat.id, title: chatTitle(u.message.chat) });
  }
  if (updates.length > 0) {
    // Acknowledge what we have read so the next check starts clean.
    await tg(fetchImpl, state.token, 'getUpdates', { offset: updates[updates.length - 1].update_id + 1, timeout: 0 }).catch(() => {});
  }
  if (found.length > 0) await setKv(sql, 'telegram', { ...state, chats: [...state.chats, ...found] });
  return found;
}

export async function sendToChats(fetchImpl: typeof fetch, state: TelegramState, text: string, button?: { text: string; url: string }) {
  return Promise.allSettled(
    state.chats.map((chat) =>
      tg(fetchImpl, state.token, 'sendMessage', {
        chat_id: chat.id,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
      }),
    ),
  );
}

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
