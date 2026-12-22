# Moving SRV+ to the company cloud

## Recommended set-up

| Part | Service |
|---|---|
| Application | Azure App Service (Linux container from the `Dockerfile`), one instance, HTTPS only |
| Data | Persistent disk mounted at `/data`. SQLite needs block storage or a local disk; do not put the live database on a network share, OneDrive or SharePoint |
| Master key | Azure Key Vault, passed as `SRV_MASTER_KEY` |
| Sign-in | Microsoft Entra ID (`ENTRA_*`, `SSO=1`). People are matched by work email, so no SRV+ passwords are needed |
| Email | Microsoft Graph (`MAIL_MODE=graph`, `MAIL_FROM`) from a shared mailbox |
| Reports | `REPORT_DIR` or the Excel downloads, saved to an administrators-only SharePoint folder |

If IT prefers Azure SQL or another managed database, only `server/store.js` changes. It has six small functions for records plus append, range and verify for the audit trail.

SRV+ keeps one process per database. That fits a few hundred people; it is not built to run as several instances.

## What to ask IT for

1. An App Service or a virtual machine with persistent disk, and an internal web address with a certificate.
2. An Entra app registration. Redirect address: `https://<address>/auth/callback`. Sign-in permissions: `openid`, `profile`, `email`.
3. For email: permission to send from one shared mailbox. The exact request is in [OUTLOOK.md](OUTLOOK.md).
4. A Key Vault secret for the master key.
5. A security review and penetration test before opening it to everyone.

## Settings

See `.env.example`. Behind a proxy that ends HTTPS, set `PUBLIC_URL=https://...` and `TRUST_PROXY=1`.

## Before opening it to everyone

- [ ] HR owner named, and HR and data protection approval recorded
- [ ] Approved flexi policy text in English and Arabic replaces the placeholder
- [ ] Real basket names, budgets and departments loaded
- [ ] Microsoft sign-in tested, or two-step sign-in required for administrators
- [ ] Email tested with one request of each type
- [ ] Partner agreements signed and one shop tested with the QR card
- [ ] A backup restored on another machine with the stored master key
- [ ] Repository moved to the company account and set to private
- [ ] Trial data removed: start with an empty data folder

## Backups

SRV+ writes a daily encrypted copy of the database to `data/backups` and keeps 14. Copy `data/backups` and `data/files` to separate storage, and keep the master key somewhere else.

## Not included yet

- NFC cards and Apple or Google Wallet passes. The QR address can be reused for both; Apple Wallet needs a company developer certificate.
- A direct link to payroll. Approved amounts are exported to Excel.
