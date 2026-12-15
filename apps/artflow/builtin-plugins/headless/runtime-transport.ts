import type { ScopedPluginContext } from '../../plugin-runtime/scoped-context';
import { CANVAS_RUNTIME_SERVICE } from '../../plugin-runtime/canvas-runtime';
import { createCanvasRuntimeOperations } from './runtime-operations';

/** The integrated renderer owns one authenticated queue consumer for its lifetime. */
export function startCanvasRuntimeTransport(kernel: ScopedPluginContext): () => void {
  const lifetime = new AbortController();
  const operations = createCanvasRuntimeOperations(kernel);
  let sessionId = crypto.randomUUID(), rendererToken = '', timer: ReturnType<typeof setTimeout> | undefined;
  let reportedFailure = false;
  const request = async (endpoint: string, body?: unknown) => {
    const response = await fetch(`/api/canvas-runtime/${endpoint}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-sfx-local': '1', 'content-type': 'application/json',
        ...(rendererToken ? { 'x-canvas-runtime-token': rendererToken } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(30000)]),
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 409 && rendererToken && (endpoint === 'register' || endpoint.startsWith('poll?'))) {
        sessionId = crypto.randomUUID(); rendererToken = '';
      }
      throw new Error(result.error ?? `Canvas runtime HTTP ${response.status}`);
    }
    return result;
  };
  const register = async () => {
    const result = await request('register', { sessionId });
    rendererToken = result.rendererToken;
  };
  const poll = async () => {
    let retryDelay = 0;
    try {
      if (!kernel.has(CANVAS_RUNTIME_SERVICE)) { retryDelay = 500; return; }
      if (!rendererToken) await register();
      const { request: item } = await request(`poll?sessionId=${encodeURIComponent(sessionId)}`);
      reportedFailure = false;
      if (!item || lifetime.signal.aborted) return;
      const receivedSession = sessionId;
      let heartbeatPending = false;
      const heartbeat = setInterval(() => {
        if (heartbeatPending || lifetime.signal.aborted) return;
        heartbeatPending = true;
        void register().catch(() => {}).finally(() => { heartbeatPending = false; });
      }, 10000);
      let reply: { result: unknown } | { error: string };
      try {
        if (item.expiresAt && Date.now() >= item.expiresAt) throw new Error('Canvas request expired before execution');
        reply = { result: await operations.handle(item.operation, item.args, item.expiresAt) };
      } catch (error) {
        reply = { error: String(error instanceof Error ? error.message : error).slice(0, 4000) };
      } finally { clearInterval(heartbeat); }
      if (!lifetime.signal.aborted && receivedSession === sessionId) {
        await request('result', { sessionId, id: item.id, ...reply });
      }
    } catch (error) {
      if (!lifetime.signal.aborted && !reportedFailure) {
        reportedFailure = true;
        console.warn('[canvas-mcp] Runtime connection unavailable:', error);
      }
    } finally {
      if (!lifetime.signal.aborted) {
        const delay = reportedFailure ? 3000 : retryDelay;
        // Long polling already yields to the browser. An extra background timer can exceed the lease.
        if (delay) timer = setTimeout(() => { void poll(); }, delay);
        else void poll();
      }
    }
  };
  // Defer until the loader has committed the plugin scope and App services are mounted.
  timer = setTimeout(() => { void poll(); }, 500);
  return () => {
    lifetime.abort();
    clearTimeout(timer);
    operations.dispose();
    if (rendererToken) void fetch('/api/canvas-runtime/unregister', {
      method: 'POST', keepalive: true,
      headers: { 'x-sfx-local': '1', 'content-type': 'application/json', 'x-canvas-runtime-token': rendererToken },
      body: JSON.stringify({ sessionId }),
    }).catch(() => {});
  };
}
