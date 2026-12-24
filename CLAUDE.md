# SRV+ Next project notes (branch `next`)

Parallel version asked for on 24 Dec 2026. The original stays on `main` and at https://momenfouad93.github.io/SRV-/ . This branch is published to https://momenfouad93.github.io/SRV-/next/ and has its own browser storage. Do not merge into `main` until Momen says so.

What is different: shorter home; offers and marketplace are one place (`#hub/market`, `#offers` redirects); flexi reminder before 31 December (`remindDays`, `tick()`); star ratings only after use, shown from 3 ratings on, HR sees no names; life shortcuts moved into the assistant.

Read this first when continuing the project.

## State (23 Dec 2026, version 1.3)

Employee benefits portal, English and Arabic. Node 22, no third-party packages. Public demo: https://momenfouad93.github.io/SRV-/ (branch `gh-pages`, built from `dist/`).

- `core/core.js`: every rule and permission. Routes are declared with `R('METHOD /path', permission, handler, options)`.
- `server/`: web server, encrypted SQLite, Microsoft sign-in, email (Graph or classic Outlook), setup.
- `public/assist.js`: the assistant. Pure search over what the person can already see, no AI service. New words go in `IDEA`, questions about the system in `HOW`, and every fix gets a line in `test/assist.test.js`.
- `public/app.js`: all screens. Every text is written as `L('English', 'عربي')`.
- `core/starter.js`: starter offers, benefits, news. Live in the demo, drafts in a real installation.
- `public/demo.js`: the same core running in the browser with invented people.

## Decisions

- Three administrators only. Only administrators add, import or remove employees.
- 20,000 EGP flexi budget each, three baskets. Closing an approved request keeps the money spent; rejecting returns it.
- First sign-in: VISA number and a first password (shared for the trial, or one code per person), then a personal password.
- The demo and the trial file go straight in with VISA + 1234 and do not ask for a new password (`ctx.direct`, set only in `public/demo.js`). The real server must never set it. VISA is accepted in any letter case.
- Home: four parts (My benefits, Flexi benefits, Employee marketplace, My wellbeing) agreed with HR; What is new on the left; offers move between parts by category and basket, benefits by their `pillar` field.
- No points or recognition: the company has a separate Recognition system.
- Sizes are in rem and `html{font-size}` grows with the window; the person can choose 80 to 175%.
- Three wrong passwords lock the account; an administrator opens it. Administrators' own accounts reopen after 15 minutes.
- After go-live it runs on the company cloud only. SharePoint holds reports, never the live database.

## Rules

- This repository is public. Never commit names, emails, VISA numbers, codes, keys or the trial file. `private/` is ignored by git.
- Never change the storage name `K` in `public/demo.js` unless the data shape changes: it would erase people's trial data.
- After every change: `npm test`, push this branch (`next`), then run `tools/publish-demo.sh`. Open copies update by themselves within about a minute of the deployment (`version.json`).

## Waiting for

Real HR policy, benefits text (medical, life, car, fuel), offers and announcements; the Department column and job level (benefits per level come later); final basket names; IT approval, hosting, mailbox and Entra application (`docs/GO-LIVE.md`, `docs/OUTLOOK.md`); a security test before opening it to everyone.
