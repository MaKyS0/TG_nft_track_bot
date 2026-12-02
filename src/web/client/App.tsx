import { useEffect, useState } from 'preact/hooks';
import { applyAccent } from '../accent';
import { lang, t } from '../i18n';
import { Checkout } from './Checkout';
import { DishSheet } from './DishSheet';
import { Menu } from './Menu';
import { Privacy, Track } from './Track';
import { catalog, company, loadCatalog, loadFailed, privacyOpen, sheet, step } from './store';

/** "#/order/<token>": the customer's private status page. */
function useTrackToken(): string | null {
  const read = () => /^#\/order\/([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1] ?? null;
  const [token, setToken] = useState(read());
  useEffect(() => {
    const on = () => {
      setToken(read());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return token;
}

export function App() {
  const token = useTrackToken();
  useEffect(() => {
    void loadCatalog(t('menuChanged'));
    const again = () => document.visibilityState === 'visible' && void loadCatalog(t('menuChanged'));
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, []);

  const co = company.value;
  useEffect(() => {
    if (!co) return;
    applyAccent(co.accent);
    document.title = co.name;
    if (co.logoVersion) document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', `/api/asset/icon-180?v=${co.logoVersion}`);
  }, [co?.accent, co?.name, co?.logoVersion]);

  useEffect(() => {
    document.documentElement.lang = lang.value;
  }, [lang.value]);

  if (token) return <Track token={token} />;

  if (!catalog.value) {
    return (
      <div class="col" style="padding-top:64px">
        {loadFailed.value ? (
          <div class="stack">
            <p>{t('loadError')}</p>
            <button type="button" class="btn btn-ghost" onClick={() => void loadCatalog(t('menuChanged'))}>
              {t('retry')}
            </button>
          </div>
        ) : (
          <span class="spinner" style="color:var(--ink-3)" aria-label="…" />
        )}
      </div>
    );
  }

  return (
    <>
      {step.value === 'checkout' ? <Checkout /> : <Menu />}
      {sheet.value && <DishSheet />}
      {privacyOpen.value && <Privacy onClose={() => (privacyOpen.value = false)} />}
    </>
  );
}
