/**
 * The syllabus drop zone at the top of the grades page (CONTEXT.md D7, D14, D15).
 * Only one banner exists at a time; the page picks which.
 */
import { useRef, useState } from 'preact/hooks';
import { copy } from '../../shared/copy';
import type { AppError } from '../../shared/types';
import { KeyWarning } from '../ui/Consent';
import { LinkButton } from '../ui/controls';

export const ACCEPT = '.pdf,.docx,.txt,.md,.html,.htm,image/png,image/jpeg';


/** Drag-and-drop upload, shown when no syllabus was found or the file could not be read. */
export function UploadZone({ error, onFile }: { error: AppError | null; onFile: (file: File) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      class={`pn-drop${over ? ' pn-drop-over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer?.files?.[0];
        if (file) onFile(file);
      }}
    >
      <div class="pn-drop-title">
        {copy.dropTitle} <LinkButton onClick={() => input.current?.click()}>{copy.dropChoose}</LinkButton>
      </div>
      <div class="pn-drop-hint">{copy.dropHint}</div>
      {error ? (
        error.code === 'no-key' ? <KeyWarning text={copy.needKeyCourse} /> : <div class={`pn-drop-why${error.code === 'not-found' ? '' : ' pn-danger'}`}>{error.message}</div>
      ) : null}
      <input
        ref={input}
        type="file"
        hidden
        accept={ACCEPT}
        onChange={(e) => {
          const el = e.target as HTMLInputElement;
          if (el.files?.[0]) onFile(el.files[0]);
          el.value = '';
        }}
      />
    </div>
  );
}
