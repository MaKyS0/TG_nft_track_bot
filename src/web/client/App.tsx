import { useEffect } from 'preact/hooks';
import { applyAccent } from '../accent';
import { lang, t } from '../i18n';
import { Checkout } from './Checkout';
import { Done, Privacy } from './Done';
import { Editor } from './Editor';
import { Home } from './Home';
import { catalog, company, editor, loadCatalog, loadFailed, privacyOpen, step } from './store';

export function App() {
  useEffect(() => {
    void loadCatalog({ changed: t('pricesChanged'), removed: t('removedItems') });
    const again = () => document.visibilityState === 'visible' && void loadCatalog({ changed: t('pricesChanged'), removed: t('removedItems') });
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

  if (!catalog.value) {
    return (
      <div class="col" style="padding-top:64px">
        {loadFailed.value ? (
          <div class="stack">
            <p>{t('loadError')}</p>
            <button type="button" class="btn btn-ghost" onClick={() => void loadCatalog({ changed: '', removed: '' })}>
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
      {step.value === 'done' ? <Done /> : step.value === 'checkout' ? <Checkout /> : <Home onPrivacy={() => (privacyOpen.value = true)} />}
      {editor.value && <Editor />}
      {privacyOpen.value && <Privacy onClose={() => (privacyOpen.value = false)} />}
    </>
  );
}
