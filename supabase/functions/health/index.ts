import { handleCors, jsonResponse } from '../_shared/cors.ts';

Deno.serve((req: Request): Response => {
  const preflight = handleCors(req);
  if (preflight) {
    return preflight;
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  return jsonResponse({
    ok: true,
    service: 'campus-swap-edge',
    language: 'typescript',
    runtime: 'deno',
    timestamp: new Date().toISOString()
  });
});
