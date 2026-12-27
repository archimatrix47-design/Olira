// The quiet box "Drafted by the AI worker" in an enquiry (WO-37), and the parts the manager's page
// shares with it. A draft goes into the normal email, the normal quote form, the note or the next
// step, and is sent or saved with the button that is always there. Nothing is asked of the server
// while the AI worker has no task, and there is no box when it has nothing for this enquiry.
import { h, api, toast, onePress, timeAgo } from '../admin/api.js';
import { askDialog } from '../admin/ask-dialog.js';
import { staffDate, int } from '../../../lib/format.js';
import { money } from '../../../lib/quote-rules.js';
import { session } from './session.js';

const at = (id, rest = '') => `/api/team/inquiries/${encodeURIComponent(id)}/${rest}`;
const kept = new Map(); // enquiry: { at, drafts }, so drawing it again neither waits nor blinks
const MINUTE = 60000;
export const forgetDrafts = (id) => { const k = kept.get(id); if (k) k.at = 0; };

/** Whether one press sends it to the client. A prepared quote is only saved: sending it is a step of its own. */
export const toClient = (d) => d.task === 'first-answer';
const day = (key) => staffDate(`${key}T09:00:00Z`, { weekday: true, year: false });
/** The one-press button of a draft that needs nothing more: its words, and what it does. */
const PRESS = {
  sort: { label: 'Add the note', path: 'activity', body: (d) => ({ type: 'note', text: d.text }), done: 'The note is in the timeline.' },
  'first-answer': { label: 'Send it', path: 'reply', body: (d) => ({ subject: d.subject, body: d.body, copyMe: true }), done: 'Email sent.' },
  'follow-up': { label: 'Set the next step', path: 'next-step', body: (d) => ({ text: d.text, on: d.on }), done: 'Next step saved.' },
};
export const USE = { sort: 'Use this draft', 'first-answer': 'Use this draft', quote: 'Use this draft', 'follow-up': 'Use this draft', documents: 'Open the map' };

/** What it wrote, as text only. */
export function draftText(d) {
  const p = (...words) => h('p', {}, ...words);
  if (d.task === 'first-answer') return h('div', { class: 't-ai-text' }, p(h('strong', {}, d.subject)), p(d.body));
  if (d.task === 'quote') return h('div', { class: 't-ai-text' }, h('ul', {}, d.quote.items.map((it) => h('li', {}, `${it.item}${it.detail ? `, ${it.detail}` : ''}: ${int(it.qty)} ${it.unit}${it.price === '' ? '' : ` at ${money(d.quote.currency, it.price)}`}`))),
    p(d.blanks.length ? `No price is entered for ${d.blanks.join(', ')}: fill it in yourself.` : 'The prices are the ones your team entered.', ' The choice about VAT is yours.'),
    d.check?.length ? p(`Check the price of ${d.check.join(', ')}: it was confirmed more than 30 days ago, or never.`) : null, d.gone ? p('A product it chose is no longer in the catalogue and was left out.') : null);
  if (d.task === 'follow-up') return h('div', { class: 't-ai-text' }, p(h('strong', {}, day(d.on))), p(d.text));
  if (d.task === 'documents') return h('div', { class: 't-ai-text' }, h('ul', {}, d.documents.map((x) => h('li', {}, `${x.doc} (${x.step})`))));
  return h('div', { class: 't-ai-text' }, p(d.text));
}
/** Why it is not offered as it is, in words. */
export const draftWhy = (d) => (d.problems.length || d.why ? h('div', { class: 't-ai-why' }, d.problems.length ? h('ul', {}, d.problems.map((x) => h('li', {}, x))) : null, d.why ? h('p', {}, d.why) : null) : null);

/** One press: the step runs through its normal route, with this person's rights. onDone gets the enquiry, or null when it went to the other team. */
export async function carryOut(leadId, d, onDone) {
  const step = PRESS[d.task];
  try {
    const r = await api(at(leadId, step.path), { method: 'POST', body: { ...step.body(d), draft: d.id, asIs: true } });
    toast(r.warning || step.done, r.warning ? 'error' : 'ok');
    forgetDrafts(leadId); onDone(r.inquiry || null);
  } catch (e) { toast(e.message, 'error'); if (e.status === 409) { forgetDrafts(leadId); if (e.data?.inquiry) onDone(e.data.inquiry); } }
}
/** "Not useful", with a reason for whoever wants to give one. */
export async function putAside(leadId, d, onDone) {
  const reason = h('input', { class: 'input', name: 'reason', maxlength: '200', autocomplete: 'off', placeholder: 'Wrong product, wrong tone, already done' });
  const said = await askDialog({ title: 'Not useful?', body: 'The draft goes. Your reason helps the manager see how good it is.', fields: [h('label', { class: 'a-field' }, h('span', {}, 'Why (you can leave it empty)'), reason)], confirm: 'Put it aside', read: () => ({ reason: reason.value }) });
  if (!said) return;
  try { const r = await api(at(leadId, `drafts/${encodeURIComponent(d.id)}/no`), { method: 'POST', body: said }); kept.set(leadId, { at: Date.now(), drafts: r.drafts }); toast('Put aside.'); onDone(r.inquiry); }
  catch (e) { toast(e.message, 'error'); forgetDrafts(leadId); }
}
export async function takeBack(leadId, draftId, onDone) {
  try { const r = await api(at(leadId, `drafts/${encodeURIComponent(draftId)}/undo`), { method: 'POST', body: {} }); kept.set(leadId, { at: Date.now(), drafts: r.drafts }); toast('Taken back.'); onDone(r.inquiry); }
  catch (e) { toast(e.message, 'error'); }
}
export const canPress = (d) => d.asIs && !!PRESS[d.task];
export const pressLabel = (d) => PRESS[d.task]?.label;

// "Change it" on the manager's page: the enquiry opens with this draft in its form
let wanted = null;
export function openWith(leadId, draftId) { wanted = { leadId, draftId }; location.hash = `#inbox?lead=${encodeURIComponent(leadId)}`; }

function card(l, d, { onChange, use }) {
  const btn = (text, onclick, cls = 'btn-secondary') => h('button', { class: `btn ${cls} btn-sm`, type: 'button', onclick }, text);
  return h('article', { class: 't-ai-draft', 'aria-label': d.name },
    h('div', { class: 't-ai-head' }, h('h4', {}, d.name), toClient(d) ? h('span', { class: 'a-tag t-to-client' }, 'To the client') : null, h('span', { class: 'a-note' }, `written ${timeAgo(d.at)}`)),
    draftText(d), draftWhy(d),
    d.using ? h('p', { class: 'a-note' }, `${d.using} is using it right now.`) : h('div', { class: 'a-actions' },
      canPress(d) ? btn(pressLabel(d), onePress(() => carryOut(l.id, d, onChange)), 'btn-primary') : null,
      btn(USE[d.task], () => use(d), canPress(d) ? 'btn-secondary' : 'btn-primary'),
      btn('Not useful', () => putAside(l.id, d, onChange), 'btn-ghost')));
}

/**
 * The box for one enquiry, or null while the AI worker has no task. It is empty and hidden until
 * there is a draft. onChange gets the enquiry after a step (null: it went to the other team); use(d)
 * puts a draft into the form it belongs to.
 */
export function aiBox(l, { onChange, use }) {
  if (!session.ai) return null;
  const box = h('section', { class: 't-section t-ai', 'aria-labelledby': `ai-${l.id}`, 'data-focus-scope': `ai-${l.id}`, hidden: true });
  const draw = (drafts) => {
    box.hidden = !drafts.length;
    box.replaceChildren(...(drafts.length ? [h('h3', { id: `ai-${l.id}` }, 'Drafted by the AI worker'), h('p', { class: 'a-note' }, 'A proposal. Read it: nothing goes to the client and nothing is saved until you press.'), ...drafts.map((d) => card(l, d, { onChange, use }))] : []));
    const pick = wanted?.leadId === l.id && drafts.find((d) => d.id === wanted.draftId);
    if (pick) { wanted = null; queueMicrotask(() => use(pick)); }
  };
  const had = kept.get(l.id);
  if (had) draw(had.drafts);
  if (!had || Date.now() - had.at > MINUTE) {
    api(at(l.id, 'drafts')).then(({ drafts }) => {
      const same = had && JSON.stringify(had.drafts) === JSON.stringify(drafts);
      kept.set(l.id, { at: Date.now(), drafts });
      if (!same && box.isConnected) draw(drafts);
    }).catch(() => { /* the enquiry is worked without it */ });
  }
  return box;
}

/** "AI worker, approved by Hana, unchanged": beside a step in the timeline that began as a draft. */
export const aiWords = (a) => (!a.ai ? null : a.ai.as === 'itself' ? 'The AI worker added this by itself.' : `AI worker, approved by ${a.by?.name || 'a colleague'}, ${a.ai.as === 'unchanged' ? 'unchanged' : 'corrected'}.`);
/** "Undo" beside what can still be taken back: a note, or the next step that still stands. */
export function undoButton(l, a, onDone) {
  if (!a.ai || !(a.ai.task === 'sort' || (a.type === 'step' && l.nextStep?.draft === a.ai.draft))) return null;
  return h('button', { class: 'btn btn-ghost btn-sm t-undo', type: 'button', onclick: onePress(() => takeBack(l.id, a.ai.draft, onDone)) }, 'Undo');
}
