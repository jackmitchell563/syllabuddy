/**
 * Settings page (CONTEXT.md D14, D15): every option in one place.
 * The API key is written to the background and never read back; the page only knows whether one is saved.
 */
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { NAME, copy, providerLabel } from '../shared/copy';
import { send } from '../shared/messages';
import { PROVIDERS, PROVIDER_ORDER } from '../shared/providers';
import type { ProviderId, Settings } from '../shared/types';
import { Switch, lacksKey, useSettings } from '../pages/common';

type Result = { kind: 'ok' | 'error'; text: string } | null;

/** Chrome only lets the extension call hosts it has permission for; a custom server address needs asking. */
async function allowHost(url: string): Promise<boolean> {
  let origin: string;
  try { origin = new URL(url).origin; } catch { return false; }
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  // Must run inside the click handler: Chrome requires a user gesture.
  return chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
}

function ModelSection({ settings }: { settings: Settings }) {
  const [provider, setProvider] = useState<ProviderId>(settings.provider);
  const [key, setKey] = useState('');
  const [server, setServer] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const info = PROVIDERS[provider];
  const savedKey = settings.provider === provider && settings.hasKey && info.needsKey;

  // Switching provider shows that provider's own saved model, not the previous one's.
  useEffect(() => {
    setModel(settings.provider === provider ? settings.model : '');
    setModels([]);
    setKey('');
    setResult(null);
  }, [provider]);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    if (!info.needsKey && !(await allowHost(server.trim()))) {
      setBusy(false);
      setResult({ kind: 'error', text: "That server address can't be used. Check it and allow access when Chrome asks." });
      return;
    }
    await send({ type: 'settings.set', patch: { provider, ...(info.needsKey ? {} : { baseUrl: server.trim() }) } });
    await send({ type: 'settings.set', patch: { model: model.trim() } });
    if (info.needsKey && key.trim()) await send({ type: 'settings.setKey', provider, key: key.trim() });
    setKey('');

    const check = await send({ type: 'provider.check' });
    setBusy(false);
    if (!check.ok) { setResult({ kind: 'error', text: check.error.message }); return; }
    if (check.data.models.length) setModels(check.data.models);
    if (check.data.ok) setResult({ kind: 'ok', text: info.needsKey ? copy.optSaved : copy.optSavedLocal });
    else setResult({ kind: 'error', text: check.data.error?.message ?? copy.optSavedUnchecked });
  };

  const options = models.length && model && !models.includes(model) ? [model, ...models] : models;

  return (
    <section class="pn-sec">
      <h2>{copy.optModel}</h2>
      <div class="pn-form">
        <label class="pn-f">
          <span>{copy.optProvider}</span>
          <select value={provider} onChange={(e) => setProvider((e.target as HTMLSelectElement).value as ProviderId)}>
            {PROVIDER_ORDER.map((id) => <option key={id} value={id}>{providerLabel[id]}</option>)}
          </select>
        </label>
        {info.needsKey ? (
          <label class="pn-f">
            <span>
              {copy.optKey}
              {info.keyUrl ? <a class="pn-link pn-f-aside" href={info.keyUrl} target="_blank" rel="noopener noreferrer">{copy.consentGetKey}</a> : null}
            </span>
            <input
              type="password"
              value={key}
              autocomplete="off"
              spellcheck={false}
              placeholder={savedKey ? 'A key is saved. Paste a new one to replace it.' : copy.consentKeyPlaceholder}
              onInput={(e) => setKey((e.target as HTMLInputElement).value)}
            />
          </label>
        ) : (
          <label class="pn-f">
            <span>{copy.optServer}</span>
            <input type="url" value={server} spellcheck={false} onInput={(e) => setServer((e.target as HTMLInputElement).value)} />
          </label>
        )}
        <label class="pn-f">
          <span>{copy.optModelName}</span>
          {options.length ? (
            <select value={model} onChange={(e) => setModel((e.target as HTMLSelectElement).value)}>
              {!model ? <option value="">{info.defaultModel ? `Default (${info.defaultModel})` : 'Choose a model'}</option> : null}
              {options.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          ) : (
            <input
              type="text"
              value={model}
              spellcheck={false}
              placeholder={info.defaultModel ? `Default: ${info.defaultModel}` : 'Model name'}
              onInput={(e) => setModel((e.target as HTMLInputElement).value)}
            />
          )}
        </label>
        <div class="pn-actions">
          <button type="button" class="pn-btn pn-btn-primary" onClick={save} disabled={busy}>{copy.optSave}</button>
          <span class={`pn-result${result?.kind === 'error' ? ' pn-result-error' : ''}`} role="status">{busy ? 'Checking…' : result?.text ?? ''}</span>
        </div>
      </div>
    </section>
  );
}

function Options() {
  const settings = useSettings();
  if (!settings) return null;
  const set = (patch: Partial<Omit<Settings, 'hasKey'>>) => void send({ type: 'settings.set', patch });
  return (
    <main class="pn-page">
      <h1>{NAME}</h1>
      {lacksKey(settings) ? <p class="pn-warn" role="status">{copy.needKeyOptions}</p> : null}
      <section class="pn-sec">
        <Switch label={copy.popupSwitch} checked={settings.enabled} onChange={(enabled) => set({ enabled })} />
      </section>
      <ModelSection settings={settings} />
      <section class="pn-sec">
        <h2>{copy.optHome}</h2>
        <Switch label={copy.optBanner} checked={settings.homeBanner} onChange={(homeBanner) => set({ homeBanner })} />
        <Switch label={copy.optHideWelcome} checked={settings.hideWelcome} onChange={(hideWelcome) => set({ hideWelcome })} />
      </section>
      <p class="pn-privacy">{copy.optPrivacy}</p>
    </main>
  );
}

render(<Options />, document.getElementById('root')!);
