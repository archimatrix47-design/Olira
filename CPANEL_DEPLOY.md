# Deploying to cPanel

The site is an Express app (`server.js`) that serves the Astro build (`dist/`)
**and** the API. It is not a static site, so it runs under cPanel's Node.js
application support (Passenger) rather than being dropped into `public_html`.

Deployment is: **push to GitHub → pull in cPanel → click Deploy.** This is the only way the
site is deployed (the old Docker, Cloudflare tunnel and mini PC plan was removed in December 2026).

> **Replacing an existing site?** Start at
> [Replacing the current website](#replacing-the-current-website) instead — the
> order of operations differs, and step 0 is a backup.

---

## Replacing the current website

The domain already points at this cPanel account, so nothing here touches DNS.
That is worth knowing: rollback takes effect immediately, with no waiting for
propagation.

### Step 0 — Back up, and download the backup

**cPanel → Backup Wizard → Back Up → Full Backup**, then **download the file to
your own computer.**

Downloading is the part that matters. A backup left on the server is not a
backup — if the account itself has a problem, it is gone with everything else.
This archive is the only way back to the current site once step 1 runs.

Email accounts, forwarders, and DNS live outside `public_html` and are not
affected by replacing the website. Your `info@` mailbox keeps working.

### Step 1 — Clear the old site

Once the backup is downloaded, empty `public_html` in File Manager.

Delete the old `.htaccess` too. This matters more than it looks: a leftover
`.htaccess` (WordPress rewrite rules especially) can intercept requests before
Passenger sees them, and a leftover `index.html` or `index.php` can keep being
served for `/`. The symptom is the old site still appearing after a deploy that
reported success — confusing, and it sends you looking in the wrong place.

cPanel regenerates the `.htaccess` it needs in step 3.

### Step 2 — Clone the repository

**cPanel → Git Version Control → Create:**

- Clone URL: `https://github.com/archimatrix47-design/Olira.git`
- Repository path: `/home/<user>/olira`

**Clone before creating the Node.js app.** cPanel refuses to clone into a
directory that already has files in it, and creating the app populates that
directory first. Doing it the other way round fails.

Private repo? Add a deploy key in cPanel and paste the public key into GitHub
under Settings → Deploy keys.

### Step 3 — Create the Node.js app

**cPanel → Setup Node.js App → Create Application:**

| Field | Value |
|---|---|
| Node.js version | 20 (or any 18.17+) |
| Application mode | Production |
| Application root | `olira` (the directory you just cloned into) |
| Application URL | your domain |
| Application startup file | `server.js` |

Note the Node version — it goes in `.cpanel.yml` in step 6.

This creates `/home/<user>/nodevenv/olira/<version>/`, the environment
`.cpanel.yml` activates, and writes the `.htaccess` that routes the domain to
the app.

### Step 4 — Create the persistent data directories

In **Terminal**:

```bash
mkdir -p ~/olira-data ~/olira-uploads
```

These live **outside** the repo deliberately. See
[Why DATA_DIR must be outside the repo](#why-data_dir-and-uploads_dir-must-be-outside-the-repo).

### Step 5 — Set environment variables

In **Setup Node.js App**, add these to the application. They belong here, not in
git — `.env` is gitignored precisely so they are never committed.

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `ADMIN_PASSWORD` | your admin password |
| `JWT_SECRET` | a long random string |
| `DATA_DIR` | `/home/<user>/olira-data` |
| `UPLOADS_DIR` | `/home/<user>/olira-uploads` |
| `SMTP_HOST` | your mail host |
| `SMTP_PORT` | usually `465` |
| `SMTP_USER` | the sending mailbox |
| `SMTP_PASSWORD` | its password |
| `CORS_ORIGINS` | `https://oliraagroindustry.com,https://www.oliraagroindustry.com` |
| `SITE_URL` | `https://oliraagroindustry.com` |

`SMTP_PASSWORD` is the name the code reads. `SMTP_PASS` is ignored, and email
silently stays off.

`CORS_ORIGINS` is the list of sites allowed to post to the API. Admin sign in,
the team workspaces and the enquiry form all fail with a 403 if the live domain
is missing from it. `SITE_URL` is the address used in the workspace links inside
team notification email; it falls back to the first `CORS_ORIGINS` entry.

Weak or missing secrets do **not** stop the app. The public site keeps serving
and only `/admin` is locked, with `ADMIN LOGIN DISABLED` printed in the startup
log and `adminLoginEnabled: false` in `/api/health`. If sign in is refused after
a deploy, check those first.

### Step 6 — Check `.cpanel.yml` and deploy

`.cpanel.yml` sets `DEPLOY_HOME` (your home folder) and `NODEVER` (the Node
version from step 3) and runs `scripts/deploy.sh`, which copies the checkout
into the app, installs, builds from the app's data folder, restarts it and pings
IndexNow. Check both lines, then commit and push. To see what a deploy would do
without changing anything, in Terminal:

```bash
cd ~/repositories/Olira-live && DEPLOY_DRY=1 NODEVER=20 sh scripts/deploy.sh
```

Then: **Git Version Control → Manage → Pull or Deploy → Update from Remote →
Deploy HEAD Commit.**

### Step 7 — Verify before calling it done

Work through [Verifying a deploy](#verifying-a-deploy-actually-worked) below.
A green "deployment succeeded" only means the tasks exited without error — it
does not mean the site is serving.

---

## Every deploy after that

1. `git push` from here
2. cPanel → Git Version Control → **Manage** → *Pull or Deploy* tab
3. **Update from Remote** (fetches from GitHub)
4. **Deploy HEAD Commit** (runs `.cpanel.yml`)

Steps 3–4 are manual. cPanel does not deploy automatically when you push to
GitHub — GitHub has no way to notify it without extra webhook plumbing. If the
two clicks become tiresome, that can be automated later.

---

## A staging copy: staging.oliraagroindustry.com

A second copy of the site, with its own data, for checking a change before it
goes live. It asks for a password, tells search engines to stay out, loads no
Analytics or Ads tag, and never mails buyers or staff (`lib/staging.js`).

`scripts/deploy.sh` decides by branch: the checkout on `main` deploys to
`~/olira` (live), the checkout on `staging` to `~/olira-staging`. Any other
branch stops. So deploying the staging checkout cannot touch the live site,
**provided the `staging` branch is made from a commit that has this
`scripts/deploy.sh`** (an older `.cpanel.yml` copied to the live folder).

One-time setup, in this order:

1. **Domains → Create a New Domain:** `staging.oliraagroindustry.com`. The
   wildcard certificate already covers it, so it is on https at once.
2. **Terminal:** copy the live data so the copy has real products to show:
   ```bash
   mkdir -p ~/olira-staging-data ~/olira-staging-uploads
   cp -a ~/olira-data/. ~/olira-staging-data/ && cp -a ~/olira-uploads/. ~/olira-staging-uploads/
   rm -f ~/olira-staging-data/database.json
   ```
   **Do not skip the last line.** `database.json` holds the live site's database
   settings: left in place, the staging copy would read and write the live
   enquiries. Without it the copy keeps its enquiries in its own file.
   (The enquiries file comes along. Delete `~/olira-staging-data/inquiries.json`
   too if the copy should start without them.)
3. **Git Version Control → Create:** clone the same GitHub URL into
   `/home/oliraagr/repositories/Olira-stage`, then **Manage** and set the
   checked-out branch to `staging` (push a `staging` branch from GitHub first).
4. **Setup Node.js App → Create Application:** same Node version as live,
   application root `olira-staging`, application URL
   `staging.oliraagroindustry.com`, startup file `server.js`. Environment
   variables: the live list from step 5 with `DATA_DIR` and `UPLOADS_DIR`
   pointing at the staging folders, `SITE_URL` and `CORS_ORIGINS` set to
   `https://staging.oliraagroindustry.com`, a **different** `JWT_SECRET` (32
   characters or more: with a shorter one the copy switches admin and staff
   sign-in off, and `/api/health` shows `adminLoginEnabled: false`), and:

   | Variable | Value |
   |---|---|
   | `SITE_ENV` | `staging` |
   | `STAGING_PASSWORD` | the password testers type (user name `olira`, or set `STAGING_USER`) |
   | `STAGING_MAIL_TO` | optional: one address that receives every email the copy sends |

5. **Git Version Control → Manage (Olira-staging) → Deploy HEAD Commit.**

After changing a variable later: press **Done** on its row, then **Save**, then
run **Deploy HEAD Commit** again. The Restart button on the Node.js App screen
does not cycle the app on this host; the deploy does (`scripts/restart-app.sh`).

From then on: push to `staging`, deploy the staging checkout, check
https://staging.oliraagroindustry.com, then merge to `main` and deploy live.

---

## The enquiry database (MariaDB)

Without database settings the website keeps enquiries in `~/olira-data/inquiries.json`
(the newest 1,000). With them it keeps every enquiry in MariaDB, in the table
`olira_enquiries` (`lib/lead-store.js`): one row each, the whole record as JSON in
`doc`, and name, email, company, product, line, stage and owner as columns to sort
and filter in phpMyAdmin. cPanel's database backups include it.

One-time setup (the database `oliraagr_site` already exists):

1. **MySQL Databases → Add New User:** a user (for example `oliraagr_site`) with a
   strong password you keep. Then **Add User To Database**: that user,
   `oliraagr_site`, **ALL PRIVILEGES**. (A PostgreSQL user does not work: it is
   a different database server.)
2. **Admin → Overview → Site health → "Keep every enquiry in the MariaDB
   database":** the database, the user and its password, then **Save and
   check**. The website signs in and tries every step in a scratch table first;
   the settings are saved (in `~/olira-data/database.json`, readable by this
   account only) only when every step passes, and the site switches at once, no
   restart. "Enquiries kept in" then shows MariaDB with the count, and **Check
   the database** runs the same steps again any time.

Why the admin panel and not environment variables: on this host a changed
variable in Setup Node.js App can stay invisible to the running app until the
hosting company restarts the web server (the same reason the admin password is
read from a file). `DB_NAME`, `DB_USER` and `DB_PASSWORD` still work when the
app does see them; the settings saved in the admin win.

On its first start with the database the app makes the table and copies
`inquiries.json` in once, then renames the file `inquiries.imported-<date>.json`.

If the database stops answering, a new enquiry from the website is kept in
`~/olira-data/inquiries-pending.json` and moves in as soon as the database answers
again; the staff screens say the list cannot be reached; `/api/health` reports
`enquiryStore`, so the uptime check mails info@.

To go back to the file: delete `~/olira-data/database.json` (and any `DB_*`
variables). The file then starts empty; export the table from phpMyAdmin first if
you need the enquiries.

---

## Cron jobs (cPanel → Cron Jobs)

Set **Cron Email** to the address that should hear about problems. Cron mails
whatever a job prints, so both jobs are set up to print only when there is news.
Create the backup folder once first (Terminal: `mkdir -p ~/olira-backups`), or
the first night's job cannot open its log.

| When | Command | What it does |
|---|---|---|
| Daily 03:15 | `/bin/sh /home/oliraagr/olira/scripts/backup-data.sh >> /home/oliraagr/olira-backups/backup.log` | Archives `~/olira-data`, `~/olira-uploads` and an export of the enquiry database to `~/olira-backups`, checks the archive, keeps 14 days. Successes go to `backup.log`; a failure is mailed (see "Backups") |
| Daily 04:00 | `/bin/sh /home/oliraagr/olira/scripts/nightly-build.sh >> /home/oliraagr/olira-backups/nightly.log` | Rebuilds the pages from `~/olira-data` when the teams changed what they are built from that day (or once a week), so search engines and AI assistants read the catalogue as it is; then tells IndexNow. One run at a time; a build that fails keeps the old pages and is mailed (see "Nightly refresh") |
| Every 10 minutes | `/bin/sh /home/oliraagr/olira/scripts/uptime-check.sh` | Mails once when `/api/health` stops answering "ok", once when it is back |
| Every 15 minutes | `/bin/sh /home/oliraagr/olira/scripts/staff-reminders.sh >> /home/oliraagr/olira-backups/reminders.log` | The reminder emails to staff (WO-12): an enquiry waiting past its accept limit (in opening hours) and the 08:00 morning list, Monday to Saturday. Each email once (`~/olira-data/reminders-sent.json`); the admin's switch in Email delivery stops them all, and shows when the job last ran. Live app only: staging sends none. What goes wrong (no mail account it can see, an address that fails) shows there too, and is mailed once a day. The deploy log says "cron scripts see a mail account: yes" or "no" |

The uptime check runs on the same server: it catches the app failing, not the
whole server going down. A free outside monitor watching
`https://oliraagroindustry.com/api/health` covers that case.

### Nightly refresh

The pages are built at each deploy. What the teams save between deploys (a product, a
minimum order, a certificate) reaches the visitors at once through the API, but search
engines, AI assistants, `llms.txt` and the sitemap read the built pages. The 04:00 job
rebuilds them from the same data folder as the deploy, into `~/olira/dist-next`, and only a complete
build replaces `~/olira/dist`: a failed build leaves the site as it was, and cron mails the
last lines of `~/olira/tmp/nightly-build.log`. It skips the night when nothing the pages are
made of has changed and no certificate has ended since. Each good run notes the time in
`~/olira-data/nightly-status.json`: while that is less than two days old, the teams' product
screens say "Search engines see this from tomorrow", otherwise "at the next update". To run it
by hand (Terminal):

```bash
NIGHTLY_FORCE=1 /bin/sh ~/olira/scripts/nightly-build.sh
```

It must end with "nightly: rebuilt the pages". Do not deploy at 04:00: a deploy and the
refresh would both build at once.

---

## Backups

Every night `scripts/backup-data.sh` makes one archive,
`~/olira-backups/olira-backup-<date>_<time>.tar.gz`, with three folders in it:

| In the archive | What it is |
|---|---|
| `olira-data/` | Products, certificates, contact details, settings, staff accounts, statistics |
| `olira-uploads/` | Photos, logos and files |
| `olira-database/enquiries.sql` | The enquiries, quotes and buyer history, exported from MariaDB |

The script opens the archive again, counts the enquiries in it and writes the number
down; **Admin → Overview → Site health** shows it as "Last backup", and the Overview
warns after 48 hours without one. The database settings come from
`~/olira-data/database.json`, which the admin panel saves; there is nothing to fill in.
If any step fails, no archive is made, no older one is deleted, and cron mails why.

**After setting up the job, run it once by hand** (Terminal) and read what it says. It
must end with "OK: wrote ..." and the number of enquiries the admin panel shows:

```bash
/bin/sh ~/olira/scripts/backup-data.sh
```

**Private.** An archive holds buyers' names, addresses and files, and the site's
settings with their passwords. The folder and the archives are readable by this
account only; keep it that way, and never put one in `public_html` or an email.

### One copy a month must leave the server

The archives sit on the same server as the site. If the account is lost, they are
lost with it. Once a month: File Manager → `olira-backups` → the newest archive →
**Download**, and keep it in a place only you can open (an encrypted disk, or a
private folder in your own cloud storage). Delete the copy of three months ago.

### Restoring

Unpack the archive in a private folder first, and take from it what is needed:

```bash
umask 077
mkdir -p ~/restore
tar -xzf ~/olira-backups/olira-backup-<date>_<time>.tar.gz -C ~/restore
```

**The enquiries.** The import puts the table back as it was on the night of the
backup: enquiries that arrived later are not in it.

1. phpMyAdmin → `oliraagr_site` → table `olira_enquiries` (if it is still there) →
   **Export** → Go. Keep that file until everything is checked.
2. Download `restore/olira-database/enquiries.sql` with File Manager.
3. phpMyAdmin → `oliraagr_site` → **Import** → that file → Go.
4. **Admin → Overview → Site health:** "Enquiries kept in" shows the number that
   "Last backup" showed.

**A setting, a product or a photo.** Copy the single file back, for example
`cp ~/restore/olira-data/products.json ~/olira-data/products.json`, or a photo from
`~/restore/olira-uploads/`.

**Everything, or a new account.** Deploy the site first, then move the empty folders
aside and the saved ones in, make the database and its user in cPanel, import
`enquiries.sql` as above, restart the app, and save the new database password in
**Admin → Overview → Site health**:

```bash
mv ~/olira-data ~/olira-data.old; mv ~/restore/olira-data ~/olira-data
mv ~/olira-uploads ~/olira-uploads.old; mv ~/restore/olira-uploads ~/olira-uploads
sh ~/olira/scripts/restart-app.sh ~/olira
```

Afterwards delete `~/restore` and the `.old` folders: they hold the same personal data.

---

## Rolling back

Because DNS never changed, rollback is immediate.

**If the new site is broken but the old one is still needed:** restore the
downloaded full backup through cPanel → Backup Wizard → Restore, or upload the
old `public_html` contents and `.htaccess` back through File Manager. Then stop
or remove the Node.js app in Setup Node.js App so it stops claiming the domain.

**If a deploy broke a working new site:** you do not need the backup. Roll the
code back instead —

```bash
git revert <bad-commit>
git push
```

— then Update from Remote + Deploy HEAD Commit. Reverting is safer than
`reset --hard` here, because the deployed commit stays in history rather than
disappearing from under the server.

Live content in `~/olira-data` and `~/olira-uploads` is untouched by either
path, since neither is in git.

---

## Why `DATA_DIR` and `UPLOADS_DIR` must be outside the repo

Everything edited on the site — in the admin panel (certifications, contact
details, branding, staff accounts), the marketing workspaces (products, social
links, partner logos) and the manager's workspace (enquiries) — together with
uploaded images and analytics history, is stored as files, not in a database.

`data/*.json` is **tracked in git**. If `DATA_DIR` pointed at the repo folder,
the next deploy would check out the committed versions over the live ones and
silently reset every edit made through the admin panel and the workspaces. Uploaded images, which
are not in git at all, would be deleted outright.

Pointing both variables outside the repo keeps live content on a completely
separate path from anything git touches. On first boot the app copies the
committed defaults into an empty `DATA_DIR` to seed it, then never overwrites
them again.

**Back up `~/olira-data` and `~/olira-uploads` before any risky change.** They
are not in git, so nothing else holds a copy.

---

## Verifying a deploy actually worked

1. Load the homepage and confirm your latest change is visible.
2. Hard-refresh (Ctrl+F5). A cached copy of the *old* site is the most common
   reason a correct deploy looks like it failed.
3. Load `/admin` and log in.
4. Submit a test inquiry and confirm the email arrives.
5. Confirm products show your admin edits, not the git defaults — this is the
   check that catches a wrong `DATA_DIR`.

## When something goes wrong

**Deploy log:** cPanel → Git Version Control → Manage → *Pull or Deploy*.
**App log:** the path shown in Setup Node.js App.

| Symptom | Likely cause |
|---|---|
| Old site still showing | Leftover `index.html`/`index.php`/`.htaccess` in `public_html`, or browser cache |
| `npm: command not found` | Node version in `.cpanel.yml` ≠ the one in Setup Node.js App, so the `nodevenv` path does not exist |
| `source: not found` | The task shell is not bash — change `source` to `.` in `.cpanel.yml` |
| Clone fails, directory not empty | The Node.js app was created before the clone — see step 2 |
| `npm ci` fails on lockfile | `package-lock.json` missing from the repo; it must stay committed |
| Deploy succeeds, site unchanged | Passenger did not restart — check the `tmp/restart.txt` task ran |
| App will not start | Missing `JWT_SECRET` / `ADMIN_PASSWORD`, or startup file is not `server.js` |
| Admin edits reverted after deploy | `DATA_DIR` is pointing inside the repo |
| 503 / "Application error" | App crashed on boot — read the app log, usually a missing env var |

---

## Restart-free admin password recovery

This host's LiteSpeed/CloudLinux setup does not reliably restart the Node app, so
changing `ADMIN_PASSWORD` via the env var can silently never take effect (this
caused a long lockout). The app now supports changing/recovering the admin
password **without any restart**, by reading from `DATA_DIR` live:

**Routine change (logged in):** `POST /api/admin/change-password` with
`{ "newPassword": "…" }` and your admin token. Writes `DATA_DIR/auth.json` (a
hash); effective on the next login. (A form for this can be added to the admin panel.)

**Recovery (locked out or password unknown):**
1. cPanel → **File Manager** → go to your `DATA_DIR` (`/home/oliraagr/olira-data`).
2. Create a file named **`admin-reset.txt`** containing only the new password
   (12+ characters), no quotes, no trailing spaces.
3. Go to `/admin` and log in with that new password. The app adopts it, deletes
   `admin-reset.txt`, clears any lockout, and re-enables login — **no restart**.

Precedence: `auth.json` override → else the `ADMIN_PASSWORD` env var. The env var
remains the fallback for a fresh deploy.

The admin-login flood guard is now `ADMIN_LOGIN_RATE_PER_MIN` (default 10).

---

## Reliably restarting the app (this host)

The cPanel Restart button, Stop/Start, cloudlinux-selector, and tmp/restart.txt
do NOT reliably cycle the process on this host — a worker once ran 20+ days
ignoring every restart, which caused an outage and a password that never updated.
The process serving requests is a LiteSpeed worker named lsnode:/home/oliraagr/olira/
(not server.js). To force a real restart after any deploy or env-var change:



Then load the site once to trigger a fresh spawn, and check /api/health. The
Deploy HEAD Commit flow runs this automatically now.
