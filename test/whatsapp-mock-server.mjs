// Copy of ../../whatsapp/mock-server/server.mjs (scripts-vendor-whatsapp.mjs); do not edit here.
// Fake SpringEdge WhatsApp API for tests. No dependencies. Behaves like the documented API:
// auth, templates with parameter checks, idempotency, 24-hour window, rate limit, files, status, signed webhooks.
// Usage: node mock-server/server.mjs [port]   (default 8787)
import http from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';

const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8787);
export const KEYS = { 'test-key': 'whatsapp', 'sms-only-key': 'sms' };
export const PNID = 'PNID-MOCK';
export const WABA = 'WABA-MOCK';
export const SECRET = 'mock-signing-secret';
const WINDOW_OPEN = new Set(['919876543210']); // customers who wrote in the last 24 hours
const NOT_ON_WHATSAPP = '919999999999';

const TEMPLATES = [
  { name: 'order_update', language: 'en', status: 'APPROVED', category: 'UTILITY', id: '1001',
    components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} has shipped.', example: { body_text: [['Asha', '#1042']] } }] },
  { name: 'invoice_ready', language: 'en', status: 'APPROVED', category: 'UTILITY', id: '1002',
    components: [{ type: 'HEADER', format: 'DOCUMENT', example: { header_handle: ['https://example.com/sample.pdf'] } }, { type: 'BODY', text: 'Hi {{1}}, your invoice is attached.', example: { body_text: [['Asha']] } }] },
  { name: 'appointment_reminder', language: 'en', status: 'APPROVED', category: 'UTILITY', id: '1003',
    components: [{ type: 'BODY', text: 'Hi {{first_name}}, see you on {{date}}.', example: { body_text_named_params: [{ param_name: 'first_name', example: 'Asha' }, { param_name: 'date', example: '31 December' }] } }] },
  { name: 'otp', language: 'en', status: 'APPROVED', category: 'AUTHENTICATION', id: '1004',
    components: [{ type: 'BODY', text: '*{{1}}* is your verification code.', example: { body_text: [['123456']] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Copy code', url: 'https://www.whatsapp.com/otp/code/?otp_type=COPY_CODE&code=otp{{1}}' }] }] },
  { name: 'festive_offer', language: 'en', status: 'APPROVED', category: 'MARKETING', id: '1006',
    components: [{ type: 'HEADER', format: 'IMAGE', example: { header_handle: ['https://example.com/offer.jpg'] } }, { type: 'BODY', text: 'Hi {{1}}, our sale is on.', example: { body_text: [['Asha']] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Shop', url: 'https://example.com/{{1}}', example: ['https://example.com/offers'] }, { type: 'COPY_CODE', text: 'Copy code', example: 'SAVE20' }] }] },
  { name: 'draft_offer', language: 'en', status: 'PENDING', category: 'MARKETING', id: '1005',
    components: [{ type: 'BODY', text: 'Sale!' }] },
];

const state = { messages: new Map(), idem: new Map(), media: new Map(), sends: 0, failNext: [], requests: [] };
state.media.set('MEDIA-IN-1', { mime: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0x00, 1, 2, 3]) });

function vars(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

function metaError(res, http, code, details, headers = {}) {
  res.writeHead(http, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify({ error: { message: `(#${code}) error`, type: 'OAuthException', code, error_data: { messaging_product: 'whatsapp', details } } }));
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function checkTemplate(t) {
  const tpl = TEMPLATES.find((x) => x.name === t?.name && x.language === t?.language?.code && x.status === 'APPROVED');
  if (!tpl) return [132001, 'No approved template with that name and language'];
  const comps = Array.isArray(t.components) ? t.components : [];
  for (const c of tpl.components) {
    if (c.type === 'BODY') {
      const need = vars(c.text).length;
      const given = comps.find((x) => x.type === 'body')?.parameters ?? [];
      if (given.length !== need) return [132000, 'Number of parameters does not match the expected number of params'];
      if (given.some((p) => typeof p.text !== 'string' || p.text === '')) return [131008, 'A value the template needs is missing or empty'];
    }
    if (c.type === 'HEADER' && c.format !== 'TEXT') {
      const p = comps.find((x) => x.type === 'header')?.parameters?.[0];
      const kind = c.format.toLowerCase();
      if (!p) return [131008, 'Header value missing'];
      if (p.type !== kind || !p[kind]) return [132012, 'Header value is of the wrong kind'];
      if (p[kind].id && !state.media.has(p[kind].id)) return [131053, 'Unknown media id'];
    }
    if (c.type === 'BUTTONS') {
      c.buttons.forEach((b, i) => {
        if (b.type === 'URL' && vars(b.url).length && !comps.find((x) => x.type === 'button' && x.index === String(i))) {
          throw [131008, `Button ${i} value missing`];
        }
      });
    }
  }
  return null;
}

function parseMultipart(req, body) {
  const boundary = /boundary=(.+)$/.exec(req.headers['content-type'] ?? '')?.[1];
  if (!boundary) return null;
  const parts = {};
  const sep = Buffer.from('--' + boundary);
  let pos = body.indexOf(sep);
  while (pos !== -1) {
    const start = pos + sep.length;
    if (body.slice(start, start + 2).toString() === '--') break;
    const next = body.indexOf(sep, start);
    if (next === -1) return null;
    const chunk = body.slice(start + 2, next - 2);
    const split = chunk.indexOf('\r\n\r\n');
    const head = chunk.slice(0, split).toString();
    const name = /name="([^"]*)"/.exec(head)?.[1];
    parts[name] = { content: chunk.slice(split + 4), filename: /filename="([^"]*)"/.exec(head)?.[1], type: /Content-Type: (.*)/i.exec(head)?.[1]?.trim() };
    pos = next;
  }
  return parts;
}

function webhookSample(kind) {
  const meta = { display_phone_number: '919800000000', phone_number_id: PNID };
  const value = kind === 'message'
    ? { messaging_product: 'whatsapp', metadata: meta, contacts: [{ profile: { name: 'Asha' }, wa_id: '919876543210' }],
        messages: [{ from: '919876543210', id: 'wamid.IN-1', timestamp: '1765005400', type: 'interactive',
          interactive: { type: 'button_reply', button_reply: { id: 'delivery-yes', title: 'Yes' } }, context: { from: '919800000000', id: 'wamid.OUT-1' } }] }
    : { messaging_product: 'whatsapp', metadata: meta,
        statuses: [{ id: 'wamid.OUT-1', status: 'delivered', timestamp: '1765005302', recipient_id: '919876543210', biz_opaque_callback_data: 'ref-1',
          pricing: { billable: true, pricing_model: 'PMP', category: 'utility', type: 'regular' } }] };
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ value, field: 'messages' }] }] });
  return { body, signature: 'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex') };
}

export function createServer() {
  return http.createServer((req, res) => {
    // Browser tests (a page on localhost) need CORS; a real extension does not (host permission).
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const path = url.pathname.replace(/^\/v1/, '');
      state.requests.push({ method: req.method, path: url.pathname + url.search, headers: req.headers });
      try {
        // control endpoints for tests
        if (path === '/__mock/reset') {
          state.messages.clear(); state.idem.clear(); state.sends = 0; state.failNext = []; state.requests = [];
          return json(res, 200, { ok: true });
        }
        if (path === '/__mock/fail-next') { state.failNext.push(JSON.parse(body.toString())); return json(res, 200, { ok: true }); }
        if (path === '/__mock/stats') return json(res, 200, { sends: state.sends, requests: state.requests.length, last: state.last ?? null });
        if (path === '/__mock/webhook-sample') return json(res, 200, { ...webhookSample(url.searchParams.get('kind')), secret: SECRET });

        // auth
        const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
        const key = req.headers.apikey ?? req.headers['x-api-key'] ?? bearer;
        if (!key || !KEYS[key] || KEYS[key] !== 'whatsapp') {
          return metaError(res, 401, 190, "Invalid API key, or the key isn't allowed from this IP or for WhatsApp.");
        }
        if (state.failNext.length) {
          const f = state.failNext.shift();
          res.writeHead(f.status, { 'content-type': 'application/json', ...(f.headers ?? {}) });
          return res.end(JSON.stringify(f.body ?? {}));
        }

        let m;
        if (req.method === 'GET' && (m = /^\/([^/]+)\/phone_numbers$/.exec(path))) {
          if (decodeURIComponent(m[1]) !== WABA) return metaError(res, 404, 100, 'Unknown WABA_ID');
          return json(res, 200, { data: [{ verified_name: 'Mock Business', display_phone_number: '+91 98000 00000', id: PNID, quality_rating: 'GREEN' }] });
        }
        if (req.method === 'GET' && (m = /^\/([^/]+)\/message_templates$/.exec(path))) {
          if (decodeURIComponent(m[1]) !== WABA) return metaError(res, 404, 100, 'Unknown WABA_ID');
          let data = TEMPLATES;
          if (url.searchParams.get('name')) data = data.filter((t) => t.name === url.searchParams.get('name'));
          if (url.searchParams.get('status')) data = data.filter((t) => t.status === url.searchParams.get('status'));
          return json(res, 200, { data });
        }
        if (req.method === 'GET' && (m = /^\/messages\/([^/]+)$/.exec(path))) {
          const msg = state.messages.get(decodeURIComponent(m[1]));
          if (!msg) return metaError(res, 404, 100, 'No such message');
          return json(res, 200, msg);
        }
        if (req.method === 'GET' && (m = /^\/media\/([^/]+)$/.exec(path))) {
          const f = state.media.get(decodeURIComponent(m[1]));
          if (!f) return metaError(res, 404, 100, 'No such file on your account.');
          res.writeHead(200, { 'content-type': f.mime });
          return res.end(f.data);
        }
        if (req.method === 'POST' && (m = /^\/([^/]+)\/media$/.exec(path))) {
          if (decodeURIComponent(m[1]) !== PNID) return metaError(res, 404, 100, 'Unknown PHONE_NUMBER_ID');
          const parts = parseMultipart(req, body);
          if (!parts || parts.messaging_product?.content.toString() !== 'whatsapp' || !parts.file) return metaError(res, 400, 100, 'file and messaging_product are required');
          if (parts.file.content.length > 10 * 1024 * 1024) return metaError(res, 400, 100, 'File too large');
          const id = 'MEDIA-' + randomBytes(4).toString('hex');
          state.media.set(id, { mime: parts.file.type, data: parts.file.content, filename: parts.file.filename });
          return json(res, 200, { id });
        }
        if (req.method === 'GET' && (m = /^\/([^/]+)$/.exec(path))) {
          const id = decodeURIComponent(m[1]);
          const f = state.media.get(id);
          if (!f) return metaError(res, 404, 100, 'No such file on your account.');
          return json(res, 200, { messaging_product: 'whatsapp', url: `http://${req.headers.host}/v1/media/${id}`, mime_type: f.mime, sha256: 'x', file_size: f.data.length, id });
        }
        if (req.method === 'POST' && (m = /^\/([^/]+)\/messages$/.exec(path))) {
          if (decodeURIComponent(m[1]) !== PNID) return metaError(res, 404, 100, 'Unknown PHONE_NUMBER_ID');
          if (!String(req.headers['content-type']).startsWith('application/json')) return metaError(res, 400, 100, 'JSON body required');
          const p = JSON.parse(body.toString('utf8'));
          state.last = p;
          if (p.messaging_product !== 'whatsapp') return metaError(res, 400, 100, 'messaging_product must be whatsapp');
          if (p.status === 'read') return json(res, 200, { success: true });
          const idemKey = req.headers['idempotency-key'];
          if (idemKey && state.idem.has(idemKey)) return json(res, 200, state.idem.get(idemKey));
          if (typeof p.to !== 'string' || !/^\+?\d{8,15}$/.test(p.to)) return metaError(res, 400, 100, 'to is not a valid number');
          if (p.to === NOT_ON_WHATSAPP) return metaError(res, 400, 131026, "The number isn't on WhatsApp");
          let reply;
          if (p.type === 'template') {
            let problem;
            try { problem = checkTemplate(p.template); } catch (e) { problem = e; }
            if (problem) return metaError(res, 400, problem[0], problem[1]);
          } else if (!WINDOW_OPEN.has(p.to)) {
            return metaError(res, 400, 131047, 'The 24-hour window is closed: WhatsApp only allows a template until the customer writes again.');
          }
          if (p.type === 'text' && (!p.text?.body || p.text.body.length > 4096)) return metaError(res, 400, 100, 'text.body is required');
          const id = 'wamid.MOCK' + randomBytes(6).toString('hex');
          state.sends++;
          reply = { messaging_product: 'whatsapp', contacts: [{ input: p.to, wa_id: p.to.replace('+', '') }],
            messages: [p.type === 'template' ? { id, message_status: 'accepted' } : { id }] };
          state.messages.set(id, { id, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: p.to.replace('+', ''),
            ...(p.biz_opaque_callback_data ? { biz_opaque_callback_data: p.biz_opaque_callback_data } : {}),
            pricing: { category: p.type === 'template' ? 'utility' : 'service' } });
          if (idemKey) state.idem.set(idemKey, reply);
          return json(res, 200, reply);
        }
        metaError(res, 404, 100, `No route ${req.method} ${path}`);
      } catch (e) {
        metaError(res, 400, 100, 'Bad request: ' + e.message);
      }
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createServer().listen(PORT, process.env.HOST ?? '0.0.0.0', () => console.log(`mock SpringEdge WhatsApp API on http://127.0.0.1:${PORT}/v1`));
}
