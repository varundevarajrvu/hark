# Vector

**A personal agent that runs on your own computer and asks before it acts.**

Tell it what you need in one chat. It remembers, runs jobs on a schedule, and can use a real browser for you while you watch. It stops for your OK before it spends money, sends something in your name or uses a saved login.

<p align="center">
  <img src="docs/images/home.png" width="31%" alt="Home screen: two things need you, with a Pay button for the electricity bill">
  <img src="docs/images/approval.png" width="31%" alt="Chat with an approval card for a birthday cake, and Approve and Deny buttons">
  <img src="docs/images/browser.png" width="31%" alt="The browser agent's window after reading a library's opening hours">
</p>

<p align="center"><sub>The real app in demo mode, with scripted replies.</sub></p>

## Try it in two minutes, no API key

You need [Node 22.13 or newer](https://nodejs.org).

```bash
git clone https://github.com/varundevarajrvu/vector-agent
cd vector-agent
npm ci
npm run build
npm run demo
```

Open http://127.0.0.1:8787, create an account (it stays on your machine) and tap a suggestion. Demo mode shows the whole app with scripted replies, and nothing is bought or sent.

For real answers, copy `.env.example` to `.env`, add a Gemini, Groq or Claude key, and run `npm start`. [docs/setup.md](docs/setup.md) covers the models, the browser and using it from your phone.

## What it does

- **One chat that remembers.** Facts you share are kept, and you can edit or delete each one.
- **Buttons and panels on Home.** It leaves one-tap jobs for you and builds small trackers on request.
- **Scheduled jobs.** "Every weekday at 8, give me a briefing."
- **A browser agent you can watch.** It works in a real Chromium, shows each step, and has a stop button.
- **A vault for logins and cards.** Encrypted on your server, used only after you approve.
- **Voice.** Speak a request and hear the reply. Built, but not yet tested on a real phone.

![Pressing Pay on Home, approving the request, and the reply arriving](docs/images/demo.gif)

## The rules are in code, not in the prompt

A model can be talked into things by a web page. So the limits that matter don't depend on it behaving:

| Rule | How it is enforced |
|---|---|
| The model never sees your passwords | Code types the saved login into the page after you approve, only on the site it was saved for, and scrubs it from what the model reads next. [`server/handoff/index.ts`](server/handoff/index.ts), [`server/core/vault.ts`](server/core/vault.ts) |
| Paying and sending wait for you | Clicks on buttons such as Pay, Send and Submit are refused unless you approved within the last few steps. Every kind of action starts on Ask, and only you can switch one to automatic, in Settings. [`server/handoff/index.ts`](server/handoff/index.ts), [`server/core/approvals.ts`](server/core/approvals.ts) |
| Web pages can't reach your home network | Every connection the agent's browser makes goes through a proxy that blocks private addresses, redirects included. [`server/handoff/netguard.ts`](server/handoff/netguard.ts) |
| Generated panels can't touch your account | They run in a sandboxed frame with no network and no session. [`server/http/routes/home.ts`](server/http/routes/home.ts) |

[`tests/handoff.test.ts`](tests/handoff.test.ts) checks the first three against a real browser, including a page that echoes the password back. [`tests/http.test.ts`](tests/http.test.ts) checks the panel sandbox.

## How it fits together

```mermaid
flowchart LR
  P[Phone or browser] --> S[Vector server]
  S --> D[(SQLite and vault)]
  S --> M[Model: Gemini, Groq, Claude or your own]
  S --> B[Browser agent]
  B --> G[Network guard] --> W[Websites]
  B -. asks first .-> P
```

| Folder | What's in it |
|---|---|
| `server` | API, agent loop, browser agent, vault, scheduler (TypeScript, Fastify, SQLite) |
| `web` | The phone-first interface (React) |
| `android` | A small Kotlin app that opens your server and lends it the phone's voice |
| `shared` | The types both sides use |
| `tests` | Server, agent and browser tests |

## What leaves your computer

Your chats, memories and vault are stored on your server. The model you pick does receive your messages, your memories, and your account name and email with them. On Gemini's free tier, Google may use that content to improve its products. To keep the model local too, point Vector at your own model server, such as Ollama. If you use voice, your browser's or phone's own speech service handles the audio, and it may do that in its cloud.

## Why I built this

I wanted an assistant that could do the job, not just tell me how.

The decision I care about most is that the approval rules live in code, not in the prompt. The easier way was to tell the model to ask first, but a web page it reads could talk it out of that. I hold my desktop agent, Nyxa, to the same rule: no model output can give itself more trust.

I built it with Claude writing the code. My part was the idea, the approval rules, sending the first design back, and asking for free models so it runs without a paid key.

Next I'd add phone alerts. Right now a request waits unseen until you open the app, and if you take longer than 15 minutes, it expires.

## Known limits

- The check on buttons looks for words. A submit button labelled "Continue" is not caught.
- The browser agent can't see inside embedded frames.
- There are no Gmail, calendar or Slack connections yet.
- Your phone gets no alert when something waits for your OK. You see it when you open the app.
- On shared Wi-Fi, create your account first, then set `VECTOR_ALLOW_SIGNUP=0`. Until then, anyone on that network can sign up and use your API key.

## Tests

`npm test` runs the server and browser tests. The browser ones need Chromium or Chrome, and skip without it. See [docs/setup.md](docs/setup.md).

## Licence

[MIT](LICENSE), © 2026 Varun Devaraj
