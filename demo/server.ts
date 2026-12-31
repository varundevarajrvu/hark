/**
 * Vector's own server code, running in the page: the same routes, agent loop, tools, approval gate,
 * vault and database schema. Only what sits underneath is replaced: Fastify by the small router
 * below, the network by a `fetch` that answers /api itself, and the browser agent by a note.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type {} from '@fastify/cookie'; // its types: reply.setCookie, req.cookies
import { createAgentRuntime } from '../server/agent/index.ts';
import { subscribe } from '../server/core/bus.ts';
import type { HandoffRuntime } from '../server/core/runtime.ts';
import { publicAuthRoutes, requireUser, sessionAuthRoutes } from '../server/http/auth.ts';
import { HttpError } from '../server/http/errors.ts';
import { accountRoutes } from '../server/http/routes/account.ts';
import { chatRoutes } from '../server/http/routes/chat.ts';
import { PANEL_CSP, homeRoutes } from '../server/http/routes/home.ts';
import { startScheduler } from '../server/http/scheduler.ts';
import { panels, threads } from '../server/core/db.ts';

type Handler = (req: FastifyRequest, reply: FastifyReply) => unknown;
interface Route { method: string; pattern: RegExp; names: string[]; auth: boolean; handler: Handler }

const routes: Route[] = [];
const cookies: Record<string, string> = {};

/** Collects routes the way Fastify would. Every route added with `auth` needs a session first. */
function router(auth: boolean): FastifyInstance {
  const add = (method: string) => (path: string, ...rest: unknown[]) => {
    const names = [...path.matchAll(/:(\w+)/g)].map((m) => m[1]!);
    routes.push({ method, pattern: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), names, auth, handler: rest.at(-1) as Handler });
  };
  return { get: add('GET'), post: add('POST'), patch: add('PATCH'), delete: add('DELETE') } as unknown as FastifyInstance;
}

const NO_BROWSER =
  'The browser agent drives a real Chromium on your own server, so it cannot run inside a web page. ' +
  'To watch it work, clone the repo and run `npm run demo`.';
const handoff: HandoffRuntime = {
  run: async () => ({ runId: '', status: 'failed', result: `<handoff_report untrusted="true" status="failed">\n${NO_BROWSER}\n</handoff_report>` }),
  screenshot: () => null,
  cancel: () => {},
  cancelAll: () => {},
};

const agent = createAgentRuntime({ handoff });
const streams = { open: () => {}, closeFor: () => {}, closeAll: () => {} };
const ctx = { agent, handoff, scheduler: startScheduler({ agent }), streams };
publicAuthRoutes(router(false));
const authed = router(true);
sessionAuthRoutes(authed, ctx);
chatRoutes(authed, ctx);
homeRoutes(authed, ctx);
accountRoutes(authed, ctx);

async function handle(method: string, target: string, body: unknown): Promise<Response> {
  const url = new URL(target, 'http://vector.demo');
  const path = url.pathname.replace(/^\/api/, '');
  let status = 200;
  const headers = new Headers({ 'content-type': 'application/json' });
  const reply = {
    code(value: number) { status = value; return reply; },
    header(name: string, value: string) { headers.set(name, value); return reply; },
    type(value: string) { headers.set('content-type', value); return reply; },
    setCookie(name: string, value: string) { cookies[name] = value; return reply; },
    clearCookie(name: string) { delete cookies[name]; return reply; },
  };
  try {
    for (const route of routes) {
      const match = route.method === method ? route.pattern.exec(path) : null;
      if (!match) continue;
      const req = {
        method, url: target, body, cookies, headers: {}, log: console, query: Object.fromEntries(url.searchParams),
        params: Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(match[i + 1]!)])),
      } as unknown as FastifyRequest;
      if (route.auth) await requireUser(req);
      const result = await route.handler(req, reply as unknown as FastifyReply);
      return new Response(typeof result === 'string' ? result : JSON.stringify(result), { status, headers });
    }
    throw new HttpError(404, 'Not found.');
  } catch (err) {
    if (!(err instanceof HttpError)) console.error('[demo] request failed', err);
    const known = err instanceof HttpError ? err : new HttpError(500, 'Something went wrong in the demo.');
    return new Response(JSON.stringify({ error: known.message }), { status: known.statusCode, headers: { 'content-type': 'application/json' } });
  }
}

let userId = '';

/** The app opens one EventSource, on /api/events. This one listens to the server's own event bus. */
class DemoEventSource {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  #stop: () => void;
  constructor() {
    this.#stop = subscribe(userId, (event) => {
      const data = JSON.stringify(event); // a snapshot now, delivered later, as over a real connection
      setTimeout(() => this.onmessage?.({ data }), 0);
    });
    setTimeout(() => this.onopen?.(), 0);
  }
  close(): void {
    this.#stop();
  }
}

/** The panel document, under the same content policy the server sends (a page cannot set the header itself). */
function panelDocument(id: string): string {
  const policy = PANEL_CSP.split('; ').filter((rule) => !/^(sandbox|frame-ancestors)/.test(rule)).join('; ');
  const html = panels.get(userId, id)?.html ?? '';
  return html.replace(/<head>/i, `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`);
}

const EXAMPLES = [
  'Remember that I prefer aisle seats',
  'Build me a habit tracker panel',
  'Every weekday at 8am, tell me what needs my attention',
  'Pay the electricity bill by Friday',
];

/** Route the app's requests here, sign in as a made-up user, and let the agent fill Home. */
export async function startServer(): Promise<void> {
  const network = window.fetch.bind(window);
  const demoFetch: typeof fetch = (input, init) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return network(input, init);
    return handle(init?.method ?? 'GET', input, init?.body ? JSON.parse(String(init.body)) : undefined);
  };
  Object.assign(window, { fetch: demoFetch, EventSource: DemoEventSource, vectorPanelDocument: panelDocument });

  const res = await handle('POST', '/api/auth/signup', {
    name: 'Asha', email: 'asha@example.com', password: 'a demo password', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const { user } = (await res.json()) as { user: { id: string } };
  userId = user.id;
  const threadId = threads.main(userId).id;
  for (const text of EXAMPLES) await agent.startTurn({ userId, threadId, text, source: 'user' }).done;
}
