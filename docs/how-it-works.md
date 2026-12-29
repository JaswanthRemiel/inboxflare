# How Inboxflare works

For people who want to know what happens to their mail, or who want to change the code.

## The parts

| Part | At Cloudflare | Code |
| --- | --- | --- |
| Receiving | Email Routing hands each message to the Worker | `src/worker/receive.ts` |
| Sending | The `send_email` binding | `src/worker/mail.ts` |
| Lists, people, settings, search | A D1 database, with SQLite's FTS5 for search | `migrations`, `src/worker/store.ts` |
| Originals, message HTML, attached files | An R2 bucket | `src/worker/store.ts` |
| Your addresses | Cloudflare's API, with the token you gave | `src/worker/cloudflare.ts`, `src/worker/addresses.ts` |
| The app | Static files served by the same Worker | `src/app` |

## When mail arrives

1. The Worker looks for the exact address, then the same address without its `+tag`, then the domain's catch-all. If there is none, or the address is paused, the sender is told the mail was refused.
2. The original goes to R2 first, then the message, its search entry and its conversation are written to D1 together. A row never points at a file that is missing.
3. A message that was delivered twice is stored once.
4. If the message fails the sender's own DMARC check, it goes to Spam. Only the result written by Cloudflare's mail server counts.
5. If the address also forwards, the copy is sent on after it is stored. If an address only forwards and that fails, the message is kept in the inbox instead of being lost.
6. Everyone who reads the address gets a notification, but not for spam.

If storing fails, Cloudflare reports a temporary problem to the sender's mail server, which normally tries again later.

## Addresses

Moving an address here changes its routing rule at Cloudflare to point to the Worker. The old rule is saved. Removing the address puts it back, unless someone changed the rule since. Rules the app does not understand are never touched.

The app refuses to turn on receiving for a domain while another mail provider's MX record is there.

## Who can read what

- Access is per address. Each query for mail is limited to the addresses the signed-in person was given
- The owner manages addresses and people, and reads only the addresses they are ticked for. Mail of a removed address goes to the owner
- Drafts belong to the person who wrote them
- Whoever can sign in to the Cloudflare account can read everything. Mail is not encrypted against that

## Passwords and keys

- Passwords are stored as salted PBKDF2 hashes. Sessions and invitation links are stored as SHA-256 hashes, so the database does not contain anything that signs in
- The session cookie is `HttpOnly` and `SameSite=Strict`, and writes from other websites are refused
- Sign-in attempts are limited to about 8 a minute from one network address
- The Cloudflare token and the AI key are encrypted with AES-GCM. The key for that comes from `SETUP_KEY`, which is not in the database

## Hostile email

An email's HTML is shown in a sandboxed frame, with a content policy that blocks scripts and forms. Remote images, fonts and other content stay blocked until you ask for images. Attached files are served so that they can't run as part of the app.

## AI help

Off without a key. When someone presses the button, the text of that one conversation goes to the service the owner chose, and the answer comes back to the screen. Nothing is sent as an email on its own. The emails are given to the model as material, with the instruction not to follow anything written in them. No such instruction is perfect, so read a draft before you send it.

Anthropic is reached through its own library. OpenAI, Google Gemini, OpenRouter and other services share one piece of code that speaks OpenAI's chat format. Another service needs an `https` address on the public internet, so a model running on your own computer only works if you give it one. The code is in `src/worker/ai.ts`, and the list of services in `src/worker/lib.ts`.

## Notifications

Standard Web Push. The sender, subject and first words are encrypted for your device, and pass through the push service of your browser's maker.

## Tests

`npm test` starts the built app in Cloudflare's local runtime with a pretend Cloudflare API next to it, then uses it the way a browser would. It needs no account and touches nothing outside your computer.
