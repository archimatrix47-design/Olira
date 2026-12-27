# Security

How this website protects its visitors, its buyers and the people who work on it. Each sentence
describes what the code does today; `test/papers.test.js` holds this page to a part of that.

## Reporting a problem

Write to **security@oliraagroindustry.com** (also in `public/.well-known/security.txt`). Say which
page or address it concerns and how to see it again. Please do not test on the live website with
scanners, load or other people's data, and give us time to repair it before you publish it.

## What protects the site

- **Signing in.** The passwords people choose are stored as slow, salted hashes (scrypt). Sign-ins from
  one address are limited, and repeated wrong passwords lock further tries for a while. How many
  sign-ins a minute is a setting (`ADMIN_LOGIN_RATE_PER_MIN`, see `.env.example`). Sessions end by
  themselves, and at once after signing out or a new password.
- **Roles.** The admin, the two teams, the managers and the accountant each reach only their own
  part. The server checks this on every request, not only the page.
- **What people send.** Everything that arrives is checked and cleaned on the server and written
  into pages and emails as text, never as code. Requests are limited in size and number.
- **Files.** Pictures for the pages are drawn again from scratch. Files kept as sent are checked
  first: their type is read from the content, hidden camera and location data is taken out of pictures, and
  PDFs with scripts or files inside are refused.
- **Phone numbers** are never in the page source, the public answers of the server, the data for search engines or
  `llms.txt`. A visitor gets them by pressing a call or WhatsApp button.
- **The browser** runs only scripts that belong to this site (a strict content security policy,
  inline scripts by their hash) and may not show the site inside another one. The live site is reached over
  HTTPS only.
- **Passwords and keys** stand in the server's settings, never in this repository, which is public. Without a
  safe secret the staff sign-in stays closed while the public pages go on working.
- **A log** notes sign-ins, failed sign-ins and changes made by staff.
- **Dependencies** are checked with `npm audit` on every push (`.github/workflows/ci.yml`).

## Personal data

What a buyer sends is stored on the server that runs the website, in the company's mailbox and in
the backups. What we keep, why, and for how long stands on the website's Privacy page
(`/privacy/`). Nothing is deleted by itself: a person looks first.

## If something has gone wrong

1. Change the admin password on the admin page. Change `JWT_SECRET` in the server's settings and restart the app
   (`CPANEL_DEPLOY.md` says how): that ends every session.
2. Read the activity log on the admin page, and look at the staff accounts and the email settings for changes nobody made.
3. Change the password of the mailbox the site sends from.
4. Restore from a backup if data was changed. `CPANEL_DEPLOY.md` says where the backups are.
