// BOX staff-accounts: who may sign in to the workspaces. The team members, their
// passwords and sign-in, and the roleAuth and teamAuth guards the other boxes stand
// behind. A team token carries the member's id and a password version, and every
// request re-reads the member, so switching an account off ends its sessions at once.
import path from 'path';
import crypto from 'crypto';
import { clientIp, clean, oneLine, isEmail } from './site-basics.js';
import { ownerAddress } from './notices.js';
import { asciiDigits } from './other-account.js';
import { isKey } from './format.js';

export const ROLES = { agri: 'Agriculture team', pack: 'Packaging team', manager: 'Manager', accountant: 'Accountant' };
/**
 * The roles that work enquiries (WO-30). teamAuth lets only these in, and the other boxes get only
 * these people (readTeam below). Any other role starts with nothing: it reaches a route only when
 * that route names it (roleAuth), is offered in no list of colleagues, is in no team figure and gets
 * none of the team's emails. A role added later is therefore shut out until somebody lets it in.
 */
const WORKS_ENQUIRIES = new Set(['agri', 'pack', 'manager']);
export const worksEnquiries = (m) => WORKS_ENQUIRIES.has(m?.role);

/* ---------------- passwords ---------------- */
const SCRYPT = { N: 16384, r: 8, p: 1 };
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64, SCRYPT).toString('hex');
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
const DUMMY_HASH = hashPw('not-a-real-password', DUMMY_SALT);

export function registerStaffAccounts(app, { dataDir, readJsonFile, writeJsonFile, audit, logError, verifyTokenDetailed, generateToken, checkOrigin, makeRateLimiter, isLoginDisabled, sendEmail, loadEmailConfig, warn = async () => ({ left: 0, waiting: 0 }), handBack = async () => 0 }) {
  const teamPath = path.join(dataDir, 'team.json');

  // SX-2: a staff sign-in runs on while it is used and ends after a night without use. Each token
  // lasts IDLE from when it was made; one that is used after RENEW comes back renewed in the
  // X-Session-Token header, but never past CAP from the password sign-in (auth). Every token of
  // one sign-in shares its sid, so signing out ends them all (lib/admin-auth.js). The admin's
  // sign-in is not changed: 24 hours, not renewed.
  const IDLE = 12 * 3600, CAP = 72 * 3600, RENEW = 10 * 60;
  const staffToken = (ip, m, { auth = Math.floor(Date.now() / 1000), sid = crypto.randomBytes(9).toString('base64url') } = {}) =>
    generateToken(ip, { role: m.role, uid: m.id, pv: m.pv || 1, sid, auth, exp: Math.min(Math.floor(Date.now() / 1000) + IDLE, auth + CAP) });
  /** A staff request: the token comes back renewed when it is older than RENEW (not for the minute's "anything new?": that is no use). */
  function renew(req, res, p) {
    // only teamAuth and roleAuth call this, and both turn the admin away first
    if (!p?.role || req.path === '/api/team/news' || req.originalUrl?.startsWith('/api/team/news')) return;
    const now = Math.floor(Date.now() / 1000), auth = Number(p.auth) || p.iat;
    if (now - p.iat < RENEW || now >= auth + CAP) return;
    res.set('X-Session-Token', staffToken(clientIp(req), { id: p.uid, role: p.role, pv: p.pv }, { auth, sid: p.sid || p.jti }));
    res.set('Cache-Control', 'no-store');
  }

  /* ---------------- members ---------------- */
  const readTeam = () => {
    const t = readJsonFile(teamPath, { members: [] });
    return t && Array.isArray(t.members) ? t : { members: [] };
  };
  /** The team as the other boxes see it: the people who work enquiries. */
  const colleagues = () => { const t = readTeam(); return { ...t, members: t.members.filter(worksEnquiries) }; };
  const publicMember = (m) => ({
    id: m.id, name: m.name, email: m.email, role: m.role, roleLabel: ROLES[m.role], active: m.active !== false,
    createdAt: m.createdAt, updatedAt: m.updatedAt, lastLoginAt: m.lastLoginAt || null,
    // still on the password the administrator typed (SX-9): asked to choose their own at sign in
    mustChange: !!m.mustChange,
  });

  // login throttling: per address, per account from one address, and a much looser limit per
  // account from everywhere. Per account alone let anyone who knew a staff email (it is the
  // Reply-To on every reply) keep that person locked out (white-hat, 23 Nov 2026).
  const ipFails = new Map(), accountFails = new Map(), emailFails = new Map();
  const locked = (map, key) => { const r = map.get(key); return r && r.until > Date.now() ? Math.ceil((r.until - Date.now()) / 60000) : 0; };
  const fail = (map, key, limit, windowMs, lockMs) => {
    const now = Date.now();
    const r = map.get(key) && now - map.get(key).first < windowMs ? map.get(key) : { first: now, count: 0, until: 0 };
    r.count++;
    if (r.count >= limit) r.until = now + lockMs;
    map.set(key, r);
  };
  setInterval(() => {
    const now = Date.now();
    for (const m of [ipFails, accountFails, emailFails]) for (const [k, v] of m) if (v.until < now && now - v.first > 3600000) m.delete(k);
  }, 10 * 60 * 1000).unref();

  const loginLimit = makeRateLimiter(Number(process.env.ADMIN_LOGIN_RATE_PER_MIN) || 10, 'team-login');
  app.post('/api/team/login', loginLimit, (req, res) => {
    if (isLoginDisabled()) return res.status(503).json({ error: 'Sign in is temporarily unavailable. Contact the site administrator.' });
    if (!checkOrigin(req)) return res.status(403).json({ error: 'Forbidden' });
    const ip = clientIp(req);
    const email = clean(req.body?.email, 200).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const pair = `${email}|${ip}`;
    const wait = Math.max(locked(ipFails, ip), locked(accountFails, pair), locked(emailFails, email));
    if (wait) {
      audit('team_login_locked', req, { email });
      return res.status(429).json({ error: `Too many attempts. Try again in ${wait} minute${wait === 1 ? '' : 's'}.` });
    }
    const member = readTeam().members.find((m) => m.email === email);
    // hash even when the account does not exist, so timing does not reveal which emails are real
    const ok = !!password && password.length <= 256 && (() => {
      const h = hashPw(password, member ? member.salt : DUMMY_SALT);
      return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(member ? member.hash : DUMMY_HASH, 'hex')) && !!member;
    })();
    if (!ok || member.active === false) {
      fail(ipFails, ip, 8, 10 * 60000, 15 * 60000);
      if (email) { fail(accountFails, pair, 6, 30 * 60000, 15 * 60000); fail(emailFails, email, 40, 30 * 60000, 15 * 60000); }
      audit('team_login_failed', req, { email, reason: ok ? 'inactive' : 'credentials' });
      // the same answer for a switched-off account, so a guessed password is never confirmed
      return res.status(401).json({ error: 'That email and password do not match. If it should work, ask the site administrator whether the account is switched on.' });
    }
    ipFails.delete(ip); accountFails.delete(pair);
    const team = readTeam();
    const m = team.members.find((x) => x.id === member.id);
    m.lastLoginAt = new Date().toISOString();
    writeJsonFile(teamPath, team);
    audit('team_login_success', req, { member: m.id, role: m.role });
    res.json({ token: staffToken(ip, m), member: publicMember(m) });
  });

  // Resolve who is calling. Admin tokens (no role) act as the owner.
  function resolveUser(req) {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return { status: 401 };
    const v = verifyTokenDetailed(token, clientIp(req));
    if (!v.valid) return { status: 401, reason: v.reason };
    const p = v.payload;
    if (!p.role || p.role === 'admin') return { user: { id: 'admin', name: 'Administrator', email: null, role: 'admin' } };
    const m = readTeam().members.find((x) => x.id === p.uid);
    if (!m || m.active === false || m.role !== p.role || (m.pv || 1) !== p.pv) return { status: 401, reason: 'member_changed' };
    return { user: { id: m.id, name: m.name, email: m.email, role: m.role }, payload: p, mustChange: !!m.mustChange };
  }
  // SX-9: a password the administrator set opens only the step where the person chooses their own.
  // Until then the token answers GET /api/team/me and the own-password route (firstAuth), and signing
  // out; every other staff route says so. Accounts made before the mark existed have none.
  const choosePassword = (req, res) => {
    audit('team_auth_rejected', req, { path: req.path, reason: 'choose_password' });
    return res.status(403).json({ error: 'Choose your own password first. Sign in again with the password the administrator gave you, and the page asks you for a new one.', code: 'choose_password' });
  };
  const staffGate = (first) => (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !checkOrigin(req)) {
      audit('team_origin_rejected', req, { path: req.path });
      return res.status(403).json({ error: 'Forbidden' });
    }
    const r = resolveUser(req);
    if (!r.user) {
      audit('team_auth_rejected', req, { path: req.path, reason: r.reason });
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (r.user.role === 'admin') {
      audit('team_auth_rejected', req, { path: req.path, reason: 'admin' });
      return res.status(403).json({ error: 'The administrator runs the website. Enquiries are worked by the teams and the manager: sign in with one of those accounts.', code: 'admin' });
    }
    // a role that does not work enquiries (the accountant): only its own sign-in, never a team's route
    if (!first && !worksEnquiries(r.user)) {
      audit('team_auth_rejected', req, { path: req.path, reason: 'role' });
      return res.status(403).json({ error: 'This account does not work with enquiries.', code: 'role' });
    }
    if (r.mustChange && !first) return choosePassword(req, res);
    req.user = r.user;
    renew(req, res, r.payload);
    next();
  };
  const teamAuth = staffGate(false);
  const firstAuth = staffGate(true); // the first sign-in's own routes only (SX-9)
  // the owner's routes: team accounts
  const ownerAuth = (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !checkOrigin(req)) return res.status(403).json({ error: 'Forbidden' });
    const r = resolveUser(req);
    if (!r.user) return res.status(401).json({ error: 'Unauthorized' });
    if (r.user.role !== 'admin') return res.status(403).json({ error: 'Only the site administrator can do this.' });
    req.user = r.user;
    next();
  };
  /** Middleware for routes open to some roles only, e.g. roleAuth(['manager'], 'message'). */
  const roleAuth = (roles, message) => (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !checkOrigin(req)) return res.status(403).json({ error: 'Forbidden' });
    const r = resolveUser(req);
    if (!r.user) return res.status(401).json({ error: 'Unauthorized' });
    if (!roles.includes(r.user.role)) return res.status(403).json({ error: message || 'This account cannot do that.' });
    if (r.mustChange) return choosePassword(req, res);
    req.user = r.user; req.teamUser = r.user;
    renew(req, res, r.payload);
    next();
  };
  app.get('/api/team/me', firstAuth, (req, res) => {
    // the colleagues an enquiry can go to: never the accountant, and the accountant has no such list (WO-30)
    const members = worksEnquiries(req.user) ? colleagues().members.filter((m) => m.active !== false).map((m) => ({ id: m.id, name: m.name, role: m.role })) : [];
    const self = readTeam().members.find((m) => m.id === req.user.id);
    // since: when the account was made, for the "Start here" list of a new colleague (SX-9)
    res.json({ user: { ...req.user, roleLabel: ROLES[req.user.role], mustChange: !!self?.mustChange, since: self?.createdAt || null }, members });
  });

  app.post('/api/team/password', loginLimit, firstAuth, (req, res) => {
    const { current, next } = req.body || {};
    if (typeof next !== 'string' || next.length < 12 || next.length > 256) return res.status(400).json({ error: 'The new password needs at least 12 characters.' });
    const team = readTeam();
    const m = team.members.find((x) => x.id === req.user.id);
    // guesses here count with the wrong passwords at sign-in, and lock the same way: an unlocked
    // computer gave as many as someone liked, and nothing was written down (white-hat SEC-9)
    const pair = `${m.email}|${clientIp(req)}`, wait = locked(accountFails, pair);
    if (wait) return res.status(429).json({ error: `Too many attempts. Try again in ${wait} minute${wait === 1 ? '' : 's'}.` });
    const h = hashPw(typeof current === 'string' && current.length <= 256 ? current : '', m.salt);
    if (!crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(m.hash, 'hex'))) {
      fail(accountFails, pair, 6, 30 * 60000, 15 * 60000);
      audit('team_password_change_refused', req, { member: m.id });
      return res.status(400).json({ error: 'The current password is not right.' });
    }
    if (next === current) return res.status(400).json({ error: 'Choose a password different from the one you have now.' });
    m.salt = crypto.randomBytes(16).toString('hex');
    m.hash = hashPw(next, m.salt);
    delete m.mustChange; // their own now: only they know it (SX-9)
    m.pv = (m.pv || 1) + 1;
    m.updatedAt = new Date().toISOString();
    if (!writeJsonFile(teamPath, team)) return res.status(500).json({ error: 'The password could not be saved.' });
    accountFails.delete(pair);
    audit('team_password_changed', req, { member: m.id });
    res.json({ success: true, token: staffToken(clientIp(req), m) });
  });

  /* ---------------- admin: manage members ---------------- */
  app.get('/api/admin/team', ownerAuth, (req, res) => {
    res.json({ members: readTeam().members.map(publicMember), roles: ROLES });
  });

  // Managers and the owner's fixed address (lib/notices.js) hear when the admin makes an account, whatever
  // its role, switches one on again, gives anybody another role or email address, sets someone's password, or
  // takes a manager or an accountant away. The person hears too, at the address they had BEFORE: a stolen
  // admin session cannot quietly make itself a manager or a team member, take over an account, or send the
  // warnings somewhere else first (white-hat, 23 Nov 2026, SEC-27 and SEC-35).
  // Another name is told as well: it stands on every quote and email that person makes (round 8, SEC-42).
  // Sending never holds up the save, nothing is sent while email delivery is not set up, and an email the
  // mail server does not take is tried again (lib/warnings.js).
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function tellOfChange(kind, member, req, was = null) {
    if (!sendEmail || !loadEmailConfig?.()?.smtpHost) return;
    const managers = [...readTeam().members.filter((x) => x.role === 'manager' && x.active !== false && x.id !== member.id).map((x) => x.email), ownerAddress()].filter(Boolean);
    const old = was?.email && was.email !== member.email ? was.email : null;
    const who = `${escHtml(member.name)} (${escHtml(member.email)})`, when = escHtml(new Date().toUTCString());
    const check = '<p>If nobody expected this, tell the company owner and look at Staff accounts in the admin.</p>';
    const reach = { manager: 'A manager sees every enquiry of both lines.', accountant: 'An accountant types in the tax number and the bank details that stand on quotes. Bank details are used only after a manager confirms them.' }[member.role]
      || `They see every enquiry of the ${member.role === 'pack' ? 'packaging' : 'agriculture'} line, with the clients' addresses and phone numbers, and write to clients in Olira's name.`;
    const an = (role) => ({ manager: 'a manager', accountant: 'an accountant', pack: 'a Packaging team', agri: 'an Agriculture team' }[role] || 'a staff');
    const yours = `<p>If you did not expect this, tell your manager or the company owner.</p>`;
    const mails = [], send = (to, subject, html) => mails.push({ to, subject, html });
    if (kind === 'new') {
      const a = an(member.role);
      for (const to of managers) send(to, `${a[0].toUpperCase()}${a.slice(1)} account was added to the Olira website`, `<p>The site administrator gave ${who} ${a} account on ${when}. ${reach}</p>${check}`);
    } else if (kind === 'role') {
      for (const to of managers) send(to, `An Olira staff account has another role now: ${an(member.role).replace(/ team$/, ' team member')}`, `<p>The site administrator gave ${who} ${an(member.role)} account on ${when}. Before, it was ${an(was.role)} account. ${reach}</p>${check}`);
      for (const to of new Set([member.email, old].filter(Boolean))) send(to, 'Your Olira staff account has another role now', `<p>The site administrator gave your staff account another role on ${when}: ${an(member.role)} account. Before, it was ${an(was.role)} account.</p>${yours}`);
    } else if (kind === 'on') {
      for (const to of managers) send(to, `${an(member.role).replace(/^./, (c) => c.toUpperCase())} account was switched on again on the Olira website`, `<p>The site administrator switched the account of ${who} on again on ${when}. ${reach}</p>${check}`);
      for (const to of new Set([member.email, old].filter(Boolean))) send(to, 'Your Olira staff account was switched on again', `<p>The site administrator switched your staff account on again on ${when}.</p>${yours}`);
    } else if (kind === 'password') {
      for (const to of [member.email, old].filter(Boolean)) send(to, 'Your Olira staff password was changed', `<p>The site administrator set a new password for your staff account on ${when}. You are signed out everywhere until you sign in with it.</p><p>If you did not ask for this, tell your manager or the company owner.</p>`);
      for (const to of managers) send(to, 'A staff password was set on the Olira website', `<p>The site administrator set a new password for ${who} on ${when}.</p>${check}`);
    } else if (kind === 'address') {
      const text = `<p>The site administrator changed the email address of a staff account on ${when}: ${escHtml(member.name)}, from ${escHtml(old)} to ${escHtml(member.email)}. Messages about the account go to the new address from now on.</p>`;
      for (const to of [old, ...managers]) send(to, 'The email address of an Olira staff account was changed', `${text}${check}`);
    } else if (kind === 'name') {
      const text = `<p>The site administrator changed the name of a staff account on ${when}: from ${escHtml(was.name)} to ${escHtml(member.name)} (${escHtml(member.email)}). Buyers see the name on emails and quotes.</p>`;
      for (const to of managers) send(to, 'The name of an Olira staff account was changed', `${text}${check}`);
      send(member.email, 'The name of your Olira staff account was changed', `${text}${yours}`);
    } else if (kind === 'off') {
      const text = `<p>The site administrator took ${who} off the website's staff on ${when}: ${member.role === 'manager' ? 'a manager' : 'the accountant'}, who looked after the bank details on quotes.</p>`;
      for (const to of [member.email, ...managers]) send(to, `${member.role === 'manager' ? 'A manager' : 'An accountant'} account was taken off the Olira website`, `${text}${check}`);
    }
    const { left, waiting } = await warn(mails);
    audit('staff_change_notice', req, { kind, member: member.id, sent: left, ...(waiting && { waiting }) });
  }

  app.post('/api/admin/team', ownerAuth, async (req, res) => {
    const b = req.body?.member || {};
    const name = oneLine(b.name, 80), email = clean(b.email, 200).toLowerCase();
    const role = b.role, password = typeof b.password === 'string' ? b.password : '';
    if (!name) return res.status(400).json({ error: 'Give the team member a name.' });
    // it stands as the sender of emails and as "Prepared by" on quotes: no place for an account number (SEC-42)
    if ((asciiDigits(name.normalize('NFKC')).match(/\d/g) || []).length > 4) return res.status(400).json({ error: 'A name with a long number in it cannot stand on quotes and emails. Type only the name.' });
    if (!isEmail(email)) return res.status(400).json({ error: 'Enter the team member\'s work email address. Buyers\' replies go to it.' });
    if (!isKey(ROLES, role)) return res.status(400).json({ error: 'Choose the Agriculture team, the Packaging team, Manager or Accountant.' });
    if (password && (password.length < 12 || password.length > 256)) return res.status(400).json({ error: 'The password needs at least 12 characters.' });
    const team = readTeam();
    const now = new Date().toISOString();
    if (team.members.some((m) => m.email === email && m.id !== b.id)) return res.status(409).json({ error: 'Another team member already uses this email.' });
    let m = b.id ? team.members.find((x) => x.id === b.id) : null;
    if (b.id && !m) return res.status(404).json({ error: 'Team member not found.' });
    if (!m) {
      if (!password) return res.status(400).json({ error: 'Set a first password of at least 12 characters. Share it with the team member privately.' });
      m = { id: `tm_${crypto.randomBytes(6).toString('hex')}`, createdAt: now, pv: 1 };
      team.members.push(m);
    }
    const created = m.createdAt === now, was = m.role;
    // switched off, or moved to the other team: what they hold goes back to To accept (WO-13, SX-10)
    const leaving = !created && ((m.active !== false && b.active === false) ? 'off' : (m.role && m.role !== role) ? 'moved' : null);
    const before = { id: m.id, name: m.name };
    const was0 = { email: m.email, active: m.active !== false, role: was, name: m.name }, moved = !created && was0.email !== email, renamed = !created && was0.name !== name;
    const revoke = (m.role && m.role !== role) || (m.active !== false && b.active === false) || !!password;
    // what the admin changed, for the activity list; and since when the account is as the admin made it:
    // for three days it neither types in nor confirms bank details (lib/tax-and-bank.js, SEC-27)
    const what = created ? ['new'] : [moved && 'email address', renamed && 'name', was !== role && 'role', !!password && 'password', was0.active !== (b.active !== false) && (was0.active ? 'switched off' : 'switched on')].filter(Boolean);
    if (created || moved || renamed || was !== role || password || (!was0.active && b.active !== false)) m.adminSetAt = now;
    Object.assign(m, { name, email, role, active: b.active !== false, updatedAt: now });
    // a password the administrator typed is known to two people: the person chooses their own at sign in (SX-9)
    if (password) { m.salt = crypto.randomBytes(16).toString('hex'); m.hash = hashPw(password, m.salt); m.mustChange = true; }
    if (revoke && m.hash && m.createdAt !== now) m.pv = (m.pv || 1) + 1;
    if (!writeJsonFile(teamPath, team)) return res.status(500).json({ error: 'The team member could not be saved.' });
    audit('team_member_saved', req, { member: m.id, role, active: m.active, what });
    if (created) tellOfChange('new', m, req).catch(() => {});
    if (!created && role !== was) tellOfChange('role', m, req, was0).catch(() => {});
    if (!created && !was0.active && m.active) tellOfChange('on', m, req, was0).catch(() => {});
    if (password && !created) tellOfChange('password', m, req, was0).catch(() => {});
    if (moved) tellOfChange('address', m, req, was0).catch(() => {});
    if (renamed) tellOfChange('name', m, req, was0).catch(() => {});
    if (!created && was0.active && !m.active && ['manager', 'accountant'].includes(was)) tellOfChange('off', { ...m, role: was }, req, was0).catch(() => {});
    const handed = leaving ? await handBack(before, leaving === 'moved' && role === 'accountant' ? 'accounts' : leaving) : 0;
    if (handed) audit('team_member_work_handed_back', req, { member: m.id, count: handed, why: leaving });
    res.json({ success: true, member: publicMember(m), handedBack: handed });
  });

  app.delete('/api/admin/team/:id', ownerAuth, async (req, res) => {
    const team = readTeam();
    const gone = team.members.find((m) => m.id === req.params.id);
    const next = team.members.filter((m) => m.id !== req.params.id);
    if (next.length === team.members.length) return res.status(404).json({ error: 'Team member not found.' });
    if (!writeJsonFile(teamPath, { ...team, members: next })) return res.status(500).json({ error: 'The team member could not be removed.' });
    // their open enquiries go back to To accept, and the teams and the managers are told (SX-10)
    const handed = await handBack({ id: gone.id, name: gone.name }, 'removed');
    audit('team_member_deleted', req, { member: req.params.id, name: gone.name, handedBack: handed });
    if (['manager', 'accountant'].includes(gone.role) && gone.active !== false) tellOfChange('off', gone, req).catch(() => {});
    res.json({ success: true, handedBack: handed });
  });

  // the team of the enquiry's line, and the managers, who oversee both lines
  function teamEmailsFor(line) {
    return readTeam().members.filter((m) => m.active !== false && (m.role === line || m.role === 'manager')).map((m) => m.email);
  }
  const managerEmails = () => readTeam().members.filter((m) => m.active !== false && m.role === 'manager').map((m) => m.email);

  /** Who types in and who confirms the bank details (box tax-and-bank): the active accountants and managers. */
  const accountsPeople = () => {
    const on = (role) => readTeam().members.filter((m) => m.active !== false && m.role === role).map((m) => ({ id: m.id, name: m.name, email: m.email, adminSetAt: m.adminSetAt || null }));
    return { accountants: on('accountant'), managers: on('manager') };
  };

  return { accountsPeople, readTeam: colleagues, resolveUser, teamAuth, roleAuth, teamEmailsFor, managerEmails };
}
