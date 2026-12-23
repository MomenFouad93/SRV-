# Security

## Controls

| Area | Control |
|---|---|
| Passwords | scrypt (N=32768) with a random salt. Minimum 10 characters; names, VISA numbers and common patterns are refused |
| First sign-in | A different random one-time code per person. It expires, and it stops working once the person sets a password |
| Shared first password | Optional. Until a person signs in for the first time, a colleague who knows their VISA number could sign in as them. Use it for a trial and start all accounts quickly, or use different codes. It is never used for accounts with extra access |
| Joiners and leavers | Only administrators add, import or remove employees. Removing one ends every session and stops the card at once |
| Wrong passwords | After 3 wrong tries (3 to 10 in Settings) the account locks. An administrator gets a message, opens it, and can send a personal one-time code. Administrators' own accounts reopen after 15 minutes so they cannot all be locked out. Another person's wrong tries do not stop a browser the employee already used. Failures per network address are also limited |
| Two-step sign-in | Authenticator app codes. Settings can require it for administrators |
| Sessions | Random token, stored hashed. HttpOnly and SameSite=Strict cookie, idle limit, 12-hour maximum |
| Permissions | Checked on the server for every request. Refusals are logged |
| Limited roles | Nobody can change or reset an account that has a permission they do not hold |
| Separation of duties | Nobody can decide on their own request or change their own budget |
| Stored data | Every record, audit entry and file is encrypted with AES-256-GCM. The key is kept outside the data folder |
| Audit trail | Append-only in the database. Entries are chained with a keyed hash, so an edited, reordered or deleted entry in the middle is detected. Export it regularly to a separate place to detect removal of the newest entries |
| Browser | Strict content security policy, no inline scripts, no outside resources, no framing |
| Assistant | Searches inside the page over what the person is already allowed to see. Typed questions are not sent anywhere and not stored; the audit trail records only that a question was asked and whether an answer was found. Voice uses the browser's own speech service (Google, Microsoft or Apple), so IT can block the microphone if policy requires it |
| Employee card | Signed code that changes every minute. A shop sees a first name and an initial only |
| Uploads | PDF, PNG, JPG and WebP only, checked by content, up to 5 MB |

## What this does not cover

- An administrator of the computer or server that holds both the data and the master key can read the data.
- The fixed card mode allows screenshots. A screenshot can be passed to someone else until the card is replaced.
- Without HTTPS, passwords can be read on the network. Use HTTPS for anything beyond one computer.
- An outside penetration test has not been done.

## Personal data

SRV+ records each person's activity, including time spent on offers. People see a notice and confirm it at first sign-in. Before real use, HR and the data protection officer should approve the purpose, who can see individual activity and how long it is kept (Egypt's Law 151 of 2020 and group policy).
