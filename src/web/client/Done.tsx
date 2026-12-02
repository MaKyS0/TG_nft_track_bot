import { Check } from 'lucide-preact';
import { formatMoney, l10n } from '../../shared/format';
import { Sheet } from '../components/ui';
import { ChatPhoneIcon } from '../icons';
import { lang, t } from '../i18n';
import { company, lastOrder, step } from './store';

export function Done() {
  const order = lastOrder.value;
  const co = company.value;
  if (!order) return null;
  const total = formatMoney(order.total);
  const wa = co?.whatsapp ? `https://wa.me/${co.whatsapp}?text=${encodeURIComponent(t('waMessage', { number: order.number, total }))}` : null;
  return (
    <div class="page">
      <div class="col narrow done">
        <div class="stamp" aria-hidden="true">
          <Check size={40} strokeWidth={2.2} />
        </div>
        <h1>{t('doneTitle', { number: order.number })}</h1>
        <p class="muted" style="margin-top:12px;max-width:36ch">
          {t('doneText')}
        </p>
        <p style="margin-top:20px" class="small muted">
          {t('doneTotal', { total })}
        </p>
        <div class="done-actions">
          {wa && (
            <a class="btn btn-primary btn-block" href={wa} target="_blank" rel="noopener">
              <ChatPhoneIcon /> {t('writeWhatsapp')}
            </a>
          )}
          <button
            type="button"
            class="btn btn-ghost btn-block"
            onClick={() => {
              lastOrder.value = null;
              step.value = 'items';
            }}
          >
            {t('newOrder')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Privacy({ onClose }: { onClose: () => void }) {
  const co = company.value;
  const L = lang.value;
  return (
    <Sheet title={t('privacyTitle')} onClose={onClose} closeLabel={t('close')}>
      <div class="privacy">
        <p>{t('privacyText1', { company: co?.name ?? '' })}</p>
        <p>{t('privacyText2')}</p>
        <p>{t('privacyText3')}</p>
        {co?.phone && (
          <p>
            <a href={`tel:+${co.phone}`}>{`+${co.phone}`}</a>
          </p>
        )}
        {co && l10n(co.hours, L) && <p class="tiny">{l10n(co.hours, L)}</p>}
      </div>
    </Sheet>
  );
}
