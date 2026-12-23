# SRV+

Employee benefits portal, in English and Arabic: flexi wallet, offers, announcements, requests to HR, a QR employee card, an assistant that answers questions about the system, analysis and an audit trail.

**Demo (invented people):** https://momenfouad93.github.io/SRV-/

> This repository holds code only. Never commit the employee sheet, sign-in codes, the database or keys. `.gitignore` blocks them and the tests check for them.

## Run it on Windows

1. Install [Node.js 22 LTS](https://nodejs.org) (22.13 or newer), or put a portable `node.exe` in a folder named `runtime`.
2. Put the employee Excel file in `private/`. Columns: `Employee Name`, `VISA`, `Email Address`. Optional: `Department`, `Job Title`, `Flexi Budget`.
3. Double-click `start.bat`. On the first start it asks for the administrators' VISA numbers and the first password: one for everyone, such as `1234`, or a different code per person (safer). Administrators always get their own code. The list goes to `private/SRV_Plus_First_Sign_In_Codes_CONFIDENTIAL.xlsx`.
4. Copy the master key file (its path is printed) to a safe place. Without it the data cannot be opened.

`start-demo.bat` runs the same server with invented people. On other systems: `npm run setup`, `npm start`, `npm run demo`, `npm test`.

The starter offers, benefits and announcements load as drafts. An administrator publishes each one after confirming it.

## Private trial file

`node tools/build-trial.js private/employees.xlsx --admins VISA1,VISA2 --first 1234` writes one HTML file with the real accounts to `private/`. It runs offline on one device. Treat it like the employee sheet: do not put it on GitHub or in a public place.

## What is inside

| Folder | Content |
|---|---|
| `core/` | All business rules and permission checks. No web server or database code |
| `server/` | Web server, encrypted SQLite storage, Microsoft sign-in, email, first-time setup |
| `public/` | The screens |
| `test/` | Security and business rule tests |
| `docs/` | [Security](docs/SECURITY.md) and [go-live guide for IT](docs/GO-LIVE.md) and [Outlook connection](docs/OUTLOOK.md) |

There are no third-party packages, so there is nothing to download at install time.
