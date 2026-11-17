/**
 * The rules component (CONTEXT.md D8, D8b, D9, D14).
 *
 * Setup mode: one row per rule, each confirmable or editable, plus "Confirm all". Rules the model was
 * unsure about come first, tinted, each with its question; "Confirm all" never covers them (D9).
 * Changes proposed from announcements are listed the same way.
 * Once everything is confirmed it shrinks to a collapsed "Rules" line.
 * "Replace syllabus" is always available and asks in our own modal, never a browser dialog.
 */
import { useRef, useState } from 'preact/hooks';
import { copy, noteKindLabel } from '../../shared/copy';
import { describeRule } from '../../shared/describe';
import { send, type Request } from '../../shared/messages';
import { flagged, pending } from '../../shared/rules';
import type { CourseState, Cutoff, NoteCategory, Proposal, Rule, RuleBody } from '../../shared/types';
import { Button, LinkButton, Modal, NumberField, SelectField, TextField } from '../ui/controls';
import { CheckIcon, Chevron } from '../ui/icons';

/** One special rule per group in the editor. A rule read from the syllabus can carry more than one; saving the editor keeps the one shown. */
type Special = 'none' | 'drop' | 'best' | 'extra' | 'points' | 'cap' | 'min';

function bodyOf(rule: Rule): RuleBody {
  const { id: _id, confirmed: _c, origin: _o, source: _s, flag: _f, ...body } = rule;
  return body as RuleBody;
}

/** The syllabus sentence behind a rule. Also used by the table's group headings. */
export function RuleQuote({ rule }: { rule: Rule }) {
  if (!rule.source?.quote) return null;
  return (
    <div class="pn-quote">
      “{rule.source.quote}”{rule.source.page != null ? <span class="pn-muted"> · {copy.page(rule.source.page)}</span> : null}
    </div>
  );
}

// ───────────────────────── editor ─────────────────────────

function RuleEditor(props: { rule: Rule; itemNames: string[]; onSave: (body: RuleBody) => void; onCancel: () => void; onRemove: () => void }) {
  const [draft, setDraft] = useState<RuleBody>(() => bodyOf(props.rule));
  const [dropCount, setDropCount] = useState(() => (props.rule.kind === 'group' && props.rule.dropLowest > 0 ? props.rule.dropLowest : 1));

  let fields;
  let valid = true;
  if (draft.kind === 'group') {
    const special: Special = draft.extraCredit ? 'extra' : draft.dropLowest > 0 ? 'drop' : draft.keepBest ? 'best' : draft.minToPass ? 'min' : draft.cap ? 'cap' : draft.mode === 'points' ? 'points' : 'none';
    const setSpecial = (s: Special) =>
      setDraft({
        ...draft,
        extraCredit: s === 'extra',
        dropLowest: s === 'drop' ? dropCount : 0,
        mode: s === 'points' ? 'points' : 'equal',
        keepBest: s === 'best' ? draft.keepBest || Math.max(1, (draft.count ?? 2) - 1) : 0,
        cap: s === 'cap',
        minToPass: s === 'min' ? draft.minToPass || 50 : 0,
      });
    valid = draft.name.trim().length > 0 && draft.weight >= 0;
    fields = (
      <>
        <TextField label={copy.fieldName} value={draft.name} onInput={(name) => setDraft({ ...draft, name })} />
        <NumberField label={copy.fieldWeight} suffix="%" min={0} max={200} value={draft.weight} onInput={(w) => setDraft({ ...draft, weight: w ?? 0 })} />
        <NumberField label={copy.fieldCount} min={1} step={1} value={draft.count} onInput={(count) => setDraft({ ...draft, count: count != null ? Math.max(1, Math.round(count)) : null })} />
        <SelectField<Special>
          label={copy.fieldSpecial}
          value={special}
          options={[
            { value: 'none', label: copy.specialNone },
            { value: 'drop', label: copy.specialDrop },
            { value: 'best', label: copy.specialBest },
            { value: 'extra', label: copy.specialExtra },
            { value: 'points', label: copy.specialPoints },
            { value: 'cap', label: copy.specialCap },
            { value: 'min', label: copy.specialMin },
          ]}
          onChange={setSpecial}
        />
        {special === 'drop' ? (
          <NumberField
            label={copy.fieldDropCount}
            min={1}
            step={1}
            value={draft.dropLowest}
            onInput={(n) => { const k = Math.max(1, Math.round(n ?? 1)); setDropCount(k); setDraft({ ...draft, dropLowest: k }); }}
          />
        ) : null}
        {special === 'best' ? (
          <NumberField label={copy.fieldBestCount} min={1} step={1} value={draft.keepBest ?? 1} onInput={(n) => setDraft({ ...draft, keepBest: Math.max(1, Math.round(n ?? 1)) })} />
        ) : null}
        {special === 'min' ? (
          <NumberField label={copy.fieldMinToPass} suffix="%" min={1} max={100} value={draft.minToPass ?? 50} onInput={(n) => setDraft({ ...draft, minToPass: Math.min(100, Math.max(1, n ?? 50)) })} />
        ) : null}
      </>
    );
  } else if (draft.kind === 'weights') {
    valid = draft.weights.every((w) => w.weight >= 0);
    fields = (
      <>
        {draft.weights.map((w, n) => (
          <NumberField
            key={w.group}
            label={w.group}
            suffix="%"
            min={0}
            max={200}
            value={w.weight}
            onInput={(v) => setDraft({ ...draft, weights: draft.weights.map((x, m) => (m === n ? { ...x, weight: v ?? 0 } : x)) })}
          />
        ))}
      </>
    );
  } else if (draft.kind === 'scale') {
    const set = (letter: string, min: number | null) =>
      setDraft({ ...draft, isDefault: false, cutoffs: draft.cutoffs.map((c: Cutoff) => (c.letter === letter ? { ...c, min: min ?? c.min } : c)) });
    fields = (
      <div class="pn-edit-scale">
        {draft.cutoffs.map((c) => (
          <NumberField key={c.letter} label={c.letter} min={0} max={100} value={c.min} onInput={(v) => set(c.letter, v)} />
        ))}
        <SelectField<'none' | 'nearest' | 'up'>
          label={copy.fieldRound}
          value={draft.round ?? 'none'}
          options={[{ value: 'none', label: copy.roundNone }, { value: 'nearest', label: copy.roundNearest }, { value: 'up', label: copy.roundUp }]}
          onChange={(round) => setDraft({ ...draft, round: round === 'none' ? undefined : round })}
        />
      </div>
    );
  } else if (draft.kind === 'replace') {
    const names = Array.from(new Set([draft.target, draft.with, ...props.itemNames])).filter(Boolean);
    const opts = names.map((n) => ({ value: n, label: n }));
    fields = (
      <>
        <SelectField label={copy.fieldReplaceTarget} value={draft.target} options={opts} onChange={(target) => setDraft({ ...draft, target })} />
        <SelectField label={copy.fieldReplaceWith} value={draft.with} options={opts} onChange={(w) => setDraft({ ...draft, with: w })} />
        <SelectField<'higher' | 'excused'>
          label={copy.fieldSpecial}
          value={draft.when}
          options={[{ value: 'higher', label: copy.replaceIfHigher }, { value: 'excused', label: copy.replaceIfExcused }]}
          onChange={(when) => setDraft({ ...draft, when })}
        />
      </>
    );
  } else {
    valid = draft.text.trim().length > 0;
    fields = (
      <>
        <SelectField<NoteCategory>
          label={copy.fieldNoteKind}
          value={draft.category}
          options={(Object.keys(noteKindLabel) as NoteCategory[]).map((k) => ({ value: k, label: noteKindLabel[k] }))}
          onChange={(category) => setDraft({ ...draft, category })}
        />
        <span class="pn-edit-wide">
          <TextField label={copy.fieldText} value={draft.text} onInput={(text) => setDraft({ ...draft, text })} />
        </span>
      </>
    );
  }

  return (
    <form class="pn-edit" onSubmit={(e) => { e.preventDefault(); if (valid) props.onSave(draft); }}>
      <div class="pn-edit-fields">{fields}</div>
      <RuleQuote rule={props.rule} />
      <div class="pn-edit-actions">
        <Button primary small type="submit" disabled={!valid}>{copy.confirm}</Button>
        <Button small onClick={props.onCancel}>{copy.cancel}</Button>
        <span class="pn-edit-remove"><LinkButton onClick={props.onRemove}>{copy.remove}</LinkButton></span>
      </div>
    </form>
  );
}

// ───────────────────────── the component ─────────────────────────

export function Rules(props: { course: CourseState; itemNames: string[]; onReplace: (file: File) => void; editing: string | null; onEditing: (id: string | null) => void }) {
  const { course, editing, onEditing } = props;
  const policy = course.policy!;
  const ou = course.ou;
  const waiting = pending(policy);
  const flags = flagged(policy);
  const proposals = course.proposals.filter((p) => p.status === 'open');
  const setup = waiting.length > 0 || proposals.length > 0;
  const [expanded, setExpanded] = useState(false);
  const [quoteFor, setQuoteFor] = useState<string | null>(null);
  const [replaceWith, setReplaceWith] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const open = setup || expanded || editing != null;

  const act = (req: Request) => void send(req);
  const canConfirmAll = policy.rules.some((r) => !r.confirmed && !r.flag);

  const heading = waiting.length > 0
    ? copy.rulesSetup(waiting.length)
    : `${copy.rulesTitle} · ${copy.rulesChanges(proposals.length)}`;

  const editor = (rule: Rule) => (
    <RuleEditor
      rule={rule}
      itemNames={props.itemNames}
      onSave={(body) => { act({ type: 'rule.update', ou, ruleId: rule.id, body }); onEditing(null); }}
      onCancel={() => onEditing(null)}
      onRemove={() => { act({ type: 'rule.remove', ou, ruleId: rule.id }); onEditing(null); }}
    />
  );

  const flagRow = (rule: Rule) => (
    <li key={rule.id} class="pn-rule pn-rule-flag">
      {editing === rule.id ? editor(rule) : (
        <>
          <div class="pn-flag-q">{rule.flag!.question}</div>
          <RuleQuote rule={rule} />
          <div class="pn-flag-actions">
            {rule.flag!.options.map((o, i) => (
              <Button
                key={i}
                small
                onClick={() => (o.body || o.remove ? act({ type: 'rule.answer', ou, ruleId: rule.id, option: i }) : onEditing(rule.id))}
              >
                {o.label}
              </Button>
            ))}
            <LinkButton onClick={() => onEditing(rule.id)}>{copy.edit}</LinkButton>
          </div>
        </>
      )}
    </li>
  );

  const proposalRow = (p: Proposal) => (
    <li key={p.id} class="pn-rule pn-rule-flag">
      <div class="pn-flag-q">{p.text}</div>
      <div class="pn-quote">
        “{p.quote}”<span class="pn-muted"> · {copy.fromAnnouncement}{p.announcedAt ? `, ${p.announcedAt}` : ''}</span>
      </div>
      <div class="pn-flag-actions">
        <Button small onClick={() => act({ type: 'proposal.resolve', ou, id: p.id, accept: true })}>{copy.accept}</Button>
        <Button small onClick={() => act({ type: 'proposal.resolve', ou, id: p.id, accept: false })}>{copy.dismiss}</Button>
      </div>
    </li>
  );

  const ruleRow = (rule: Rule) => (
    <li key={rule.id} class="pn-rule">
      {editing === rule.id ? editor(rule) : (
        <>
          <div class="pn-rule-line">
            <span class="pn-rule-text">{describeRule(bodyOf(rule))}</span>
            <span class="pn-rule-actions">
              {rule.source?.quote ? (
                <button
                  type="button"
                  class="pn-link pn-rule-page"
                  aria-expanded={quoteFor === rule.id}
                  aria-label={copy.showQuote}
                  onClick={() => setQuoteFor(quoteFor === rule.id ? null : rule.id)}
                >
                  {rule.source.page != null ? copy.page(rule.source.page) : 'source'}
                </button>
              ) : null}
              {rule.confirmed ? (
                <span class="pn-rule-ok" title={copy.confirmed}><CheckIcon /><span class="pn-sr">{copy.confirmed}</span></span>
              ) : (
                <LinkButton onClick={() => act({ type: 'rule.confirm', ou, ruleId: rule.id })}>{copy.confirm}</LinkButton>
              )}
              <LinkButton onClick={() => onEditing(rule.id)}>{copy.edit}</LinkButton>
            </span>
          </div>
          {quoteFor === rule.id ? <RuleQuote rule={rule} /> : null}
        </>
      )}
    </li>
  );

  return (
    <section class={`pn-rules${setup ? ' pn-rules-setup' : ''}`} aria-label={copy.rulesTitle}>
      <div class="pn-rules-head">
        {setup ? (
          <span class="pn-rules-title">
            {heading}
            {waiting.length > 0 ? (
              <span class="pn-rules-legend"> ({copy.rulesLegend} <span class="pn-swatch">{copy.rulesLegendColor}</span>)</span>
            ) : null}
          </span>
        ) : (
          <button type="button" class="pn-rules-toggle" aria-expanded={open} onClick={() => setExpanded(!expanded)}>
            <Chevron open={open} /> {copy.rulesTitle}
          </button>
        )}
        <span class="pn-rules-head-actions">
          {setup && canConfirmAll ? <Button small onClick={() => act({ type: 'rule.confirmAll', ou })}>{copy.confirmAll}</Button> : null}
          <LinkButton onClick={() => fileInput.current?.click()}>{copy.replaceSyllabus}</LinkButton>
        </span>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".pdf,.docx,.txt,.md,.html,.htm,image/png,image/jpeg"
          onChange={(e) => {
            const input = e.target as HTMLInputElement;
            if (input.files?.[0]) setReplaceWith(input.files[0]);
            input.value = '';
          }}
        />
      </div>

      {open ? (
        <ul class="pn-rules-list">
          {flags.map(flagRow)}
          {proposals.map(proposalRow)}
          {policy.rules.filter((r) => !r.flag).map(ruleRow)}
        </ul>
      ) : null}

      {replaceWith ? (
        <Modal
          title={copy.replaceTitle}
          onClose={() => setReplaceWith(null)}
          actions={
            <>
              <Button primary onClick={() => { const f = replaceWith; setReplaceWith(null); props.onReplace(f); }}>{copy.replaceConfirm}</Button>
              <Button onClick={() => setReplaceWith(null)}>{copy.cancel}</Button>
            </>
          }
        >
          {copy.replaceBody(course.code, replaceWith.name)}
        </Modal>
      ) : null}
    </section>
  );
}
