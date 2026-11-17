/**
 * Shapes the model must return. Written to work on every provider's structured-output mode
 * (reference/models-notes.md section 5): every property is required, never optional; "absent" is a
 * neutral value where that is unambiguous and null only where 0 or false is a real answer; no unions
 * other than nullable; no records; shallow nesting; plain string enums.
 * Field descriptions are part of the prompt. test/unit/ai.schemas.test.ts holds every schema to these rules.
 *
 * Nothing here ever contains a score.
 */
import { z } from 'zod';

const quote = z
  .string()
  .describe('The exact sentence(s) or table row(s) that state this rule, copied verbatim; passages from different places joined with "…". Must contain the rule\'s main number: for a group, its weight.');
const page = z.number().describe('Page number the quote starts on. 0 if you cannot tell.');
const question = z
  .string()
  .describe('One plain question the student can answer in one click. Put the syllabus words that cause the doubt inside it, in quotation marks. Empty string when there is no doubt.');
const label = z.string().describe('Short answer that states the reading, e.g. "12 quizzes" or "Lowest 2 dropped".');
const NO_DOUBT =
  'Empty question and empty options when the syllabus is clear, when it is merely silent, and when one of its sentences settles the question. Set it only when the text supports more than one reading.';
const remove = z.boolean().describe('true if this answer means the rule should not exist at all.');

/** A doubt about a rule that has no numbers to change: the answers can only keep the rule or remove it. */
const unsure = z
  .object({
    question,
    options: z.array(z.object({ label, remove })).describe('2 to 4 answers. The first is your best reading and keeps the rule as written. Every other answer removes the rule. Empty list when there is no doubt.'),
  })
  .describe(NO_DOUBT);

/** A doubt about a group. null here means "this answer does not change that field": 0 and false are real values. */
const groupUnsure = z
  .object({
    question,
    options: z
      .array(
        z.object({
          label,
          weight: z.number().nullable().describe('New weight if this answer changes it, else null.'),
          count: z.number().nullable().describe('New item count if this answer changes it, else null.'),
          dropLowest: z.number().nullable().describe('New number of dropped scores if this answer changes it, else null.'),
          extraCredit: z.boolean().nullable().describe('New extra-credit flag if this answer changes it, else null.'),
          remove,
        }),
      )
      .describe('2 to 4 answers. The first is your best reading and matches the rule as written. Every other answer changes at least one field or removes the rule. Empty list when there is no doubt.'),
  })
  .describe(NO_DOUBT);

const itemDraft = z.object({
  name: z.string().describe('Item name as the syllabus writes it, e.g. "Exam 1" or "Quiz 3".'),
  weight: z.number().describe('Percent of the COURSE grade for this single item, only if the syllabus states it. Otherwise 0.'),
  due: z.string().describe('Due date as YYYY-MM-DD, or YYYY-MM-DDTHH:MM when a time is stated. Empty string if the syllabus gives none, or gives no way to tell the year.'),
  counts: z.boolean().describe('false only when the syllabus says this item is not graded.'),
});

const groupDraft = z.object({
  name: z.string().describe('The component name as the syllabus writes it.'),
  weight: z.number().describe('Percent of the course grade, from 0 to 100: write 20 for 20%, never 0.2. For extra credit: the most it can add.'),
  extraCredit: z.boolean().describe('true when it adds on top of 100% instead of being part of it.'),
  count: z.number().describe('Total number of graded items, only if the syllabus states the total or lists the items one by one. Otherwise 0, which means not known. Never weeks or class meetings multiplied out.'),
  dropLowest: z.number().describe('How many of the lowest scores are dropped, only from a sentence that clearly means this component. 0 if none.'),
  mode: z.enum(['equal', 'points']).describe('"points" only if the syllabus says items count by point value; otherwise "equal".'),
  keepBest: z.number().describe('N when the syllabus says only the best N scores count and gives no total to subtract from ("your best 8 quizzes count"). 0 if it does not, or if you wrote it as dropLowest.'),
  capAt100: z.boolean().describe('true only when the syllabus says a score in this component cannot count for more than 100%.'),
  minToPass: z.number().describe('The percent the syllabus says a student must reach in this component to pass the course, whatever their total ("you must average 50% on the exams to pass"). 0 if it states none.'),
  items: z.array(itemDraft).describe('Individually named items, only when the syllabus names them. Otherwise an empty list.'),
  quote,
  page,
  unsure: groupUnsure,
});

/**
 * One list per kind of rule, so no rule carries fields of another kind, and "not stated" is a neutral
 * value (empty string, 0, empty list) instead of null. Anthropic allows 16 nullable properties per
 * schema; this one has 4, all in a group's unsure options.
 */
export const compileSchema = z.object({
  courseTitle: z.string().describe('Course code and title as the syllabus gives them, e.g. "CHEM 105: General Chemistry". Empty string if the syllabus does not say.'),
  term: z.string().describe('Term as the syllabus states it, e.g. "Spring 2025". Empty string if the syllabus does not state one.'),
  groups: z.array(groupDraft).describe('One entry per graded component.'),
  scale: z
    .object({
      cutoffs: z
        .array(z.object({ letter: z.string(), min: z.number().describe('Minimum percent for this letter.') }))
        .describe('Every letter with its minimum percent, highest first. Do not include F. Empty list if the syllabus gives no cutoffs.'),
      round: z.enum(['none', 'nearest', 'up']).describe('"nearest" if the syllabus says the final percent is rounded to the nearest whole percent, "up" if it is always rounded up; "none" if it says neither or says grades are not rounded.'),
      quote: quote.describe('Every row of the table or list that gives the cutoffs, copied verbatim. Empty string if the syllabus gives no cutoffs.'),
      page,
      unsure,
    })
    .describe('The letter-grade cutoffs.'),
  alternatives: z
    .array(
      z.object({
        weights: z
          .array(z.object({ group: z.string().describe('A component name exactly as you wrote it in groups.'), weight: z.number().describe('Its percent of the course grade under this alternative.') }))
          .describe('Only the components whose weight differs from the one in groups.'),
        quote,
        page,
        unsure,
      }),
    )
    .describe('One entry per further set of weights, when the syllabus gives more than one and the best result counts. Empty list if there is one set of weights.'),
  replacements: z
    .array(
      z.object({
        target: z.string().describe('Name of the item whose score is replaced.'),
        with: z.string().describe('Name of the item whose score is used instead.'),
        when: z.enum(['higher', 'excused']).describe('"higher" if automatic when the other score is higher; "excused" if it needs an excused absence.'),
        quote,
        page,
        unsure,
      }),
    )
    .describe('One entry per rule where one score stands in for another. Empty list if there are none.'),
  notes: z
    .array(
      z.object({
        category: z.enum(['late', 'curve', 'pass', 'regrade', 'attendance', 'other']).describe('The kind of rule.'),
        text: z.string().describe('ONE plain sentence in your own words stating one rule with its numbers, and nothing the quote does not show.'),
        quote,
        page,
        unsure,
      }),
    )
    .describe('One entry per rule that changes a grade but is not arithmetic on scores. Empty list if there are none.'),
});
export type CompileOutput = z.infer<typeof compileSchema>;

export const mapSchema = z.object({
  assign: z
    .array(
      z.object({
        key: z.string().describe('The gradebook item key, copied exactly.'),
        groupId: z.string().nullable().describe('Id of the syllabus group it belongs to; null if it is not part of the course grade.'),
        itemId: z.string().nullable().describe('Id of the named syllabus item it is, when the group has named items; else null.'),
      }),
    )
    .describe('One entry for every gradebook item.'),
  missing: z
    .array(
      z.object({
        groupId: z.string(),
        items: z.array(
          z.object({
            name: z.string().describe("Name to show: continue the gradebook's own naming for that series when it has one, even if the sibling is in another group; otherwise the syllabus's name for the named item."),
            itemId: z.string().nullable().describe('Id of the named syllabus item this stands for, else null.'),
          }),
        ),
      }),
    )
    .describe('Per group: items the syllabus expects that the gradebook does not list yet. An empty list for a group with no gradebook items and no named items.'),
});
export type MapOutput = z.infer<typeof mapSchema>;

export const askSchema = z.object({
  kind: z.enum(['scenario', 'answer', 'unclear']),
  sets: z
    .array(z.object({ itemId: z.string().describe('Id of a remaining item, copied exactly.'), score: z.number().describe('Score in percent, 0 to 100.') }))
    .describe('scenario: one entry per remaining item the student mentions. Otherwise empty.'),
  target: z.number().nullable().describe('scenario: the final grade the student wants, as a percent. Otherwise null.'),
  answer: z.string().nullable().describe('answer: ONE short plain sentence. Otherwise null.'),
  quote: z.string().nullable().describe('answer: the exact syllabus sentence that supports it. Otherwise null.'),
  page: z.number().nullable().describe('answer: page of the quote. Otherwise null.'),
});
export type AskOutput = z.infer<typeof askSchema>;

export const announceSchema = z.object({
  changes: z.array(
    z.object({
      kind: z.enum(['due', 'count', 'note']),
      text: z.string().describe('One plain sentence stating the change.'),
      itemName: z.string().nullable().describe('due: the graded item, named as in the list you were given. Otherwise null.'),
      groupId: z.string().nullable().describe('count: id of the group. Otherwise null.'),
      due: z.string().nullable().describe('due: the date as YYYY-MM-DD, or YYYY-MM-DDTHH:MM with a stated time. Otherwise null.'),
      count: z.number().nullable().describe('count: the new total number of graded items in the group. Otherwise null.'),
      quote: z.string().describe('The announcement sentence that states it, copied verbatim.'),
      announcedAt: z.string().nullable().describe('Posting date of the announcement, as given.'),
    }),
  ),
});
export type AnnounceOutput = z.infer<typeof announceSchema>;
