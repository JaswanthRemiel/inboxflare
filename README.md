<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/svg/logo-white.svg">
    <img src="brand/svg/logo-flare.svg" alt="Inboxflare" height="56">
  </picture>
</h1>

Email for your own domains, running in your own Cloudflare account. Read, answer and send from every address you own, and decide where each one's mail goes.

[![Tests](https://github.com/JaswanthRemiel/inboxflare/actions/workflows/test.yml/badge.svg)](https://github.com/JaswanthRemiel/inboxflare/actions/workflows/test.yml)
[![Latest version](https://img.shields.io/github/v/release/JaswanthRemiel/inboxflare?label=version&color=d81e4a)](https://github.com/JaswanthRemiel/inboxflare/releases)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-d81e4a)](LICENSE)
[![Runs on Cloudflare Workers](https://img.shields.io/badge/runs_on-Cloudflare_Workers-1d1d1f)](https://developers.cloudflare.com/workers/)
[![Written in TypeScript](https://img.shields.io/badge/written_in-TypeScript-1d1d1f)](tsconfig.base.json)
[![Ask in Discussions](https://img.shields.io/badge/help-Discussions-1d1d1f)](https://github.com/JaswanthRemiel/inboxflare/discussions)
[![Sponsor](https://img.shields.io/badge/sponsor-Inboxflare-d81e4a)](https://inboxflare.remiel.in/sponsor)

[Try the demo](https://inboxflare.remiel.in/demo) · [Setup guide with pictures](https://inboxflare.remiel.in/guide) · [Questions and answers](https://inboxflare.remiel.in/faq) · [How it compares](https://inboxflare.remiel.in/compare)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/inbox-dark.png">
  <img src=".github/images/inbox-light.png" alt="The inbox: folders and addresses on the left, the list of conversations, and an open email with a reply box.">
</picture>


[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JaswanthRemiel/inboxflare)

Never used Cloudflare? Follow the [setup guide](https://inboxflare.remiel.in/guide) instead of the button alone.

> [!NOTE]
> Inboxflare is new. Keep a second way to reach important mail until you trust it. An address can keep its mail here and send a copy to your old mailbox.

## Contents

- [What it does](#what-it-does)
- [What it doesn't do](#what-it-doesnt-do)
- [What it costs](#what-it-costs)
- [Try it on your computer](#try-it-on-your-computer)
- [Set it up](#set-it-up)
- [Update](#update)
- [Settings for developers](#settings-for-developers)
- [Your data](#your-data)
- [How it works](#how-it-works)
- [Working on it](#working-on-it)
- [Help](#help)

## What it does

**Mail**

- One inbox for all your addresses, with search, conversations, files, spam and archive. Each address has its own colour, so you see where mail arrived
- Bold text, lists, links and files when you write. Drafts save as you type, without the attached files
- Click a sender to see their other mail and the files they sent
- Remote images, which can tell the sender you opened their mail, stay hidden until you ask for them
- In dark mode, emails designed for a white page are recoloured to match. One click shows the original

**Addresses**

- One page shows every address on your domains. Each one keeps its mail here, forwards it, does both, or is paused
- Finds the forwards you already have at Cloudflare and moves them here. Removing one later puts the original forward back
- A catch-all for mail to addresses you never made

<img src=".github/images/addresses.png" alt="The Addresses page: four addresses with a choice of what happens to their mail, and two that still go to Gmail with a Move here button." width="800">

**People and devices**

- Any number of people. Each signs in on their own and sees only the addresses you share with them. A shared address has one inbox, so everyone sees what was read, answered or archived
- Installs on an iPhone, Android or computer, with notifications for new mail
- Your own name, icon and colour, in light and dark

<p>
  <img src=".github/images/phone-inbox.png" alt="The inbox on a phone." width="220">
  <img src=".github/images/phone-email.png" alt="An open email on a phone." width="220">
  <img src=".github/images/phone-notifications.png" alt="The steps to turn on notifications on an iPhone." width="220">
</p>

**AI, if you want it**

- Summaries and reply drafts by Claude, OpenAI, Google Gemini, a model on OpenRouter, or any service with an OpenAI-compatible API
- You bring your own key. It is off until you add one, and runs only when someone presses the button

## What it doesn't do

- **Work in Apple Mail, Outlook or Gmail's app.** Those need IMAP, which Cloudflare Workers can't offer
- **Import old mail.** New mail arrives from the day you add an address
- **Learn about spam.** Mail that fails the sender's own DMARC check goes to Spam, and that is all
- **Calendars and contacts**

One email can go to 50 people, with files of 18 MB in total. Cloudflare accepts incoming mail up to 25 MiB.

## What it costs

Inboxflare is free, with no paid version. You pay Cloudflare for what you use:

| You want to | Cloudflare plan | Cost |
| --- | --- | --- |
| Receive mail on any number of addresses | Free | $0 up to 10 GB of mail |
| Send to addresses you verified at Cloudflare | Free | $0 |
| **Send to anyone** | **Workers Paid** | **from $5 a month**, with 3,000 emails, then $0.35 per 1,000 |

Without Workers Paid, sending to an address you have not verified fails and Inboxflare tells you so. Prices were checked on 30 December 2026 on Cloudflare's pages for [email](https://developers.cloudflare.com/email-service/platform/pricing/), [storage](https://developers.cloudflare.com/r2/pricing/) and [Workers](https://developers.cloudflare.com/workers/platform/pricing/).

AI help is billed to you by the service you choose. With Anthropic it uses Claude Opus 5.6. With the others you pick the model.

## Try it on your computer

You need Node.js 24 or newer. Or try the [demo in your browser](https://inboxflare.remiel.in/demo).

```sh
git clone https://github.com/JaswanthRemiel/inboxflare
cd inboxflare
npm install
npm run build
npm run demo
```

This opens a filled example with a pretend Cloudflare account. It sends nothing and deletes itself when you stop it.

## Set it up

Your domain must already use Cloudflare for DNS, and R2 must be turned on in your account. R2 asks for a checkout once, even for free use.

1. Deploy. Cloudflare creates the database and the mail storage. The setup key is a long key you make up, at least 12 characters. It stops a stranger from claiming your inbox before you do.

   With the button above, enter it as `SETUP_KEY` and keep the project name `inboxflare`. Or from a terminal:

   ```sh
   git clone https://github.com/JaswanthRemiel/inboxflare
   cd inboxflare
   npm install
   npx wrangler login
   npm run deploy
   npx wrangler secret put SETUP_KEY
   ```

2. Open the address the deploy printed, enter the setup key, and choose a username and password. The setup screens then take you through the steps below. You can stop and come back, or run them again from Settings.

3. Connect Cloudflare. The app links to the page where you create an API token, limited to the domains you want to use. It needs these permissions:

   | Scope | Permission | Access |
   | --- | --- | --- |
   | Zone | Zone | Read |
   | Zone | Zone Settings | Edit |
   | Zone | DNS | Edit |
   | Zone | Email Routing Rules | Edit |
   | Account | Email Routing Addresses | Edit |
   | Account | Email Sending | Edit |

4. Add addresses on the Addresses page.

To use your own web address, add it to the Worker at Cloudflare under Settings, Domains & Routes.

**Keep the setup key.** It encrypts the token and the AI key you save in the app, and the owner can sign in with it after forgetting their password. If you change it, enter both keys again.

If you change `name` in `wrangler.jsonc`, change `WORKER_NAME` to match, or mail will not reach the app.

### On an iPhone

Open your Inboxflare in Safari, tap Share, then Add to Home Screen. Open it from the new icon and turn on notifications in Settings. Apple only allows them for apps on the Home Screen.

### More people

Add them under Settings, People, and send each one their link. They choose a password with it. To share an address, open it on the Addresses page and tick who reads it. The owner manages addresses and people but reads only the addresses they are ticked for. Mail of a removed address goes to the owner.

## Update

Your copy stays as it is until you update it. Mail, people and settings are kept. The [changelog](CHANGELOG.md) says what is new.

```sh
git pull
npm install
npm run deploy
```

If you used the button, you have no copy on your computer yet. The [guide](https://inboxflare.remiel.in/guide#update) shows how to get one.

## Settings for developers

These live in `wrangler.jsonc`, except the setup key, which is a secret.

| Name | What it is |
| --- | --- |
| `SETUP_KEY` | Secret, at least 12 characters. Claims the inbox, encrypts the keys saved in the app, and signs the owner in if they forget their password |
| `WORKER_NAME` | Must be the same as `name`. Routing rules at Cloudflare point to it |
| `CF_API` | Address of Cloudflare's API. The tests and the demo replace it |
| `AI_API` | Sends all AI requests to this address instead. Empty in normal use; the tests and the demo set it |
| `DB`, `MAIL`, `EMAIL`, `LOGIN_LIMIT` | The D1 database, the R2 bucket, sending, and the limit on sign-in attempts |

## Your data

Mail lives in your own D1 database and R2 bucket. The original of every message is kept, and you can download it from the message. A notification contains the sender, the subject and the start of the message, encrypted for your device, and passes through Apple, Google, Mozilla or Microsoft.

With AI help on, asking for a summary or a draft sends the text of that conversation to the service the owner chose. Each has its own rules for keeping it, and the app says which before you turn it on. With a free Google key, [people at Google may read it](https://ai.google.dev/gemini-api/terms). Attached files are not sent, and nothing is sent until someone asks.

## How it works

One Worker does everything: it receives mail, serves the app and answers its requests.

```mermaid
flowchart LR
  sender([Someone writes to you]) --> routing[Cloudflare Email Routing]
  routing --> worker[Inboxflare Worker]
  worker -->|list, people, search| d1[(D1 database)]
  worker -->|originals and files| r2[(R2 bucket)]
  worker -->|copy, if you want one| old([Your other mailbox])
  worker -->|notification| phone([Your phone])
  browser([Your browser]) <--> worker
  worker -->|your replies| sending[Cloudflare Email Sending]
```

[How Inboxflare works](docs/how-it-works.md) covers how mail is stored, who can read what, and how it protects you from hostile email.

## Working on it

```sh
npm test            # needs npm run build once
npm run typecheck
npm run dev         # copy .dev.vars.example to .dev.vars first
```

`npm run dev` uses the real Cloudflare API with the token you enter. `npm run demo` and the tests never do.

| Folder | What is in it |
| --- | --- |
| `src/worker` | The Worker: receiving, sending, sign-in, addresses, people |
| `src/app` | The app you see, in React |
| `migrations` | The database, as SQL |
| `scripts` | The demo and a pretend Cloudflare |
| `test` | Tests that run the built app against that pretend Cloudflare |
| `brand` | Logos, icons and colours |

## Help

Ask in [Discussions](https://github.com/JaswanthRemiel/inboxflare/discussions). Report bugs and suggest ideas in [Issues](https://github.com/JaswanthRemiel/inboxflare/issues). Report security problems [privately](SECURITY.md). Code from outside is not accepted; [here is why](CONTRIBUTING.md).

Inboxflare is made in spare time. [Sponsoring it](https://inboxflare.remiel.in/sponsor) pays for the account it is tested on.

## License

[AGPL-3.0](LICENSE). The Remworks name and logo belong to Remworks. Not affiliated with or endorsed by Cloudflare.

<a href="https://github.com/JaswanthRemiel">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/svg/open-source-by-remworks-dark.svg">
    <img src="brand/svg/open-source-by-remworks-light.svg" alt="Open source software by Remworks" height="56">
  </picture>
</a>
