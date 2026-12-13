// Cloudflare Worker: serves the static app, plus one small route that fetches a remote audio/video file
// for the "From a link" option when the host doesn't allow cross-site downloads (no CORS).
// Deliberately narrow: GET only, http(s) only, audio/video only, size-capped, no cookies forwarded.

const MAX_BYTES = 60 * 1024 * 1024;
const BLOCKED = /(^|\.)(youtube\.com|youtu\.be|soundcloud\.com|spotify\.com|music\.apple\.com|tiktok\.com|instagram\.com)$/i;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/fetch') return proxy(url.searchParams.get('url'));
    if (url.pathname === '/api/pack') return pack(url.searchParams.get('url'));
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

// ---- Soundbo pack links (Google Drive / Dropbox / plain https .zip) ----
const MAX_PACK = 200 * 1024 * 1024;

function directLink(u) {
  const host = u.hostname.toLowerCase();
  if (host.endsWith('drive.google.com') || host.endsWith('docs.google.com')) {
    const id = (u.pathname.match(/\/d\/([\w-]{10,})/) || [])[1] || u.searchParams.get('id');
    if (!id) return null;
    // confirm=t skips Drive's "can't scan for viruses" page on bigger files
    return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  }
  if (host.endsWith('dropbox.com')) { u.searchParams.set('dl', '1'); return u.toString(); }
  return u.toString();
}

async function pack(target) {
  let u;
  try { u = new URL(target ?? ''); } catch { return fail(400, 'Paste a full link starting with https://'); }
  if (!/^https?:$/.test(u.protocol)) return fail(400, 'Paste a full link starting with https://');
  const direct = directLink(u);
  if (!direct) return fail(400, "That Google Drive link doesn't point at a file. Share the pack's .zip file, not a folder.");
  let res;
  try { res = await fetch(direct, { redirect: 'follow', headers: { 'user-agent': 'PadLab/1.0' } }); }
  catch { return fail(502, 'Could not reach that link.'); }
  if ([401, 403, 404].includes(res.status)) return fail(403, 'Couldn\'t open that link. In Google Drive, set the file to "Anyone with the link".');
  if (!res.ok) return fail(502, `The link returned ${res.status}.`);
  if (Number(res.headers.get('content-length') || 0) > MAX_PACK) return fail(413, 'Pack is larger than 200 MB.');
  // stream it through (Workers have ~128 MB of memory); peek at the first bytes to make sure it's a zip
  const reader = res.body.getReader();
  const first = await reader.read();
  const head = first.value ?? new Uint8Array();
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    reader.cancel();
    return fail(415, 'That link didn\'t give a .zip file. In Google Drive, set the file to "Anyone with the link".');
  }
  let seen = head.byteLength;
  const body = new ReadableStream({
    start(ctrl) { ctrl.enqueue(head); },
    async pull(ctrl) {
      const { done, value } = await reader.read();
      if (done) return ctrl.close();
      seen += value.byteLength;
      if (seen > MAX_PACK) { reader.cancel(); return ctrl.error(new Error('too large')); }
      ctrl.enqueue(value);
    },
    cancel() { reader.cancel(); },
  });
  return new Response(body, { headers: { 'content-type': 'application/zip', 'cache-control': 'no-store' } });
}
