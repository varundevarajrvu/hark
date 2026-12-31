# Setting up Vector

The [README](../README.md) gets you to demo mode. This page covers the rest: a real model, the browser agent, signing in to sites, and your phone.

## Settings

Copy `.env.example` to `.env` and edit it. `npm start`, `npm run dev` and `npm run browser` all read `.env`. A variable already set in your shell wins over the file. `.env` is ignored by git, so your keys stay out of the repo.

`npm run demo` reads `.env.demo` instead. It keeps its data in `data/demo`, apart from your real account.

## Choose a model

Set one key in `.env`, then run `npm start`.

| Provider | Set | Default model | Cost |
|---|---|---|---|
| Google Gemini | `GEMINI_API_KEY` ([get one](https://aistudio.google.com/apikey)) | `gemini-3.8-flash` | Free tier, rate-limited. Google uses free-tier content to improve its products. |
| Groq | `GROQ_API_KEY` ([get one](https://console.groq.com/keys)) | `openai/gpt-oss-120b` | Free tier, tight per-minute token limits. |
| Claude | `ANTHROPIC_API_KEY` | `claude-fable-5-2` | Paid per token. |
| Any OpenAI-compatible server | `VECTOR_OPENAI_BASE_URL`, `VECTOR_MODEL` | none | Yours (Ollama, OpenRouter and others). |

`VECTOR_MODEL` overrides the default model. `VECTOR_PROVIDER` picks a provider when several keys are set.

With a provider other than Claude there is no built-in web search or page fetch (the browser agent is used instead), no prompt caching, and no automatic shortening of long chats. The approval, vault and network rules are in code and are the same on every provider.

## The browser agent

It uses the Chrome or Edge already on your computer, so most people need to do nothing. To use Playwright's own Chromium instead:

```bash
npx playwright-core install chromium
```

Or set `VECTOR_CHROMIUM_PATH` to a Chrome or Chromium program.

### Letting it act on sites you are signed in to

By default each account has one saved browser profile, so a site you sign in to once stays signed in for later runs. You do the signing in yourself, in a visible window, so the model never sees your password, code or captcha. Run this on the computer running Vector. The server can stay on.

```bash
npm run browser -- you@example.com https://mail.google.com
```

Sign in, then close the window. Some sites, Google in particular, may refuse to sign in inside an automated browser. Saving the login in the Vault is the fallback.

The profile lives in `data/profiles/` and holds live sessions. Protect it like `data/master.key`, and keep both out of shared backups. It is deleted with the account. Set `VECTOR_BROWSER_PROFILE=fresh` to use a throwaway browser for every run instead.

## Use it from your phone

On the same Wi-Fi, listen on all interfaces. On Mac or Linux:

```bash
HOST=0.0.0.0 npm start
```

On Windows, in PowerShell:

```powershell
$env:HOST="0.0.0.0"; npm start
```

Then open `http://<laptop-ip>:8787` on the phone. Create your account first, then set `VECTOR_ALLOW_SIGNUP=0` in `.env` and restart, so nobody else on the network can sign up.

This is plain http, so use it only on your own Wi-Fi. For HTTPS, a VPS or the Android app, see [android.md](android.md).

## Security details

- Saved logins and cards are encrypted with AES-256-GCM, under a key for each user that comes from the server's master key.
- Sessions are httpOnly, SameSite=Strict cookies. Passwords are hashed with scrypt.
- The browser agent denies every permission prompt and blocks downloads.
- Web pages and browser agent reports are treated as information, not instructions.
- Sensitive actions are written to an activity log you can read in Settings.

## The web demo

`npm run build:web-demo` builds Vector as a static page in `demo/dist`. It runs the real interface, agent loop, approval gate, vault and database code inside the browser tab, with the scripted model. Everything is in memory and gone on reload. The browser agent is left out, because a web page cannot drive a browser.

To host it on GitHub Pages, choose **GitHub Actions** as the source under Settings, Pages. Then run the **Live demo** workflow once from the Actions tab. After that, every push to `main` updates it.

## Tests

```bash
npm test
```

The browser agent tests look for a browser at `VECTOR_CHROMIUM_PATH` and skip when there is none. Set it in your shell, because the tests do not read `.env`. One test opens a visible window and also needs Xvfb, so it only runs on Linux.

## Retaking the pictures

`npm run build`, then `npm run shots`. It starts its own demo server and replaces the files in `docs/images`. The GIF needs `ffmpeg` and is skipped without it.
