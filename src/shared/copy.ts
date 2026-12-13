/**
 * Every string the student reads, in one place.
 * Voice (CONTEXT.md D14): short, plain, sentence case, no exclamation marks, no emoji.
 * Bad news is stated flatly. Required scores are always rounded up before they get here.
 */
import type { ErrorCode, NoteCategory, ProviderId } from './types';

export const NAME = 'Syllabuddy';

export const copy = {
  // ── Consent notice (first Brightspace visit; D14, D15) ──
  consentBody: `${NAME} reads your syllabus with an AI model you choose, to work out how each course is graded. It sends the syllabus, announcements and assignment names to that model. Your scores never leave this browser.`,
  consentProvider: 'AI provider',
  consentKey: 'API key',
  consentKeyPlaceholder: 'Paste your API key',
  consentServer: 'Server address',
  consentGetKey: 'Get a key',
  consentTurnOn: 'Turn on',

  // ── Key warnings (D15: say so wherever a key is needed and none is saved) ──
  needKeyCourse: 'Add an API key to read this syllabus.',
  needKeyHome: 'Add an API key to read your syllabi.',
  needKeyAsk: 'Add an API key in settings to use this.',
  needKeyPopup: 'No API key saved.',
  needKeyOptions: `No API key saved. ${NAME} can't read a syllabus without one.`,
  openSettings: 'Open settings',

  // ── Reading (D7) ──
  scanStep: {
    finding: 'Looking for the syllabus…',
    downloading: 'Downloading the syllabus…',
    parsing: 'Parsing the file…',
    waiting: 'Waiting for the model…',
    outlining: 'Outlining the rules…',
    finalizing: 'Finalizing…',
  },

  // ── Upload banner (D7, D14) ──
  dropTitle: 'Drop your syllabus here, or',
  dropChoose: 'choose a file',
  dropHint: 'PDF, Word, text or an image',
  notFound: "Couldn't find a syllabus in this course's Content.",
  unreadable: "Couldn't read this file. Try a PDF.",

  // ── Rules component (D8, D8b, D9, D14) ──
  rulesTitle: 'Rules',
  rulesSetup: (n: number) => (n === 1 ? 'Confirm 1 rule from your syllabus' : `Confirm ${n} rules from your syllabus`),
  rulesLegend: 'ambiguous cases highlighted in',
  rulesLegendColor: 'orange',
  rulesChanges: (k: number) => (k === 1 ? '1 change to review' : `${k} changes to review`),
  confirmed: 'Confirmed',
  showQuote: 'Show the syllabus sentence',
  confirmAll: 'Confirm all',
  confirm: 'Confirm',
  cancel: 'Cancel',
  edit: 'Edit',
  remove: 'Remove',
  page: (n: number) => `page ${n}`,
  replaceSyllabus: 'Replace syllabus',
  replaceTitle: 'Replace syllabus?',
  replaceBody: (course: string, file: string) =>
    `The rules for ${course} will be read again from ${file}. The rules you confirmed will be discarded.`,
  replaceConfirm: 'Replace',
  accept: 'Accept',
  dismiss: 'Dismiss',
  fromAnnouncement: 'From an announcement',
  defaultScale: 'USC default letter scale (the syllabus gives none)',

  // ── Rule editor ──
  fieldName: 'Name',
  fieldWeight: 'Weight',
  fieldCount: 'Number of items',
  fieldSpecial: 'Special rule',
  specialNone: 'None',
  specialDrop: 'Drop lowest',
  specialExtra: 'Extra credit',
  specialPoints: 'Weighted by points',
  specialBest: 'Only the best count',
  specialCap: 'Scores capped at 100%',
  specialMin: 'Minimum to pass the course',
  fieldBestCount: 'How many count',
  fieldMinToPass: 'Minimum',
  fieldRound: 'Rounding',
  roundNone: 'None',
  roundNearest: 'To the nearest percent',
  roundUp: 'Always up',
  bestCount: (n: number) => `best ${n} count`,
  capped: 'scores capped at 100%',
  minToPass: (pct: string) => `${pct}% needed to pass the course`,
  altWeights: 'Alternative weights',
  altWeightsBest: 'the better total counts',
  rounded: (how: 'nearest' | 'up') => (how === 'nearest' ? 'rounded to the nearest percent' : 'rounded up'),
  fieldDropCount: 'How many',
  fieldNoteKind: 'Kind',
  fieldText: 'Rule',
  fieldReplaceTarget: 'Replace',
  fieldReplaceWith: 'With',
  replaceIfHigher: 'if higher',
  replaceIfExcused: 'for an excused absence',

  // ── Course card (D3, D3b, D8b) ──
  currentGrade: 'Current Grade',
  unconfirmed: 'unconfirmed',
  noGrades: 'No grades yet',
  onGraded: (pct: string, weightIn: string) => `${pct}% on graded work · ${weightIn}% of your grade is fixed`,
  noneIn: '0% of your grade is fixed',
  usingDefaultScale: 'USC default letter scale',
  // Caption under the target slider. `need` is already rounded up.
  capNeedsAll: (grade: string, need: number) => `${grade} needs ${need}% on everything left`,
  capNeedsUnlocked: (grade: string, need: number) => `${grade} needs ${need}% on each unlocked item`,
  capOutOfReach: (grade: string) => `${grade} is out of reach with these scores`,
  capSafe: (grade: string) => `${grade} is already safe`,
  capFinish: (pct: string, letter: string) => `With these scores you finish at ${pct}% (${letter})`,
  capNothingLeft: (pct: string, letter: string) => `Everything is graded. You finished at ${pct}% (${letter})`,
  any: 'any',

  // ── Text line (D11, D15) ──
  askLabel: 'Ask a question or try a scenario',
  askPlaceholder: 'e.g. "If I get 100% on every homework and lab, what do I need to score on the final to get an A?"',
  askUnclear: 'Unclear from the syllabus. Double-check with your professor.',
  askScenario: 'See your grade forecast below.',
  feedbackMore: 'more',
  feedbackLess: 'less',

  // ── Brightspace's own final grade, reduced to a note (D4) ──
  fcg: (pct: string) => `Brightspace default: ${pct}%`,

  // ── Table (D5, D6, D14) ──
  colWeight: 'Weight',
  notOnBrightspace: 'not on Brightspace',
  submissions: (n: number) => `${n} submission${n === 1 ? '' : 's'}`,
  dropped: 'dropped',
  lowestDropped: (k: number) => (k === 1 ? 'lowest dropped' : `lowest ${k} dropped`),
  extraCredit: 'extra credit',
  notCounted: 'Not counted',
  sliderLabel: (item: string) => `${item} score`,
  numberLabel: (item: string) => `${item} percent`,
  targetLabel: 'Grade you want',

  // ── Home banner (D2, D13, D14, D15) ──
  homeTitle: 'Coming up',
  homeEmpty: 'Nothing due in the next 14 days.',
  showAll: 'Show all',
  showLess: 'Show less',
  hide: 'Hide',
  unhide: 'Show',
  needsSyllabus: (course: string) => `${course} needs a syllabus`,

  // ── Popup and settings (D14) ──
  popupSwitch: 'On for Brightspace',
  settings: 'Settings',
  optModel: 'AI model',
  optProvider: 'Provider',
  optKey: 'API key',
  optServer: 'Server address',
  optModelName: 'Model',
  optSave: 'Save',
  optSaved: 'Saved. The key works.',
  optSavedLocal: 'Saved. The server responded.',
  optSavedUnchecked: 'Saved.',
  optHome: 'Brightspace home page',
  optBanner: 'Show the coming-up banner',
  optHideWelcome: "Hide Brightspace's welcome banner",
  optPrivacy: `${NAME} sends your syllabus, announcements and assignment names to the model you choose. Your scores never leave this browser.`,
} as const;

/** One plain sentence per failure. Shown wherever the failed action was started. */
export const errorText: Record<ErrorCode, string> = {
  'no-key': 'No API key saved. Add one in settings.',
  'bad-key': 'Your API key was rejected. Check it in settings.',
  'rate-limit': 'Your AI provider is limiting requests. Try again shortly.',
  account: 'Your AI provider account has no credit or needs setting up. Check it with the provider.',
  'model-not-found': "Your AI provider doesn't have that model. Pick another in settings.",
  unreachable: "Couldn't reach the AI model. Check your connection, or that your local model is running.",
  'bad-output': "The model's answer couldn't be used. Try again, or pick a stronger model in settings.",
  timeout: 'The model took too long to answer. Try again.',
  unreadable: "Couldn't read this file. Try a PDF.",
  'not-found': "Couldn't find a syllabus in this course's Content.",
  unknown: 'Something went wrong. Try again.',
};

export const noteKindLabel: Record<NoteCategory, string> = {
  late: 'Late policy',
  curve: 'Curve',
  pass: 'Pass / No Pass',
  regrade: 'Regrade window',
  attendance: 'Attendance',
  other: 'Other',
};

export const providerLabel: Record<ProviderId, string> = {
  anthropic: 'Claude (Anthropic)',
  openai: 'ChatGPT (OpenAI)',
  google: 'Gemini (Google)',
  openrouter: 'OpenRouter',
  local: 'Local model (Ollama, LM Studio)',
};
