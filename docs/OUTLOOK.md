# Connecting SRV+ to the company Outlook

Employee addresses come from the `Email Address` column of the employee sheet, or from Admin > People > Add employee. There is nothing else to fill in.

## Who gets what

| When | Who gets the email |
|---|---|
| An employee sends a request, asks a question, redeems points or suggests a benefit | Everyone who can handle requests: the administrators, and anyone you give the request permission |
| An account locks, or someone asks for help to sign in | The administrators |
| An administrator unlocks an account or sends a new code | That employee, with the one-time code |
| HR decides on a request | That employee |
| Someone saves a favourite or uses the card at a shop (both off by default) | Everyone who can handle requests |
| An administrator posts news and ticks "Email employees about it now" | Everyone who can see that item, as hidden recipients (BCC) |

Switch each alert on or off in Admin > Settings > Email alerts. "Send me a test email" checks the connection. Alerts to HR contain the request number, its type and the employee's name. No message contains amounts, reasons or documents. Only the sign-in message contains a one-time code. If the item has a start date, the email goes out on that day. When the mail service is down, SRV+ waits and tries again; failed messages can be sent again from Settings.

## Way 1: Outlook on your computer (for the trial)

Needs Windows with **classic** Outlook, signed in to your company account. The new Outlook app does not support this.

1. Open `.env` (copy `.env.example` if it does not exist) and set `MAIL_MODE=outlook`.
2. Restart SRV+ and press "Send me a test email" in Settings.

Emails go out from your own mailbox and only while your computer and SRV+ are on. Company policy may block it. Ask IT before using it with employees.

## Way 2: company mailbox (for go-live)

SRV+ sends through Microsoft 365 from a shared mailbox, for example `srvplus@<company domain>`. IT sets it up once.

Text to send to IT:

> We are preparing SRV+, an internal employee benefits portal. Please help us with the following:
>
> 1. A shared mailbox for SRV+ notifications.
> 2. An application in Microsoft Entra ID, with its tenant ID, client ID and a client secret (or certificate) delivered through your secret store.
> 3. Permission for this application to send email from that one mailbox only, using Role Based Access Control for Applications in Exchange Online: a management scope for the mailbox and the role "Application Mail.Send". Please do not also grant Mail.Send tenant-wide in Entra ID, because that would allow every mailbox.
> 4. For Microsoft sign-in, the redirect address `https://<SRV+ address>/auth/callback`.

Microsoft's guide: https://learn.microsoft.com/exchange/permissions-exo/application-rbac

Then set in `.env` or the cloud settings:

```
ENTRA_TENANT_ID=...
ENTRA_CLIENT_ID=...
ENTRA_CLIENT_SECRET=...
MAIL_MODE=graph
MAIL_FROM=srvplus@<company domain>
PUBLIC_URL=https://<SRV+ address>
```
