// The rules of the AI worker (WO-37) that the server, the manager's page and the admin's page share:
// the tasks, the four levels, how far each task can ever go, and what the admin can let it see. Pure,
// without Node.
//
// The worker has no right to any staff route. It fetches the jobs the website made for it and hands in
// an answer (lib/ai-worker.js); the answer is a proposal, and a person presses.
import { isKey } from './format.js';

/** From nothing to by itself. Everything starts Off. */
export const LEVELS = ['off', 'suggest', 'ask', 'self'];
export const LEVEL_NAME = { off: 'Off', suggest: 'Suggest', ask: 'Ask first', self: 'By itself' };
export const LEVEL_SAYS = {
  off: 'It does nothing.',
  suggest: 'It writes a draft beside the work. A person does the work.',
  ask: 'It prepares the whole step. One press by a person carries it out.',
  self: 'It does it, inside the limits. It stands in the list with Undo.',
};
export const LINES = ['agri', 'pack'];
export const LINE_NAME = { agri: 'Exports', pack: 'Packaging' };

/** What the admin can let the worker see. All off at first. */
export const SEES = {
  text: ['The text of an enquiry', 'What the client wrote, with the notes and messages in its timeline.'],
  names: ['Clients\' names and contact details', 'Off: it sees [CLIENT NAME] and [CLIENT EMAIL], and the website puts the real ones back on your colleagues\' screens.'],
  files: ['The names of files', 'What a client\'s files are called. Never what is in them.'],
  catalogue: ['The catalogue, with the team\'s prices', 'Products, sizes, minimums and the prices the packaging team entered.'],
  staff: ['Names of colleagues', 'Off: it sees [COLLEAGUE].'],
};

/**
 * The tasks, in the order of the pages. most: the highest level, in the code and not in a setting.
 * Whatever reaches a client is never higher than Ask first in this version. needs: what the worker
 * cannot do the task without (keys of SEES). lines: where there is something to do; whyNot says why
 * not on the other. offer: whether the task can ever move up a level by itself being right.
 */
export const TASKS = {
  sort: { name: 'Sort a new enquiry and list what is missing', does: 'Says what the client wants and what we still have to ask, as a note in the enquiry.', most: 'self', needs: ['text'], lines: LINES },
  'first-answer': { name: 'Draft the first answer', does: 'Writes the first email to a client nobody has spoken to yet. Only for enquiries with an email address.', most: 'ask', needs: ['text'], lines: LINES },
  quote: { name: 'Prepare a quote from prices the team entered', does: 'Fills in the products and quantities. The website puts in the team\'s own prices, and the choice about VAT stays yours.', most: 'ask', needs: ['catalogue'], lines: ['pack'], whyNot: 'The catalogue holds no prices for exports, so there is nothing to prepare a quote from.' },
  'follow-up': { name: 'Suggest a follow-up day and a reason', does: 'For a client we spoke to and who has no next step.', most: 'ask', needs: [], lines: LINES },
  documents: { name: 'Say which document is missing on the map', does: 'Names the documents the steps in work still need.', most: 'suggest', needs: [], lines: LINES },
  summary: { name: 'The manager\'s morning summary', does: 'A few sentences from numbers. No client is named in what it gets.', most: 'suggest', needs: [], lines: LINES },
};
export const TASK_IDS = Object.keys(TASKS);

/** Written in the code, not in a setting. The words stand on both pages. */
export const NEVER = [
  'Delete anything',
  'Touch accounts and passwords',
  'Change its own levels, limits, keys or switches',
  'Use a price or a discount nobody entered',
  'See or change bank details, payments and tax',
  'Change certificates and export facts',
  'Write to anyone who did not write to us first',
  'Read an enquiry it has no job for',
];

/** Accepted as written this many times in a row, and the page offers the next level. The manager decides. */
export const OFFER_AFTER = 30;
/** What the admin can set, with what it starts at and where it ends. */
export const LIMITS = { jobs: { name: 'Jobs a day', start: 50, least: 1, most: 500 }, answers: { name: 'Answers a minute', start: 10, least: 1, most: 60 } };
/** Drafts go after this many days, whatever became of them. */
export const KEEP_DAYS = 30;

const rank = (level) => LEVELS.indexOf(level);
export const isLevel = (v) => typeof v === 'string' && LEVELS.includes(v);
export const lower = (a, b) => (rank(a) <= rank(b) ? a : b);
export const nextLevel = (level) => LEVELS[rank(level) + 1] || null;

/**
 * How high a task may go now, and why not higher: { level, why }. fence: the admin's
 * { most, sees }. The code comes first, then what the admin lets it see, then the admin's highest level.
 */
export function fenceOf(task, line, fence) {
  const t = TASKS[task];
  if (!t.lines.includes(line)) return { level: 'off', why: t.whyNot };
  const blind = t.needs.filter((k) => fence?.sees?.[k] !== true);
  if (blind.length) return { level: 'off', why: `The admin has not let it see ${blind.map((k) => SEES[k][0].replace(/^./, (c) => c.toLowerCase())).join(' and ')}.` };
  const most = isLevel(fence?.most) ? fence.most : 'off';
  if (rank(most) < rank(t.most)) return { level: most, why: most === 'off' ? 'The admin has not opened any level yet.' : `The admin allows "${LEVEL_NAME[most]}" at most.` };
  const why = t.most === 'self' ? '' : t.most === 'ask' ? 'Never by itself in this version: it reaches a client, or it is a promise to one. This is left for later.' : 'It only tells you something, so there is nothing to carry out.';
  return { level: t.most, why };
}
/** The level a task runs at: what the manager chose, never above the fence, and Off for a word it does not know. */
export const levelNow = (task, line, chosen, fence) => (isKey(TASKS, task) && LINES.includes(line) && isLevel(chosen) ? lower(chosen, fenceOf(task, line, fence).level) : 'off');
/** The level to offer after enough answers accepted as they were, or null: only the next one, and never above the fence. */
export function offerOf(task, line, chosen, fence, row) {
  if (!(row >= OFFER_AFTER)) return null;
  const now = levelNow(task, line, chosen, fence), up = nextLevel(now);
  return now !== 'off' && up && rank(up) <= rank(fenceOf(task, line, fence).level) ? up : null;
}
