// BOX email: the mail account the site sends from, kept in the data folder or the
// environment, and sendEmail, which every box that writes to someone goes through.
// On the staging copy it never reaches real people (lib/staging.js).
import fs from 'fs';
import nodemailer from 'nodemailer';
import { isStaging, stagingMail } from './staging.js';
import { ownerAddress, mailOn, sendToEach } from './notices.js';

// A mail server that does not answer must not hold up whoever is waiting for it. The package's own
// limits are minutes; with these every sender on the site soon gets a clear answer.
export const MAIL_LIMITS = {
  dnsTimeout: 10000,        // finding the server
  connectionTimeout: 10000, // reaching it
  greetingTimeout: 10000,   // its first words
  socketTimeout: 30000,     // then: no traffic at all for this long
};

/**
 * Whether a message may have left although sending it failed: the connection was lost, or fell
 * silent, after it was made. Without a connection, or with a refusal, it certainly did not.
 */
export const mayHaveLeft = (e) => !e?.responseCode && (e?.timeoutType === 'SOCKET_TIMEOUT' || e?.code === 'ECONNECTION' || (e?.code === 'ESOCKET' && e.syscall !== 'connect'));

export function registerEmail(app, { settingsPath, rateLimit, adminAuth, audit, logError = () => {}, managerEmails = () => [], mailLimits = MAIL_LIMITS }) {
  // Only saving is rate limited: reading needs an admin session anyway, and a
  // limited read made the dashboard report working email as "not set up".
  app.use('/api/email-config', (req, res, next) => (req.method === 'GET' ? next() : rateLimit(req, res, next)));

  const emailConfigPath = settingsPath('EMAIL_CONFIG_PATH', 'email-config.json');

  // Initialize email config if it doesn't exist
  function initializeEmailConfig() {
    if (!fs.existsSync(emailConfigPath)) {
      const defaultConfig = {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpUser: '',
        smtpPassword: '',
        recipientEmail: 'info@oliraagroindustry.com',
        fromName: 'Olira Agro Industry'
      };
      fs.writeFileSync(emailConfigPath, JSON.stringify(defaultConfig, null, 2));
    }
  }

  // Load email configuration (environment variables take precedence over JSON file)
  function loadEmailConfig() {
    // Try environment variables first
    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD) {
      return {
        smtpHost: process.env.SMTP_HOST,
        smtpPort: parseInt(process.env.SMTP_PORT || '587'),
        smtpUser: process.env.SMTP_USER,
        smtpPassword: process.env.SMTP_PASSWORD,
        recipientEmail: process.env.RECIPIENT_EMAIL || 'info@oliraagroindustry.com',
        fromName: process.env.SMTP_FROM_NAME || 'Olira Agro Industry'
      };
    }

    // Fall back to JSON file if env vars not set
    try {
      if (fs.existsSync(emailConfigPath)) {
        const data = fs.readFileSync(emailConfigPath, 'utf8');
        return JSON.parse(data);
      }
    } catch (error) {
      console.error('Error loading email config from file:', error);
    }
    return null;
  }

  const fromEnvironment = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
  /** The saved file holds an account with its password (what the reminder job falls back on). */
  const fileReady = () => { try { const c = JSON.parse(fs.readFileSync(emailConfigPath, 'utf8')); return !!(c?.smtpHost && c?.smtpUser && c?.smtpPassword); } catch { return false; } };

  // Save email configuration
  function saveEmailConfig(config) {
    try {
      fs.writeFileSync(emailConfigPath, JSON.stringify(config, null, 2));
      return true;
    } catch (error) {
      console.error('Error saving email config:', error);
      return false;
    }
  }

  // Send email using configured SMTP
  async function sendEmail(to, subject, htmlContent, extra = {}) {
    const config = extra.account || loadEmailConfig(); // account: the settings from before a change (below)

    if (!config || !config.smtpUser || !config.smtpPassword) {
      throw new Error('Email not configured. Please configure SMTP settings in admin panel.');
    }

    const transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpPort === 465,
      auth: {
        user: config.smtpUser,
        pass: config.smtpPassword
      },
      ...mailLimits
    });

    // extra: text, replyTo, bcc, attachments, and fromName to send as a team member
    const fromName = String(extra.fromName || config.fromName || '').replace(/[\r\n"<>]/g, '').slice(0, 120);
    let mailOptions = {
      from: `"${fromName}" <${config.smtpUser}>`,
      to: to,
      subject: subject,
      html: htmlContent
    };
    if (extra.text) mailOptions.text = extra.text;
    if (extra.replyTo) mailOptions.replyTo = extra.replyTo;
    if (extra.bcc) mailOptions.bcc = extra.bcc;
    if (Array.isArray(extra.attachments) && extra.attachments.length) mailOptions.attachments = extra.attachments;
    // the staging copy never writes to buyers or staff: only to STAGING_MAIL_TO, or nobody
    if (isStaging()) {
      mailOptions = stagingMail(mailOptions);
      if (!mailOptions) { console.log(`[staging] mail not sent: "${subject}"`); return { messageId: null, staging: true }; }
    }

    return new Promise((resolve, reject) => {
      transporter.sendMail(mailOptions, (error, info) => {
        if (error) {
          reject(error);
        } else {
          resolve(info);
        }
      });
    });
  }

  // Get email configuration (admin only)
  app.get('/api/email-config', adminAuth, (req, res) => {
    const config = loadEmailConfig();
    if (!config) {
      return res.status(500).json({ error: 'Failed to load email configuration' });
    }

    // Don't send password back to client
    const safeConfig = { ...config };
    delete safeConfig.smtpPassword;
    // which account the website sends with: the server's environment wins over the saved file, so
    // the screen can say that saving there changes nothing for the website (WO-12 follow-up); and
    // whether the saved file holds an account a cron job could use. Never a password.
    res.json({ ...safeConfig, source: fromEnvironment() ? 'environment' : 'file', fileReady: fileReady() });
  });

  /**
   * Other settings were saved: the managers and the owner's fixed address hear it, through the account
   * from BEFORE the change, because the new one may lead nowhere (white-hat SEC-27: warnings were muted
   * by pointing the settings at a dead server). While the server's environment holds the account, saving
   * changes nothing that is sent, so nobody is written to.
   */
  function tellSettingsChanged(before, after) {
    if (fromEnvironment() || !mailOn(before)) return;
    const what = [['smtpHost', 'the mail server'], ['smtpPort', 'the port'], ['smtpUser', 'the account'], ['smtpPassword', 'the password'], ['recipientEmail', 'the address enquiries go to'], ['fromName', 'the sender\'s name']].filter(([k]) => String(before[k] ?? '') !== String(after[k] ?? '')).map(([, w]) => w);
    if (!what.length) return;
    const html = `<p>The site administrator changed the email settings of the Olira website on ${new Date().toUTCString()}: ${what.join(', ')}. This email still left through the settings from before.</p><p>If nobody expected this, tell the company owner and look at Email delivery in the admin: messages about enquiries and warnings may not arrive any more.</p>`;
    const mails = [...managerEmails(), ownerAddress()].filter(Boolean).map((to) => ({ to, subject: 'The email settings of the Olira website were changed', html, extra: { account: before } }));
    sendToEach(sendEmail, before, mails, (e) => logError('email_settings_notice_failed', e)).catch(() => {});
  }

  // Update email configuration (admin only)
  app.post('/api/email-config', adminAuth, (req, res) => {
    const { smtpHost, smtpPort, smtpUser, smtpPassword, recipientEmail, fromName } = req.body;

    if (!smtpHost || !smtpPort || !smtpUser || !recipientEmail) {
      return res.status(400).json({ error: 'Missing required email configuration fields' });
    }

    // the saved password is kept only for the same mail server, port and account: otherwise an
    // admin session could point the settings at another server and send it the password
    const saved = loadEmailConfig();
    const sameAccount = saved && saved.smtpHost === smtpHost && Number(saved.smtpPort) === parseInt(smtpPort) && saved.smtpUser === smtpUser;
    if (!smtpPassword && !sameAccount && saved?.smtpPassword) {
      return res.status(400).json({ error: 'Type the mail account\'s password again: the mail server or account changed.' });
    }
    const config = {
      smtpHost,
      smtpPort: parseInt(smtpPort),
      smtpUser,
      smtpPassword: smtpPassword || (sameAccount ? saved.smtpPassword : '') || '',
      recipientEmail,
      fromName: fromName || 'Olira Agro Industry'
    };

    if (saveEmailConfig(config)) {
      audit('email_config_saved', req);
      tellSettingsChanged(saved, config);
      res.json({ success: true, message: 'Email configuration updated successfully', source: fromEnvironment() ? 'environment' : 'file', fileReady: fileReady() });
    } else {
      res.status(500).json({ error: 'Failed to save email configuration' });
    }
  });

  return { sendEmail, loadEmailConfig, initializeEmailConfig };
}
