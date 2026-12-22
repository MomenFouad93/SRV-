# SRV+ project notes

Read this first when continuing the project.

## State (22 Dec 2026, version 1.2)

Employee benefits portal, English and Arabic. Node 22, no third-party packages. Public demo: https://momenfouad93.github.io/SRV-/ (branch `gh-pages`, built from `dist/`).

- `core/core.js`: every rule and permission. Routes are declared with `R('METHOD /path', permission, handler, options)`.
- `server/`: web server, encrypted SQLite, Microsoft sign-in, email (Graph or classic Outlook), setup.
- `public/app.js`: all screens. Every text is written as `L('English', 'عربي')`.
- `core/starter.js`: starter offers, benefits, news. Live in the demo, drafts in a real installation.
- `public/demo.js`: the same core running in the browser with invented people.

## Decisions

- Three administrators only. Only administrators add, import or remove employees.
- 20,000 EGP flexi budget each, three baskets. Closing an approved request keeps the money spent; rejecting returns it.
- First sign-in: VISA number and a first password (shared for the trial, or one code per person), then a personal password.
- Three wrong passwords lock the account; an administrator opens it. Administrators' own accounts reopen after 15 minutes.
- After go-live it runs on the company cloud only. SharePoint holds reports, never the live database.

## Rules

- This repository is public. Never commit names, emails, VISA numbers, codes, keys or the trial file. `private/` is ignored by git.
- Never change the storage name `K` in `public/demo.js` unless the data shape changes: it would erase people's trial data.
- After every change: `npm test`, `npm run build:demo`, push `main`, then publish `dist/` to `gh-pages`. Open copies update by themselves within about a minute of the deployment (`version.json`).

## Waiting for

Real HR policy, offers and announcements; the Department column; final basket names; IT approval, hosting, mailbox and Entra application (`docs/GO-LIVE.md`, `docs/OUTLOOK.md`); a security test before opening it to everyone.
