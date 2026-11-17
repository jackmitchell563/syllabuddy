/**
 * First-visit notice (CONTEXT.md D14, D15) and the "no key" line.
 * Nothing is read from Brightspace and nothing is sent anywhere until "Turn on" is clicked.
 *
 * The API key is never typed here: anything in Brightspace's page can be read by the page's own
 * scripts. The key is entered on the extension's settings page, which opens when it is needed.
 */
import { useState } from 'preact/hooks';
import { copy, errorText } from '../../shared/copy';
import { send } from '../../shared/messages';
import { PROVIDERS } from '../../shared/providers';
import type { Settings } from '../../shared/types';
import { Button, LinkButton, openSettings } from './controls';

/** True when the chosen provider cannot be called: it needs a key and none is saved. */
export function lacksKey(settings: Settings): boolean {
  return PROVIDERS[settings.provider].needsKey && !settings.hasKey;
}

export function Consent({ settings }: { settings: Settings }) {
  const [busy, setBusy] = useState(false);
  const turnOn = async () => {
    if (busy) return;
    setBusy(true);
    await send({ type: 'settings.set', patch: { consent: true } });
    // First-time setup: the student is taken straight to where the key goes (D15).
    if (lacksKey(settings)) openSettings();
    setBusy(false);
  };
  return (
    <div class="pn-notice">
      <div class="pn-notice-text">{copy.consentBody}</div>
      <Button primary onClick={turnOn} disabled={busy}>{copy.consentTurnOn}</Button>
    </div>
  );
}

/** One line saying a key is needed, with the way to fix it. `text` defaults to the generic no-key error. */
export function KeyWarning({ text }: { text?: string }) {
  return (
    <div class="pn-line">
      {text ?? errorText['no-key']} <LinkButton onClick={openSettings}>{copy.openSettings}</LinkButton>
    </div>
  );
}
