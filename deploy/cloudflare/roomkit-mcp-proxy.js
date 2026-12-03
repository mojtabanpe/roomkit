/**
 * Public front for the ChatGPT / Claude connection (MCP + OAuth). OpenAI's and
 * Anthropic's servers cannot reach roomkit.ir (it sits on an Iranian network),
 * while Cloudflare can. This worker forwards only the MCP, OAuth and metadata
 * paths to the origin, unchanged (streaming responses included), and stores
 * nothing. The API's AGENT_ROOM_PUBLIC_URL is this worker's address, so the
 * discovery metadata points here.
 */
const ORIGIN = 'https://roomkit.ir';

export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    const path = incoming.pathname;
    const allowed =
      path === '/health' ||
      path.startsWith('/mcp') ||
      path === '/authorize' ||
      path === '/token' ||
      path === '/register' ||
      path === '/revoke' ||
      path.startsWith('/.well-known/oauth-');
    if (!allowed) return new Response('Not found', { status: 404 });

    const target = new URL(path + incoming.search, ORIGIN);
    const headers = new Headers(request.headers);
    headers.delete('host');
    const init = { method: request.method, headers, redirect: 'manual' };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = request.body;
    }
    return fetch(target, init);
  },
};
