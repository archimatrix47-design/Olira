// What staff and the admin can do beside the enquiries: catalogues, company details, figures,
// accounts and settings (lib/actions/index.js explains the fields). None of it is work for the AI.
const TEAMS = ['agri', 'pack', 'manager'], BOSS = ['manager'], AGRI = ['agri'], PACK = ['pack'], ADMIN = ['admin'], MARKETING = ['agri', 'pack'];
const STAFF = ['agri', 'pack', 'manager', 'accountant'];
const NEVER = 'cannot be undone', BACK = 'Change it back.';

export default [
  /* the catalogues */
  { id: 'agri.save', name: 'Add or change an agriculture product', route: 'POST /api/products', who: AGRI, undo: BACK, ai: false },
  { id: 'agri.facts', name: 'Bring in the agriculture products\' facts from a spreadsheet', route: 'POST /api/products/facts', who: AGRI, undo: 'Bring in the file you downloaded before.', ai: false },
  { id: 'agri.order', name: 'Change the order of the agriculture products', route: 'POST /api/products/order', who: AGRI, undo: BACK, ai: false },
  { id: 'agri.delete', name: 'Delete an agriculture product', route: 'DELETE /api/products/:id', who: AGRI, undo: NEVER, ai: false },
  { id: 'agri.photo', name: 'Upload a photo of an agriculture product', route: 'POST /api/upload/product-image', who: AGRI, undo: 'Save the product with another photo.', ai: false },
  { id: 'pack.save', name: 'Add or change a packaging product, its prices among them', route: 'POST /api/team/packaging-products', who: PACK, undo: BACK, ai: false },
  { id: 'pack.facts', name: 'Bring in the packaging products\' facts and prices from a spreadsheet', route: 'POST /api/team/packaging-products/facts', who: PACK, undo: 'Bring in the file you downloaded before.', ai: false },
  { id: 'pack.photo', name: 'Upload a photo of a packaging product', route: 'POST /api/team/packaging-products/image', who: PACK, undo: 'Save the product with another photo.', ai: false },
  { id: 'pack.minimums', name: 'Change the minimums and prices of one packaging product', route: 'POST /api/team/packaging-products/:id/minimums', who: PACK, undo: 'Undo, in the message after saving.', ai: false },
  { id: 'pack.minimums-undo', name: 'Take back a change of minimums and prices', route: 'POST /api/team/packaging-products/:id/minimums/undo', who: PACK, undo: BACK, ai: false },
  { id: 'pack.order', name: 'Change the order of the packaging products', route: 'POST /api/team/packaging-products/order', who: PACK, undo: BACK, ai: false },
  { id: 'pack.delete', name: 'Delete a packaging product', route: 'DELETE /api/team/packaging-products/:id', who: PACK, undo: NEVER, ai: false },
  { id: 'view3d.switch', name: 'Switch the 3D view on or off', route: 'POST /api/team/packaging-3d', who: ['pack', 'manager'], undo: BACK, ai: false },
  { id: 'partners.logo', name: 'Upload a partner\'s logo', route: 'POST /api/team/partners/logo', who: MARKETING, undo: 'Save the partners with another logo.', ai: false },
  { id: 'partners.save', name: 'Change the partners shown on the website', route: 'POST /api/team/partners', who: MARKETING, undo: BACK, ai: false },
  { id: 'links.save', name: 'Change the contact links of the website', route: 'POST /api/team/social-links', who: MARKETING, undo: BACK, ai: false },
  /* the manager's and the accountant's settings */
  { id: 'targets.save', name: 'Change the monthly targets', route: 'POST /api/team/targets', who: BOSS, undo: BACK, ai: false },
  { id: 'week.save', name: 'Change the working week, the closed days and the time limits', route: 'POST /api/team/work-week', who: BOSS, undo: BACK, ai: false },
  { id: 'tax.save', name: 'Change the VAT registration, the rate or the tax number', route: 'POST /api/team/tax-and-bank', who: ['manager', 'accountant'], undo: BACK, ai: false },
  { id: 'bank.type', name: 'Type in bank details', route: 'POST /api/team/tax-and-bank/bank/:currency', who: ['manager', 'accountant'], undo: 'Nothing changes on a quote until a manager confirms it.', ai: false },
  { id: 'bank.answer', name: 'Confirm or refuse bank details', route: 'POST /api/team/tax-and-bank/bank/:currency/answer', who: BOSS, undo: 'Type in the old details and confirm them.', ai: false },
  /* the AI worker, by the people it works for */
  /* accounts and signing in */
  { id: 'staff.sign-in', name: 'Sign in to a workspace', route: 'POST /api/team/login', who: ['anyone'], undo: 'Sign out.', ai: false },
  { id: 'staff.password', name: 'Change your own password', route: 'POST /api/team/password', who: STAFF, undo: 'Change it again, or the admin sets a new one.', ai: false },
  { id: 'staff.morning-email', name: 'Switch your morning email on or off', route: 'POST /api/team/reminders', who: TEAMS, undo: BACK, ai: false },
  { id: 'accounts.save', name: 'Add or change a staff account', route: 'POST /api/admin/team', who: ADMIN, undo: BACK, ai: false },
  { id: 'accounts.delete', name: 'Delete a staff account', route: 'DELETE /api/admin/team/:id', who: ADMIN, undo: NEVER, ai: false },
  { id: 'admin.sign-in', name: 'Sign in as the admin', route: 'POST /api/admin/login', who: ['anyone'], undo: 'Sign out.', ai: false },
  { id: 'admin.sign-out', name: 'Sign out', route: 'POST /api/admin/logout', who: ['anyone'], undo: 'Sign in again.', ai: false },
  { id: 'admin.password', name: 'Change the admin password', route: 'POST /api/admin/change-password', who: ADMIN, undo: 'Change it again.', ai: false },
  /* the admin's settings */
  { id: 'company.details', name: 'Change the company\'s addresses and phone numbers', route: 'POST /api/contact-details', who: ADMIN, undo: 'Undo, in the message after saving.', ai: false },
  { id: 'company.details-undo', name: 'Take back a change of the company details', route: 'POST /api/contact-details/undo', who: ADMIN, undo: BACK, ai: false },
  { id: 'company.name', name: 'Change the company name and how the logo is shown', route: 'POST /api/branding', who: ADMIN, undo: BACK, ai: false },
  { id: 'company.logo', name: 'Upload a logo', route: 'POST /api/upload/logo', who: ADMIN, undo: 'Upload the old one again.', ai: false },
  { id: 'certificates.save', name: 'Add or change a certification', route: 'POST /api/certifications', who: ADMIN, undo: BACK, ai: false },
  { id: 'certificates.file', name: 'Upload the document of a certification', route: 'POST /api/certifications/file', who: ADMIN, undo: 'Upload the old one again.', ai: false },
  { id: 'certificates.delete', name: 'Delete a certification', route: 'DELETE /api/certifications/:id', who: ADMIN, undo: NEVER, ai: false },
  { id: 'email.save', name: 'Change the email account the website sends from', route: 'POST /api/email-config', who: ADMIN, undo: BACK, ai: false },
  { id: 'email.test', name: 'Send a test email', route: 'POST /api/admin/email-test', who: ADMIN, undo: 'An email that has left cannot be taken back.', ai: false },
  { id: 'email.reminders', name: 'Switch the reminder emails to staff on or off', route: 'POST /api/admin/reminders', who: ADMIN, undo: BACK, ai: false },
  { id: 'tags.analytics', name: 'Change the Google Analytics tag', route: 'POST /api/integrations/analytics', who: ADMIN, undo: BACK, ai: false },
  { id: 'tags.ads', name: 'Change the Google Ads tag', route: 'POST /api/integrations/ads', who: ADMIN, undo: BACK, ai: false },
  { id: 'tags.verification', name: 'Change the codes that prove the website is ours to search engines', route: 'POST /api/integrations/verification', who: ADMIN, undo: BACK, ai: false },
  { id: 'store.move', name: 'Move the enquiries to a database, or back to the file', route: 'POST /api/admin/database', who: ADMIN, undo: 'Move them back.', ai: false },
  { id: 'store.check', name: 'Check the database that holds the enquiries', route: 'POST /api/admin/database-check', who: ADMIN, undo: 'Nothing is changed.', ai: false },
  { id: 'ai.figures', name: 'Switch the reading of the figures by an AI on or off, and set the local model', route: 'POST /api/admin/ai-access', who: ADMIN, undo: BACK, ai: false },
  { id: 'ai.key', name: 'Make a key for an AI', route: 'POST /api/admin/ai-access/keys', who: ADMIN, undo: 'Remove the key.', ai: false },
  { id: 'ai.key-remove', name: 'Remove the key of an AI', route: 'DELETE /api/admin/ai-access/keys/:id', who: ADMIN, undo: 'Make a new key.', ai: false },
];
