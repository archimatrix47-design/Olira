// THE LIST OF ACTIONS (WO-37): everything the staff tools can change, once, in plain words.
//
//   id      a short name for the code
//   name    what a person would call it
//   route   the method and address that does it. The rule for it stays in its box: this list describes it
//   who     the roles the server lets in: admin, agri, pack, manager, accountant; 'anyone' for signing
//           in; 'worker' for the one route of the AI worker, which asks for its key
//   undo    how it is taken back, or "cannot be undone"
//   ai      false: never prepared by the AI worker. Otherwise the task (lib/ai-tasks.js) that may
//           prepare it: even then a person presses, and the route runs with that person's rights
//
// A new route starts as "not for the AI": test/actions.test.js walks the running app and fails when a
// route that changes something has no entry here, when an entry has no route, and when the server
// lets in another role than the entry says. No Node imports: the pages may read it too.
import enquiries from './enquiries.js';
import office from './office.js';

export const ACTIONS = [...enquiries, ...office];
/** What a visitor of the website sends. Not staff actions, and no key or sign-in changes what they do. */
export const VISITOR_ROUTES = ['POST /api/inquiry', 'POST /api/track', 'POST /api/contact/reveal'];
/** The action that a task of the AI worker prepares, or null: a task that only tells something has none. */
export const actionFor = (task) => ACTIONS.find((a) => a.ai === task) || null;
