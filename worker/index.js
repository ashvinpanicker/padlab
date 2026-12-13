// Cloudflare Worker: serves the static app, plus one small route that fetches a remote audio/video file
// for the "From a link" option when the host doesn't allow cross-site downloads (no CORS).
// Deliberately narrow: GET only, http(s) only, audio/video only, size-capped, no cookies forwarded.

const MAX_BYTES = 60 * 1024 * 1024;
const BLOCKED = /(^|\.)(youtube\.com|youtu\.be|soundcloud\.com|spotify\.com|music\.apple\.com|tiktok\.com|instagram\.com)$/i;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/fetch') return proxy(url.searchParams.get('url'));
    return env.ASSETS.fetch(request);
  },
};

async function proxy(target) {
  let u;
  try { u = new URL(target ?? ''); } catch { return fail(400, 'That is not a valid link.'); }
  if (!/^https?:$/.test(u.protocol)) return fail(400, 'Only http and https links work.');
  if (BLOCKED.test(u.hostname)) return fail(400, 'Streaming sites do not allow downloading. Use "Record a tab" or the mic instead.');

  let res;
  try { res = await fetch(u.toString(), { redirect: 'follow', headers: { 'user-agent': 'PadLab/1.0' } }); }
  catch { return fail(502, 'Could not reach that link.'); }
  if (!res.ok) return fail(502, `The link returned ${res.status}.`);

  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (!/^(audio|video)\/|application\/octet-stream/.test(type)) return fail(415, 'That link is a web page, not an audio or video file.');
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) return fail(413, 'File is over 60 MB.');

  // stream through, cutting off at the cap if the server didn't say how big it is
  let seen = 0;
  const cap = new TransformStream({
    transform(chunk, ctrl) {
      seen += chunk.byteLength;
      if (seen > MAX_BYTES) ctrl.error(new Error('too large'));
      else ctrl.enqueue(chunk);
    },
  });
  return new Response(res.body.pipeThrough(cap), {
    headers: { 'content-type': type || 'application/octet-stream', 'cache-control': 'no-store' },
  });
}

const fail = (status, message) => new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
