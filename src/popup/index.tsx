/**
 * Toolbar popup (CONTEXT.md D14): the main on/off switch and a gear that opens the settings page.
 * Nothing else lives here, except one line when no API key is saved (D15).
 */
import { render } from 'preact';
import { NAME, copy } from '../shared/copy';
import { send } from '../shared/messages';
import { GearIcon } from '../content/ui/icons';
import { Switch, lacksKey, useSettings } from '../pages/common';

function openSettings() {
  void chrome.runtime.openOptionsPage();
  window.close();
}

function Popup() {
  const settings = useSettings();
  if (!settings) return null;
  return (
    <div class="pn-pop">
      <div class="pn-pop-head">
        <span class="pn-pop-name">{NAME}</span>
        <button type="button" class="pn-iconbtn" aria-label={copy.settings} title={copy.settings} onClick={openSettings}>
          <GearIcon />
        </button>
      </div>
      <Switch label={copy.popupSwitch} checked={settings.enabled} onChange={(enabled) => void send({ type: 'settings.set', patch: { enabled } })} />
      {lacksKey(settings) ? (
        <p class="pn-warn">
          {copy.needKeyPopup}{' '}
          <button type="button" class="pn-link" onClick={openSettings}>{copy.openSettings}</button>
        </p>
      ) : null}
    </div>
  );
}

render(<Popup />, document.getElementById('root')!);
