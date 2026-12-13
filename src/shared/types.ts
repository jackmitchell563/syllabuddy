/**
 * Shared contract. Every module builds against these types.
 * Design decisions live in CONTEXT.md (D1–D15); this file is their data shape.
 *
 * Two rules that shape everything here:
 *  - The model writes rules; plain code (shared/engine.ts) does all arithmetic.
 *  - Scores never leave the browser. Nothing in an AI request carries a score.
 */

// ───────────────────────── Brightspace side ─────────────────────────

/** One row of the native My Grades table. */
export interface GradeItem {
  /** Stable key within a course: normalised name, plus "#2", "#3" when a name repeats. */
  key: string;
  name: string;
  /** Native Brightspace category heading the row sits under, if any. */
  category: string | null;
  pointsEarned: number | null;
  pointsMax: number | null;
  /** Brightspace "Weight Achieved" numerator and denominator, when that column exists. */
  weightEarned: number | null;
  weightMax: number | null;
  /** Percent score (0–100, can exceed 100) when the item has a grade; null when it has none. */
  pct: number | null;
  graded: boolean;
}

/** Brightspace's own "Final Calculated Grade" / "Final Adjusted Grade" block. */
export interface FinalGrade {
  label: string;
  pointsEarned: number | null;
  pointsMax: number | null;
  pct: number | null;
  /** True when Brightspace computed it with weights rather than raw points. */
  weighted: boolean;
}

export interface GradesSnapshot {
  ou: string;
  courseTitle: string;
  items: GradeItem[];
  final: FinalGrade | null;
  hasWeightColumn: boolean;
  fetchedAt: number;
}

export interface Announcement {
  id: string;
  title: string;
  /** ISO date-time the announcement was posted. */
  postedAt: string | null;
  text: string;
}

/** A dated item Brightspace itself knows about (calendar, assignments, quizzes). */
export interface DueItem {
  name: string;
  /** ISO date-time. */
  due: string;
  /** The assignment's or quiz's own page, when one of those tools lists the item. */
  url?: string;
  /** How many times the student has submitted to the assignment; absent when none or unknown. */
  submissions?: number;
}

export interface CourseRef {
  ou: string;
  /** Short code for display, e.g. "ABC 101". */
  code: string;
  /** Full Brightspace title, e.g. "20263_12345 ABC-101: Course Title". */
  title: string;
}

// ───────────────────────── Rules (the syllabus, compiled) ─────────────────────────

export interface Cutoff {
  letter: string;
  /** Minimum percent for this letter. */
  min: number;
}

/** USC default scale, used when a syllabus gives none (D3). */
export const USC_DEFAULT_SCALE: Cutoff[] = [
  { letter: 'A', min: 93 },
  { letter: 'A-', min: 90 },
  { letter: 'B+', min: 87 },
  { letter: 'B', min: 83 },
  { letter: 'B-', min: 80 },
  { letter: 'C+', min: 77 },
  { letter: 'C', min: 73 },
  { letter: 'C-', min: 70 },
  { letter: 'D+', min: 67 },
  { letter: 'D', min: 63 },
  { letter: 'D-', min: 60 },
];

/** Where a rule came from in the syllabus: the exact sentence(s) and the page. */
export interface SourceRef {
  quote: string;
  page: number | null;
}

export type RuleOrigin = 'syllabus' | 'default' | 'student' | 'announcement';

/** A named item inside a group, when the syllabus lists items individually. */
export interface PolicyItem {
  id: string;
  name: string;
  /** Fixed share of the course grade in percent, when the syllabus states one. */
  weight: number | null;
  /** ISO date (YYYY-MM-DD) or date-time, when the syllabus states one. */
  due: string | null;
  /** False for items the syllabus says are not graded (e.g. "Lab 0 (not graded)"). */
  counts: boolean;
}

/** The parts of each rule kind that the model writes and the student can edit. */
export interface GroupBody {
  kind: 'group';
  /** Group name as the syllabus writes it, e.g. "Problem sets". */
  name: string;
  /** Percent of the course grade. For extra credit: the most it can add. */
  weight: number;
  /** True when the group adds on top of 100% rather than being part of it. */
  extraCredit: boolean;
  /** How many graded items the group will have in total, when known. */
  count: number | null;
  /** How many of the lowest scores are dropped. 0 for none. */
  dropLowest: number;
  /** 'equal': every counted item weighs the same. 'points': items weigh by their point value. */
  mode: 'equal' | 'points';
  items: PolicyItem[];
  /** "Only the best N count": everything past the N highest scores is dropped. Absent or 0 for none. */
  keepBest?: number;
  /** True when a score in this group cannot count for more than 100%. */
  cap?: boolean;
  /** Percent the student must reach in this group to pass the course, whatever the total. Absent or 0 for none. */
  minToPass?: number;
}

export interface ScaleBody {
  kind: 'scale';
  cutoffs: Cutoff[];
  /** True when the syllabus gave no scale and the USC default is in use. */
  isDefault: boolean;
  /** How the course percent is rounded before the letter is read off: to the nearest whole percent, or always up. Absent for none. */
  round?: 'nearest' | 'up';
}

/**
 * A second set of weights the syllabus allows: the course grade is worked out under the groups' own
 * weights and under each alternative, and the highest result counts ("the better of two scales").
 */
export interface WeightsBody {
  kind: 'weights';
  /** Group name → its weight under this alternative. A group not listed keeps its own weight. */
  weights: { group: string; weight: number }[];
}

/** "Midterm 2 replaces Midterm 1 if higher / if the absence is excused." */
export interface ReplaceBody {
  kind: 'replace';
  /** Name of the item whose score gets replaced. */
  target: string;
  /** Name of the item whose score is used instead. */
  with: string;
  /** 'higher' is applied by the engine. 'excused' is shown but not applied. */
  when: 'higher' | 'excused';
}

export type NoteCategory = 'late' | 'curve' | 'pass' | 'regrade' | 'attendance' | 'other';

/** A rule the calculator does not compute with but the student should see (late policy, curve, regrade window). */
export interface NoteBody {
  kind: 'note';
  category: NoteCategory;
  /** One plain sentence. */
  text: string;
}

export type RuleBody = GroupBody | ScaleBody | ReplaceBody | NoteBody | WeightsBody;

/** A doubt the model raised about a rule (D9). The student must answer it; "Confirm all" skips it. */
export interface Flag {
  /** One plain question. */
  question: string;
  /**
   * Answers shown as buttons. `body` is the rule as it should read if that answer is right;
   * `remove` means that answer deletes the rule; neither means "open the editor".
   */
  options: { label: string; body: RuleBody | null; remove: boolean }[];
}

export interface RuleMeta {
  id: string;
  confirmed: boolean;
  origin: RuleOrigin;
  source: SourceRef | null;
  flag: Flag | null;
}

export type GroupRule = GroupBody & RuleMeta;
export type ScaleRule = ScaleBody & RuleMeta;
export type ReplaceRule = ReplaceBody & RuleMeta;
export type NoteRule = NoteBody & RuleMeta;
export type WeightsRule = WeightsBody & RuleMeta;
export type Rule = GroupRule | ScaleRule | ReplaceRule | NoteRule | WeightsRule;

export interface Policy {
  rules: Rule[];
  courseTitle: string | null;
  term: string | null;
  readAt: number;
}

// ───────────────────────── Mapping (Brightspace items ↔ syllabus) ─────────────────────────

export interface MissingItem {
  /** Policy item this stands for, when the syllabus names it. */
  itemId: string | null;
  /** Display name, following the gradebook's own naming where there is one ("Assignment 5"). */
  name: string;
  due: string | null;
}

export interface Mapping {
  /** Hash of the Brightspace item names and the policy groups. The model is called again only when this changes (D5). */
  inputHash: string;
  /** Brightspace item key → where it belongs. `groupId: null` means it is not part of the grade. */
  assign: Record<string, { groupId: string | null; itemId: string | null }>;
  /** Items each group still expects that Brightspace does not list, keyed by group rule id. */
  missing: Record<string, MissingItem[]>;
  by: 'model' | 'fallback';
}

// ───────────────────────── Engine model ─────────────────────────

export interface ModelItem {
  /** Stable id: the Brightspace key for listed items, "m:<groupId>:<n>" for the rest. */
  id: string;
  name: string;
  groupId: string;
  onBrightspace: boolean;
  gradeKey: string | null;
  /** Percent earned when graded; null for a remaining item (shown with a slider). */
  score: number | null;
  pointsMax: number | null;
  /** Fixed share of the course grade in percent, when known. */
  fixedWeight: number | null;
  due: string | null;
  /** True when this one row stands for a whole group ("Comments · 20%"). */
  aggregate: boolean;
  extraCredit: boolean;
  /**
   * Brightspace shows 0 for this item. That is a real zero or an instructor's placeholder for work not
   * graded yet, and the page cannot tell which: the item stays remaining and its slider starts locked at 0.
   */
  zero: boolean;
}

export interface ModelGroup {
  /** The group rule's id. */
  id: string;
  name: string;
  weight: number;
  extraCredit: boolean;
  dropLowest: number;
  mode: 'equal' | 'points';
  items: ModelItem[];
  /** See GroupBody. */
  keepBest?: number;
  cap?: boolean;
  minToPass?: number;
}

export interface CourseModel {
  groups: ModelGroup[];
  /** Alternative weightings, group id → weight. The best total over the groups' own weights and each of these counts. */
  schemes?: Record<string, number>[];
  /** Brightspace rows that belong to no group. Shown, never counted. */
  uncounted: ModelItem[];
  cutoffs: Cutoff[];
  scaleIsDefault: boolean;
  /** False while any rule is unconfirmed or flagged. */
  confirmed: boolean;
}

export interface ItemResult {
  /** The score used for this item in this evaluation, in percent. */
  value: number | null;
  /** Percent of the course grade this item carries in this evaluation. 0 when dropped. */
  weight: number;
  dropped: boolean;
}

export interface Evaluation {
  /** Course grade in percent. */
  pct: number;
  items: Record<string, ItemResult>;
  /** Names of the groups that end below their pass minimum: the course is failed whatever `pct` says. */
  failing: string[];
}

export interface Standing {
  /** Percent on graded work; null when nothing is graded. */
  pct: number | null;
  letter: string | null;
  /** Share of the course grade that is graded, in percent (0–100). */
  weightIn: number;
  items: Record<string, ItemResult>;
}

// ───────────────────────── Proposals from announcements (D14) ─────────────────────────

export interface Proposal {
  id: string;
  /** 'due': set an item's due date. 'count': change how many items a group has. 'note': information only. */
  kind: 'due' | 'count' | 'note';
  /** One plain sentence describing the change. */
  text: string;
  itemName: string | null;
  groupId: string | null;
  due: string | null;
  count: number | null;
  /** The announcement sentence behind it. */
  quote: string;
  announcedAt: string | null;
  status: 'open' | 'accepted' | 'dismissed';
}

// ───────────────────────── Settings ─────────────────────────

export type ProviderId = 'anthropic' | 'openai' | 'google' | 'openrouter' | 'local';

/** Settings as content scripts see them. The API key itself never leaves the background. */
export interface Settings {
  enabled: boolean;
  /** The student clicked "Turn on" (D14). Nothing is read before this. */
  consent: boolean;
  homeBanner: boolean;
  hideWelcome: boolean;
  provider: ProviderId;
  model: string;
  /** Only used by the 'local' provider. */
  baseUrl: string;
  /** Whether a key is saved for the chosen provider ('local' needs none). */
  hasKey: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  consent: false,
  homeBanner: true,
  hideWelcome: false,
  provider: 'anthropic',
  model: '',
  baseUrl: 'http://localhost:11434/v1',
  hasKey: false,
};

// ───────────────────────── Per-course state ─────────────────────────

export type CourseStatus =
  /** Nothing done yet. */
  | 'new'
  /** Looking for the syllabus in Content. */
  | 'finding'
  /** The model is reading the syllabus. */
  | 'reading'
  /** No syllabus found, or the file could not be read. Show the upload banner. */
  | 'needs-syllabus'
  /** A policy exists (confirmed or not). */
  | 'ready';

/** Where a syllabus scan is, for the progress line. Lives in memory only: a scan does not survive the worker. */
export type ScanStep = 'finding' | 'downloading' | 'parsing' | 'waiting' | 'outlining' | 'finalizing';

export type ErrorCode =
  | 'no-key'
  | 'bad-key'
  | 'rate-limit'
  /** The provider account cannot be used: no credit, billing not set up, or verification needed. */
  | 'account'
  | 'model-not-found'
  | 'unreachable'
  | 'bad-output'
  | 'timeout'
  | 'unreadable'
  | 'not-found'
  | 'unknown';

export interface AppError {
  code: ErrorCode;
  /** One plain sentence for the student. No exclamation marks. */
  message: string;
}

/** Course state as content scripts see it. The syllabus text stays in the background. */
export interface CourseState {
  ou: string;
  code: string;
  title: string;
  status: CourseStatus;
  /** The step of the scan under way, while status is 'finding' or 'reading'. */
  step?: ScanStep | null;
  /** Why the course needs a syllabus or what went wrong last. */
  error: AppError | null;
  syllabus: { fileName: string; source: 'content' | 'upload' } | null;
  policy: Policy | null;
  mapping: Mapping | null;
  proposals: Proposal[];
  grades: GradesSnapshot | null;
  /** Dated items Brightspace itself lists for this course. */
  due: DueItem[];
  /** Due dates accepted from announcements for items the syllabus does not name, by normalised item name. */
  dueOverrides: Record<string, string>;
  updatedAt: number;
}

// ───────────────────────── Text line (D11) ─────────────────────────

export interface AskResult {
  /** 'scenario': move sliders. 'answer': a syllabus answer. 'unclear': the syllabus does not settle it. */
  kind: 'scenario' | 'answer' | 'unclear';
  /** Sliders to set and lock, by model item id, in percent. */
  sets: { itemId: string; score: number }[];
  /** Target final grade in percent, when the sentence names one ("what do I need for a B+"). */
  target: number | null;
  /** One line. For 'unclear' this is "Unclear from the syllabus. Double-check with your professor." */
  answer: string | null;
  quote: string | null;
  page: number | null;
}
