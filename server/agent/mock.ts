import { config } from '../core/config.ts';
import { createAnthropicClient, textBlock, toolUseBlock } from './llm.ts';
import { createOpenAiCompatClient } from './openai-compat.ts';
import type { LlmBlock, LlmClient, LlmMessage, LlmRequest, LlmResponse } from './llm.ts';

/**
 * The offline model: a deterministic, keyword-driven stand-in used when VECTOR_MOCK_LLM=1 and by
 * tests. It returns the same shapes as the API (content blocks, stop_reason, usage) so the whole
 * product can be exercised without credentials. It is stateless: every decision is read off the
 * conversation it is given.
 */

export function defaultLlm(): LlmClient {
  if (config.mockLlm) return createOfflineClient();
  return config.provider === 'anthropic' ? createAnthropicClient() : createOpenAiCompatClient();
}

export function createOfflineClient(): LlmClient {
  return {
    async runTurn(req) {
      const isBrowserAgent = req.tools.some((t) => 'name' in t && t.name === 'finish');
      const content = isBrowserAgent ? browserScript(req.messages) : orchestratorScript(req.messages);
      for (const block of content) {
        if (block.type !== 'text') continue;
        for (const chunk of chunks(block.text)) {
          await sleep(15, req.signal);
          req.onTextDelta?.(chunk);
        }
      }
      for (const block of content) {
        if (block.type === 'tool_use') req.onToolStart?.({ id: block.id, name: block.name, server: false });
      }
      return respond(req, content);
    },
  };
}

function respond(req: LlmRequest, content: LlmBlock[]): LlmResponse {
  const words = (s: string) => Math.ceil(s.length / 4);
  return {
    content,
    stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    usage: { input_tokens: words(JSON.stringify(req.messages)), output_tokens: words(JSON.stringify(content)) },
    model: 'offline-demo',
  };
}

function chunks(text: string): string[] {
  const size = Math.max(12, Math.ceil(text.length / 4));
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
function abortError(): Error {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}

// ───────────────────────── reading the conversation ─────────────────────────

type AnyBlock = { type: string; name?: string; text?: string; content?: unknown; is_error?: boolean };

function blocksOf(message: LlmMessage | undefined): AnyBlock[] {
  if (!message) return [];
  return typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : (message.content as AnyBlock[]);
}

/** The last thing the user typed: the final text block of the latest user message that has one. */
function lastUserText(messages: LlmMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'user') continue;
    const texts = blocksOf(m).filter((b) => b.type === 'text');
    if (texts.length > 0) return texts[texts.length - 1]!.text ?? '';
  }
  return '';
}

function toolResults(message: LlmMessage | undefined): Array<{ text: string; isError: boolean }> {
  return blocksOf(message)
    .filter((b) => b.type === 'tool_result')
    .map((b) => ({
      isError: b.is_error === true,
      text: typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((c: AnyBlock) => c.text ?? '').join('\n') : '',
    }));
}

const URL_RE = /https?:\/\/[^\s<>"')]+/i;

/** The text and status inside a `<handoff_report>` wrapper (see handoff `wrapReport`), without the boilerplate around it. */
function handoffReport(text: string): { status: string; text: string } | null {
  const m = /<handoff_report\b([^>]*)>([\s\S]*?)<\/handoff_report>/.exec(text);
  if (!m) return null;
  const status = /\bstatus="([^"]*)"/.exec(m[1]!)?.[1] ?? 'done';
  return { status, text: m[2]!.trim().slice(0, 2000) || 'The browser agent did not say anything.' };
}

// ───────────────────────── orchestrator script ─────────────────────────

/**
 * Turns started from a button, a schedule or a panel arrive with a bracketed prefix (see the routes
 * and the scheduler). Their text often contains the very words that created the thing, so they must
 * be answered before any keyword is looked at.
 */
function prefixedScript(text: string): LlmBlock[] | null {
  const action = /^\[Action button: (.+?) — (.*?)\] /s.exec(text);
  if (action) {
    const [, verb, title] = action as unknown as [string, string, string];
    if (/^(pay|buy|order)$/i.test(verb)) return askToSpend(title);
    return [textBlock(`Demo mode: the real agent would now carry out “${title}” and tell you how it went.`)];
  }
  const task = /^\[Scheduled task: (.*?)\] /s.exec(text);
  if (task) return [textBlock(`Demo mode: the real agent would now run “${task[1]}” and leave the result here.`)];
  const panel = /^\[About the panel "(.*?)" \(panel id [^)]*\)\] /s.exec(text);
  if (panel) return [textBlock(`Demo mode: the real agent would now change the “${panel[1]}” panel for you.`)];
  return null;
}

function askToSpend(what: string): LlmBlock[] {
  return [
    textBlock('That spends your money, so I need your go-ahead first.'),
    toolUseBlock('request_approval', {
      kind: 'purchase',
      summary: what.slice(0, 120),
      detail: { note: 'Demo approval from the offline model. Nothing is bought either way.' },
    }),
  ];
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The cron expression for a lower-cased request such as "every weekday at 8:30pm". 9:00 when it names no time. */
function cronFrom(lower: string): string {
  const m =
    /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(lower) ?? /\b(\d{1,2}):(\d{2})\b/.exec(lower) ?? /\bat (\d{1,2})\b/.exec(lower);
  let hour = m ? Number(m[1]) : 9;
  let minute = Number(m?.[2] ?? 0);
  if (m?.[3] && hour <= 12) hour = (hour % 12) + (m[3] === 'pm' ? 12 : 0);
  if (hour > 23 || minute > 59) [hour, minute] = [9, 0];

  const day = DAYS.findIndex((d) => new RegExp(`\\bevery ${d}\\b`).test(lower));
  const days = /\bweekdays?\b/.test(lower) ? '1-5' : day >= 0 ? String(day) : /\bevery week\b/.test(lower) ? '1' : '*';
  return `${minute} ${hour} * * ${days}`;
}

/** The tool the last assistant message called: what the results now in hand are answering. */
function lastToolCalled(messages: LlmMessage[]): string | undefined {
  const call = blocksOf(messages[messages.length - 2]).findLast((b) => b.type === 'tool_use');
  return call?.name;
}

function orchestratorScript(messages: LlmMessage[]): LlmBlock[] {
  const last = messages[messages.length - 1];
  const results = toolResults(last);
  if (results.length > 0) {
    if (lastToolCalled(messages) === 'request_approval') {
      const { text, isError } = results[0]!;
      if (!isError) return [textBlock('You approved it. Nothing was bought, because this is demo mode.')];
      // A refusal carries instructions for the model. Say what it means instead of repeating it.
      if (text.startsWith('The user declined')) return [textBlock("Okay, I didn't do it.")];
      if (text.startsWith('The request expired')) return [textBlock("I didn't hear back in time, so I didn't do it.")];
    }
    // A browser-agent report: say only the report's own text, never the untrusted-content wrapper.
    const report = results.map((r) => handoffReport(r.text)).find(Boolean);
    if (report) {
      if (report.status === 'done') return [textBlock(`The browser agent finished. Its report:\n\n${report.text}`)];
      if (report.status === 'cancelled') return [textBlock(report.text)];
      return [textBlock(`The browser agent could not finish:\n\n${report.text}`)];
    }
    const failed = results.filter((r) => r.isError);
    if (failed.length > 0) return [textBlock(`That did not work: ${failed[0]!.text.slice(0, 300)}`)];
    return [textBlock('Done. (Offline demo model: the action above really ran; the wording is scripted.)')];
  }

  const text = lastUserText(messages).trim();
  const prefixed = prefixedScript(text);
  if (prefixed) return prefixed;

  const lower = text.toLowerCase();
  const url = URL_RE.exec(text)?.[0];

  const remember = /\bremember\s+(?:that\s+)?(.+)/is.exec(text);
  if (remember && !/\bremind me\b/.test(lower)) {
    return [textBlock('Noting that down.'), toolUseBlock('remember', { content: remember[1]!.trim().slice(0, 500), category: 'general' })];
  }
  if (/\bforget\b/.test(lower)) {
    const id = /\bmem_[A-Za-z0-9_-]+/.exec(text)?.[0];
    if (id) return [toolUseBlock('forget_memory', { memory_id: id })];
    return [textBlock('Tell me which memory to forget by its id (for example "forget mem_abc"), or remove it on the Memory screen. The offline demo model cannot look memories up by meaning.')];
  }
  if (/\b(panel|dashboard|tracker)\b/.test(lower)) {
    return [
      textBlock('Putting a small habit tracker on your Home screen.'),
      toolUseBlock('create_panel', { title: 'Habit tracker', description: 'Tick off today’s habits; the count updates as you go.', html: DEMO_PANEL_HTML }),
    ];
  }
  if (/\b(every|daily|remind me)\b/.test(lower)) {
    return [
      textBlock('Scheduling that.'),
      toolUseBlock('schedule_task', { title: text.slice(0, 60), prompt: text, cron: cronFrom(lower) }),
    ];
  }
  if (/\b(action|todo|to-do|bill)\b/.test(lower)) {
    const bill = /\bbill\b/.test(lower);
    return [
      textBlock('Adding a button to your Home screen.'),
      toolUseBlock('create_action', {
        verb: bill ? 'Pay' : 'Do',
        title: text.slice(0, 60),
        detail: 'Created by the offline demo model.',
        prompt: text,
        priority: bill ? 1 : 2,
      }),
    ];
  }
  if (/\b(buy|order|purchase|pay for)\b/.test(lower)) return askToSpend(text);
  if (url) return [textBlock('Handing this to the browser agent.'), toolUseBlock('handoff', { goal: text, start_url: url })];
  if (/\b(browse|go to|open)\b/.test(lower)) {
    // The scripted browser agent can only open a URL it is given, so do not start a run that cannot succeed.
    return [
      textBlock(
        'In demo mode I can only send the browser agent to an exact web address, such as https://example.com. Include one and I will open it. ' +
          'The real agent (with a model API key set on the server) works out where to go by itself.',
      ),
    ];
  }
  return [
    textBlock(
      'This is the offline demo model, not Claude, so I cannot actually answer that. I can demonstrate the product: ' +
        'say "remember that …" to save a memory, ask for a "panel" or "tracker", "remind me every day at 9am …" to schedule a task, ' +
        'mention a "todo" or a "bill" to get an action button, say "buy …" to see an approval request, or give me a URL to send the browser agent to. ' +
        'Real answers need a model API key on the server: unset VECTOR_MOCK_LLM and set GEMINI_API_KEY (free tier), GROQ_API_KEY (free tier) or ANTHROPIC_API_KEY.',
    ),
  ];
}

// ───────────────────────── browser-agent script: navigate → snapshot → finish ─────────────────────────

function browserScript(messages: LlmMessage[]): LlmBlock[] {
  const turns = messages.filter((m) => m.role === 'assistant').length;
  const last = toolResults(messages[messages.length - 1])[0];
  if (turns === 0) {
    const url = URL_RE.exec(lastUserText(messages.slice(0, 1)))?.[0];
    if (!url) return [toolUseBlock('finish', { result: 'The offline demo model needs a URL in the goal to open a page.', success: false })];
    return [toolUseBlock('navigate', { url })];
  }
  if (last?.isError) return [toolUseBlock('finish', { result: `Could not complete this: ${last.text.slice(0, 400)}`, success: false })];
  if (turns === 1) return [toolUseBlock('snapshot', {})];
  const snap = last?.text ?? '';
  const title = /^Title: (.*)$/m.exec(snap)?.[1] ?? '(no title)';
  const body = snap.split(/^Visible text:\n/m)[1] ?? '';
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 5).join('\n');
  return [toolUseBlock('finish', { result: `Opened the page “${title}”. It begins:\n${lines}`, success: true })];
}

// ───────────────────────── demo panel ─────────────────────────

const DEMO_PANEL_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Habit tracker</title>
<style>
  /* The app's own colours: web/src/styles/tokens.css (--s1, --fg, --muted, --line, --go-bg). */
  :root { color-scheme: light dark; --bg:#fbfaf5; --fg:#10130f; --muted:#555b52; --line:#d6d2c3; --accent:#10130f; }
  @media (prefers-color-scheme: dark) { :root { --bg:#131614; --fg:#f2f4ee; --muted:#9ba39a; --line:#262b27; --accent:#c8ff2e; } }
  * { box-sizing: border-box; }
  body { margin:0; padding:14px 16px; font:14px/1.4 system-ui, sans-serif; background:var(--bg); color:var(--fg); }
  h1 { font-size:15px; margin:0 0 2px; }
  p { margin:0 0 10px; color:var(--muted); font-size:12px; }
  label { display:flex; align-items:center; gap:10px; padding:7px 0; border-top:1px solid var(--line); cursor:pointer; }
  input { width:18px; height:18px; accent-color:var(--accent); }
  label.done span { text-decoration:line-through; color:var(--muted); }
  .bar { height:6px; border-radius:3px; background:var(--line); overflow:hidden; margin-top:10px; }
  .bar i { display:block; height:100%; width:0; background:var(--accent); transition:width .2s; }
</style></head>
<body>
  <h1>Today</h1>
  <p id="count"></p>
  <div id="list"></div>
  <div class="bar"><i id="fill"></i></div>
  <script>
    const habits = ['Drink water', 'Move for 20 minutes', 'Read 10 pages', 'Lights out by 11'];
    const done = new Set();
    const list = document.getElementById('list');
    function render() {
      document.getElementById('count').textContent = done.size + ' of ' + habits.length + ' done';
      document.getElementById('fill').style.width = (100 * done.size / habits.length) + '%';
    }
    habits.forEach(function (name, i) {
      const row = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      const text = document.createElement('span');
      text.textContent = name;
      box.addEventListener('change', function () {
        if (box.checked) done.add(i); else done.delete(i);
        row.classList.toggle('done', box.checked);
        render();
      });
      row.append(box, text);
      list.append(row);
    });
    render();
  </script>
</body></html>`;
