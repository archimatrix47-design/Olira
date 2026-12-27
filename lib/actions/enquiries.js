// What staff can do to an enquiry, its map and its files (lib/actions/index.js explains the fields).
const TEAMS = ['agri', 'pack', 'manager'], BOSS = ['manager'];
const NEVER = 'cannot be undone';

export default [
  { id: 'enquiry.stage', name: 'Move an enquiry to another stage, accept it, release it or hand it over', route: 'POST /api/team/inquiries/:id', who: TEAMS, undo: 'Undo within ten minutes, or set the stage or the person again.', ai: false },
  { id: 'enquiry.stage-undo', name: 'Take back the last change of stage', route: 'POST /api/team/inquiries/:id/undo', who: TEAMS, undo: 'Set the stage again.', ai: false },
  { id: 'enquiry.again', name: 'Start a new order from a closed enquiry', route: 'POST /api/team/inquiries/:id/again', who: TEAMS, undo: 'A manager deletes the new enquiry.', ai: false },
  { id: 'enquiry.delete', name: 'Delete an enquiry', route: 'DELETE /api/team/inquiries/:id', who: BOSS, undo: NEVER, ai: false },
  { id: 'enquiry.add', name: 'Add an enquiry by hand', route: 'POST /api/team/new-enquiry', who: TEAMS, undo: 'A manager deletes it.', ai: false },
  { id: 'enquiry.write', name: 'Write a note, a call or a message in the timeline', route: 'POST /api/team/inquiries/:id/activity', who: TEAMS, undo: 'The line stays. Write another one that corrects it. A note the AI worker added can be taken off with Undo.', ai: 'sort' },
  { id: 'enquiry.next-step', name: 'Set the next step and its day', route: 'POST /api/team/inquiries/:id/next-step', who: TEAMS, undo: 'Set another day, or press Done.', ai: 'follow-up' },
  { id: 'enquiry.details', name: 'Correct a client\'s name, company, phone, email or quantity', route: 'POST /api/team/inquiries/:id/details', who: TEAMS, undo: 'Type the old words again: the timeline keeps them.', ai: false },
  { id: 'enquiry.quote', name: 'Save a quote', route: 'POST /api/team/inquiries/:id/quote', who: TEAMS, undo: 'Save another version. Nothing goes to the client by saving.', ai: 'quote' },
  { id: 'enquiry.quote-sent', name: 'Say that a quote was sent another way', route: 'POST /api/team/inquiries/:id/quote/sent', who: TEAMS, undo: NEVER, ai: false },
  { id: 'enquiry.reply', name: 'Send an email to the client', route: 'POST /api/team/inquiries/:id/reply', who: TEAMS, undo: 'An email that has left cannot be taken back.', ai: 'first-answer' },
  { id: 'enquiry.file-add', name: 'Add a file to an enquiry', route: 'POST /api/team/inquiries/:id/files', who: TEAMS, undo: 'Remove the file.', ai: false },
  { id: 'enquiry.file-remove', name: 'Remove a file from an enquiry', route: 'DELETE /api/team/inquiries/:id/files/:fileId', who: TEAMS, undo: NEVER, ai: false },
  { id: 'enquiry.take-over', name: 'Take over an enquiry from a colleague who is away', route: 'POST /api/team/inquiries/:id/take-over', who: TEAMS, undo: 'Release it, or a manager hands it back.', ai: false },
  { id: 'enquiry.move', name: 'Move an enquiry to the other team', route: 'POST /api/team/inquiries/:id/move', who: TEAMS, undo: 'The other team moves it back.', ai: false },
  { id: 'enquiry.hand-out', name: 'Hand several enquiries to one person', route: 'POST /api/team/hand-out', who: BOSS, undo: 'Hand them to someone else, or release them.', ai: false },
  { id: 'staff.away', name: 'Say who is away and who stands in', route: 'POST /api/team/away', who: TEAMS, undo: 'Say that they are back.', ai: false },
  { id: 'customers.import', name: 'Bring in a list of customers', route: 'POST /api/team/customers/import', who: BOSS, undo: 'Remove the customers again, one by one.', ai: false },
  { id: 'enquiry.delete-old', name: 'Delete the requests whose last contact is longer ago than the Privacy page allows', route: 'POST /api/team/manager/old-requests/delete', who: BOSS, undo: NEVER, ai: false },
  { id: 'customers.remove', name: 'Remove a customer from the list', route: 'DELETE /api/team/customers/:id', who: BOSS, undo: NEVER, ai: false },
  { id: 'map.start', name: 'Start the map of a request', route: 'POST /api/team/inquiries/:id/map', who: TEAMS, undo: 'The map stays. Its steps can be marked "Not needed".', ai: false },
  { id: 'map.add-step', name: 'Add a step to one map', route: 'POST /api/team/inquiries/:id/map/steps', who: TEAMS, undo: 'Mark the step "Not needed".', ai: false },
  { id: 'map.step', name: 'Change a step of a map: its state, who does it, its days', route: 'POST /api/team/inquiries/:id/map/steps/:step', who: TEAMS, undo: 'Undo within ten minutes, or set the step again.', ai: false },
  { id: 'map.document', name: 'Put a document on a step of a map, or take one off', route: 'POST /api/team/inquiries/:id/map/steps/:step/docs', who: TEAMS, undo: 'Take it off, or add it again.', ai: false },
  { id: 'map.undo', name: 'Take back the last tick on a map', route: 'POST /api/team/inquiries/:id/map/undo', who: TEAMS, undo: 'Set the step again.', ai: false },
  { id: 'map.send', name: 'Send a step of a map to a colleague', route: 'POST /api/team/inquiries/:id/map/send', who: TEAMS, undo: 'Send it to someone else. The email that told them has left.', ai: false },
  { id: 'pattern.save', name: 'Change the steps every new map starts with', route: 'POST /api/team/request-patterns/:line', who: BOSS, undo: 'Change them back. Maps that run already keep their own steps.', ai: false },
  { id: 'pattern.right', name: 'Say that the steps of a line are right', route: 'POST /api/team/request-patterns/:line/right', who: BOSS, undo: NEVER, ai: false },
];
