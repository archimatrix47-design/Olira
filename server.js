// THE WIRING. Every function of the site is a box in lib/, described in boxes/. This
// file is the one place boxes are connected and it holds no logic of its own: each
// line below plugs in one box and hands it the wires it needs from the boxes above.
//
// Order matters: Express runs routes and guards in the order they are added, and a
// box can only be given what already exists. To add a function, see boxes/README.md.
import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createBoard } from './lib/board.js';
import { registerStorage } from './lib/storage.js';
import { registerStaging } from './lib/staging.js';
import { registerWebGuards } from './lib/web-guards.js';
import { registerAdminAuth } from './lib/admin-auth.js';
import { registerEmail } from './lib/email.js';
import { registerIntegrations } from './lib/integrations.js';
import { registerSearchVerification } from './lib/search-verification.js';
import { registerStaffAccounts } from './lib/staff-accounts.js';
import { registerTaxAndBank } from './lib/tax-and-bank.js';
import { registerCertificates } from './lib/certificates.js';
import { registerLeadStore } from './lib/lead-store.js';
import { registerWorkspace } from './lib/workspace.js';
import { registerTargets } from './lib/targets.js';
import { registerPartners } from './lib/partners.js';
import { registerPackaging } from './lib/packaging.js';
import { registerThumbs } from './lib/thumbs.js';
import { registerAgriProducts } from './lib/agri-products.js';
import { registerSocialLinks } from './lib/social-links.js';
import { registerContact } from './lib/contact.js';
import { registerBranding } from './lib/branding.js';
import { registerAnalytics } from './lib/analytics.js';
import { registerConfirmationLimits } from './lib/confirmation-limits.js';
import { registerEnquiries } from './lib/enquiries.js';
import { registerHealth } from './lib/health.js';
import { registerSiteLog } from './lib/site-log.js';
import { registerAiAccess } from './lib/ai-access.js';
import { registerAdminTools } from './lib/admin-tools.js';
import { registerOldAddresses } from './lib/old-addresses.js';
import { registerStaticSite } from './lib/static-site.js';
import { registerStartup } from './lib/startup.js';
import { registerScorecard } from './lib/scorecard.js';
import { registerStaffReminders } from './lib/staff-reminders.js';
import { registerWorkMoves } from './lib/work-moves.js';
import { registerRequestMap } from './lib/request-map.js';
import { registerWorkWeek } from './lib/work-week.js';
import { registerCustomerList } from './lib/customer-list.js';
import { registerOldRequests } from './lib/old-requests.js';
import { registerStaffIntake } from './lib/staff-intake.js';
import { registerPackaging3d } from './lib/packaging-3d.js';
import { registerQuotePdf } from './lib/quote-pdf.js';
import { registerAiWorker } from './lib/ai-worker.js';
import { registerWarnings } from './lib/warnings.js';

// Before any box is plugged in: boxes read the environment when they are set up.
dotenv.config();

const app = express();
// `--port N` wins over the PORT env var. In dev, the tooling that launches the
// Astro dev server exports PORT for *its* port, and npm passes that down to
// this process too, so the API would steal Astro's port and serve the stale
// built site instead. An explicit flag can't be clobbered that way.
// Production (cPanel/Passenger) sets PORT and passes no flag, so it still wins.
const portFlagIndex = process.argv.indexOf('--port');
const portFlag = portFlagIndex !== -1 ? Number(process.argv[portFlagIndex + 1]) : NaN;
const PORT = Number.isInteger(portFlag) && portFlag > 0 ? portFlag : (process.env.PORT || 3000);

const board = createBoard(app);
const { plug, later } = board;

/* ---------- foundations ---------- */
const { repoDataDir, dataDir, uploadsDir, distPath, publicDirs, productImagesDir, auditLogPath, settingsPath, audit, logError, readJsonFile, writeJsonFile } = plug('storage', registerStorage);
plug('staging', (a) => registerStaging(a));
const { rateLimit, makeRateLimiter } = plug('web-guards', registerWebGuards, { distPath, connectSource: later('ai-access', 'connectSource', (req) => ai.connectSource(req)) });
const { adminAuth, verifyTokenDetailed, generateToken, checkOrigin, isAdminRequest, adoptResetIfPresent, hasUsableAdminCredential, isLoginDisabled, disableLogin, tokenSecret } = plug('admin-sign-in', registerAdminAuth, { dataDir, writeJsonFile, audit, logError, makeRateLimiter });
const { sendEmail, loadEmailConfig, initializeEmailConfig } = plug('email', registerEmail, { settingsPath, rateLimit, adminAuth, audit, logError, managerEmails: later('staff-accounts', 'managerEmails', () => managerEmails()) });
const { readTeam, teamAuth, roleAuth, teamEmailsFor, managerEmails, accountsPeople } = plug('staff-accounts', registerStaffAccounts, { dataDir, readJsonFile, writeJsonFile, audit, logError, verifyTokenDetailed, generateToken, checkOrigin, makeRateLimiter, isLoginDisabled, sendEmail, loadEmailConfig, warn: later('warnings', 'warn', (...a) => warnings.warn(...a)), handBack: later('work-moves', 'handBack', (...a) => moves.handBack(...a)) });
const warnings = plug('warnings', registerWarnings, { dataDir, readJsonFile, writeJsonFile, sendEmail, loadEmailConfig, managerEmails, logError });
const { tellManagers } = warnings;

/* ---------- what the accountant looks after ---------- */
const { vatNow, forPaper, accountsInForce, numbersInForce } = plug('tax-and-bank', registerTaxAndBank, { dataDir, readJsonFile, writeJsonFile, audit, logError, roleAuth, teamAuth, accountsPeople, sendEmail, loadEmailConfig, makeRateLimiter });

/* ---------- what the admin looks after ---------- */
const { loadIntegrationsConfig, saveIntegrationsConfig } = plug('marketing-tags', registerIntegrations, { settingsPath, rateLimit, adminAuth, audit });
plug('search-verification', registerSearchVerification, { rateLimit, adminAuth, audit, loadIntegrationsConfig, saveIntegrationsConfig });
const certificates = plug('certificates', registerCertificates, { dataDir, uploadsDir, readJsonFile, writeJsonFile, audit, logError, adminAuth, roleAuth, sendEmail, loadEmailConfig, managerEmails, productsByLine: later('packaging-catalogue', 'catalogue', () => ({ agri: agriProducts(), pack: catalogue().filter((p) => p.site !== false) })) });
const { readBranding } = plug('branding', registerBranding, { dataDir, uploadsDir, readJsonFile, writeJsonFile, audit, adminAuth, tellManagers, logError });

/* ---------- catalogues and contact links ---------- */
const { agriProducts } = plug('agri-catalogue', registerAgriProducts, { dataDir, productImagesDir, readJsonFile, writeJsonFile, audit, roleAuth, listedNames: certificates.listedNames });
const { view3dOn } = plug('packaging-3d', registerPackaging3d, { dataDir, readJsonFile, writeJsonFile, audit, roleAuth });
const { catalogue } = plug('packaging-catalogue', registerPackaging, { dataDir, repoDataDir, uploadsDir, publicDirs, readJsonFile, writeJsonFile, audit, logError, roleAuth, view3dOn, listedNames: certificates.listedNames });
plug('thumbs', registerThumbs, { dataDir, uploadsDir, publicDirs, logError });
plug('partners', registerPartners, { dataDir, uploadsDir, readJsonFile, writeJsonFile, audit, logError, roleAuth });
const { readSocialLinks } = plug('social-links', registerSocialLinks, { dataDir, readJsonFile, writeJsonFile, audit, roleAuth, readTeam, tellManagers, logError });
const { companyAddress } = plug('contact', registerContact, { dataDir, readJsonFile, writeJsonFile, audit, logError, adminAuth, checkOrigin, isAdminRequest, makeRateLimiter, readSocialLinks, tellManagers });

/* ---------- enquiries, from arrival to the sale ---------- */
const leads = plug('lead-store', registerLeadStore, { dataDir, readJsonFile, writeJsonFile, logError, onDrop: later('enquiry-work', 'letGo', (old) => work.letGo(old)) });
const { quotePdf } = plug('quote-pdf', registerQuotePdf, { uploadsDir, publicDirs, leads, teamAuth, makeRateLimiter, audit, logError, companyAddress, readBranding, forPaper });
const work = plug('enquiry-work', registerWorkspace, { dataDir, audit, logError, sendEmail, loadEmailConfig, tellManagers, makeRateLimiter, leads, teamAuth, readTeam, certificateFile: certificates.attachmentFor, catalogue, agriProducts, quotePdf, vatNow, accountsInForce, companyAddress, handedOver: later('staff-reminders', 'handedOver', (...a) => reminders.handedOver(...a)), startMap: later('request-map', 'start', (...a) => maps.start(...a)), aiOn: later('ai-worker', 'aiOn', () => aiWorker.aiOn()), takeDraft: later('ai-worker', 'takeDraft', (...a) => aiWorker.takeDraft(...a)), forgetDrafts: later('ai-worker', 'forgetLead', (id) => aiWorker.forgetLead(id)) });
const moves = plug('work-moves', registerWorkMoves, { dataDir, readJsonFile, writeJsonFile, audit, logError, leads, teamAuth, roleAuth, adminAuth, readTeam, sendEmail, loadEmailConfig, workspaceUrl: work.workspaceUrl, seen: work.seen, makeRateLimiter, onHanded: later('staff-reminders', 'handedOver', (...a) => reminders.handedOver(...a)), mapMoved: later('request-map', 'moved', (...a) => maps.moved(...a)) });
plug('staff-intake', registerStaffIntake, { leads, teamAuth, readTeam, audit, logError, catalogue, seen: work.seen, makeRateLimiter, handedOver: later('staff-reminders', 'handedOver', (...a) => reminders.handedOver(...a)) });
const customers = plug('customer-list', registerCustomerList, { dataDir, readJsonFile, writeJsonFile, leads, roleAuth, teamAuth, audit });
plug('old-requests', registerOldRequests, { leads, roleAuth, makeRateLimiter, logError, deleteLead: work.deleteLead, customers });
const { targetsFor } = plug('targets', registerTargets, { dataDir, readJsonFile, writeJsonFile, audit, logError, roleAuth, leads });
const { workWeek } = plug('work-week', registerWorkWeek, { dataDir, readJsonFile, writeJsonFile, audit, roleAuth, teamAuth });
const reminders = plug('staff-reminders', registerStaffReminders, { dataDir, readJsonFile, writeJsonFile, audit, logError, teamAuth, adminAuth, sendEmail, loadEmailConfig, workWeek });
const maps = plug('request-map', registerRequestMap, { dataDir, repoDataDir, readJsonFile, writeJsonFile, audit, logError, leads, teamAuth, roleAuth, readTeam, makeRateLimiter, seen: work.seen, handedOver: reminders.handedOver });
const { recordInquiry, cameFrom, aggregateAnalytics, analyticsPath, todayKey, firstTracked } = plug('analytics', registerAnalytics, { dataDir, distPath, readJsonFile, writeJsonFile, tokenSecret, makeRateLimiter, roleAuth, catalogue, agriProducts, leads, logError });
const { mayConfirm } = plug('confirmation-limits', registerConfirmationLimits, { dataDir, readJsonFile, writeJsonFile, tokenSecret, audit, logError });
plug('enquiries', registerEnquiries, { rateLimit, audit, logError, leads, sendEmail, loadEmailConfig, parseIntake: work.parseIntake, saveIntakeFiles: work.saveIntakeFiles, teamEmailsFor, managerEmails, workspaceUrl: work.workspaceUrl, catalogue, agriProducts, recordInquiry, cameFrom, mayConfirm, workWeek });

/* ---------- keeping an eye on the site ---------- */
const { runHealthChecks } = plug('site-health', registerHealth, { dataDir, uploadsDir, distPath, analyticsPath, isLoginDisabled, leads, readJsonFile, teamAuth });
const { buildLog, history } = plug('site-log', registerSiteLog, { dataDir, distPath, readJsonFile, logError, leads, aggregateAnalytics, todayKey, firstTracked, catalogue, agriProducts, listCertificates: certificates.list, runHealthChecks, targetsFor });
const ai = plug('ai-access', registerAiAccess, { dataDir, readJsonFile, writeJsonFile, adminAuth, roleAuth, makeRateLimiter, audit, buildLog, history });
const aiWorker = plug('ai-worker', registerAiWorker, { dataDir, readJsonFile, writeJsonFile, audit, logError, adminAuth, roleAuth, teamAuth, makeRateLimiter, workerAuth: ai.workerAuth, workerKeys: ai.workerKeys, leads, readTeam, accountsPeople, numbersInForce, seen: work.seen, catalogue, agriProducts, listedNames: certificates.listedNames, workWeek });
plug('scorecard', registerScorecard, { dataDir, readJsonFile, writeJsonFile, logError, roleAuth, leads, workWeek, aggregateAnalytics, firstTracked });
plug('admin-tools', registerAdminTools, { adminAuth, rateLimit, auditLogPath, dataDir, uploadsDir, distPath, readJsonFile, writeJsonFile, sendEmail, loadEmailConfig, audit, logError, healthChecks: runHealthChecks, leads, aggregateAnalytics });

/* ---------- last: the pages, the 404 and the error handler ---------- */
plug('old-addresses', registerOldAddresses, { distPath });
plug('static-site', registerStaticSite, { uploadsDir, distPath, logError });
const { startServer } = plug('startup', registerStartup, { PORT, dataDir, uploadsDir, distPath, adoptResetIfPresent, hasUsableAdminCredential, disableLogin, isLoginDisabled, initializeEmailConfig, startReminders: certificates.startReminders, logError });

// Run the startup side effects (validation, email init, listen) unless the test
// suite imported this file: `import { app } from './server.js'` in a test builds
// the Express app without binding a port.
//
// "Executed directly" is not enough on its own. cPanel's Node.js hosting
// (LiteSpeed lsnode.js, and Passenger) loads the startup file through its own
// wrapper, so argv[1] is the wrapper, not server.js. With only that check the
// app never listened there, and every request got a 503.
const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const underTest = process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);

if (isMainModule || !underTest) {
  startServer();
}

export { app, startServer, board };
