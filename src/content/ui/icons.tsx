/** Inline icons. They take the text colour of whatever they sit in. */

export function LockIcon() {
  return (
    <svg class="pn-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2h.5A1.5 1.5 0 0 1 13.5 8.5v4A1.5 1.5 0 0 1 12 14H4a1.5 1.5 0 0 1-1.5-1.5v-4A1.5 1.5 0 0 1 4 7h.5Zm1.5 0h4V5a2 2 0 0 0-4 0v2Z" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg class="pn-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg class="pn-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>
      <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M6 3.5l4.5 4.5L6 12.5" />
    </svg>
  );
}

export function GearIcon() {
  // Eight identical teeth turned about the centre, so the gear is symmetric by construction.
  return (
    <svg class="pn-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="currentColor">
      {[0, 45, 90, 135, 180, 225, 270, 315].map((turn) => (
        <rect key={turn} x="6.6" y="0.8" width="2.8" height="3" rx="0.6" transform={`rotate(${turn} 8 8)`} />
      ))}
      <path fill-rule="evenodd" d="M8 2.8a5.2 5.2 0 1 0 0 10.4a5.2 5.2 0 0 0 0-10.4ZM8 5.7a2.3 2.3 0 1 1 0 4.6a2.3 2.3 0 0 1 0-4.6Z" />
    </svg>
  );
}

export function Spinner() {
  return <span class="pn-spinner" role="status" aria-label="Working" />;
}

export function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg class="pn-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8Z" />
      <circle cx="8" cy="8" r="2" />
      {off ? <path d="M2.5 2.5l11 11" /> : null}
    </svg>
  );
}
