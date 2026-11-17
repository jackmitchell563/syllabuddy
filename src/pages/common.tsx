/** Shared by the popup and the settings page. */
import { useEffect, useState } from 'preact/hooks';
import { send, type Broadcast } from '../shared/messages';
import { PROVIDERS } from '../shared/providers';
import type { Settings } from '../shared/types';

/** Current settings, kept up to date when they change anywhere. */
export function useSettings(): Settings | null {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    void send({ type: 'settings.get' }).then((r) => { if (r.ok) setSettings(r.data); });
    const onMessage = (msg: Broadcast) => { if (msg?.type === 'settings.changed') setSettings(msg.settings); };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, []);
  return settings;
}

export function lacksKey(s: Settings): boolean {
  return PROVIDERS[s.provider].needsKey && !s.hasKey;
}

/** An on/off switch: a real checkbox, announced as a switch. */
export function Switch(props: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <label class="pn-switch-row">
      <span class="pn-switch-label">{props.label}</span>
      <input
        class="pn-switch"
        type="checkbox"
        role="switch"
        checked={props.checked}
        onChange={(e) => props.onChange((e.target as HTMLInputElement).checked)}
      />
    </label>
  );
}
