'use strict';
// WhatsApp resources of the Spring Edge node + WhatsApp trigger against the SpringEdge WhatsApp mock server (test/whatsapp-mock-server.mjs, a copy). Run `npm run build` first.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { SpringEdge: SpringEdgeWhatsApp } = require('../dist/nodes/SpringEdge/SpringEdge.node.js');
const { SpringEdgeWhatsAppTrigger } = require('../dist/nodes/SpringEdgeWhatsAppTrigger/SpringEdgeWhatsAppTrigger.node.js');

let server, base, createServer;
before(async () => {
	({ createServer } = await import('./whatsapp-mock-server.mjs'));
	server = createServer();
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	base = `http://127.0.0.1:${server.address().port}/v1`;
});
after(() => server.close());
const ctl = (p, b) => fetch(base + p, b ? { method: 'POST', body: JSON.stringify(b) } : {}).then((r) => r.json());

// n8n's httpRequest with returnFullResponse + ignoreHttpStatusErrors + arraybuffer, done with fetch.
async function httpRequest(o) {
	const r = await fetch(o.url, { method: o.method, headers: o.headers, body: o.body });
	const headers = {};
	r.headers.forEach((v, k) => (headers[k] = v));
	return { statusCode: r.status, headers, body: Buffer.from(await r.arrayBuffer()) };
}

function ctx(params, { apiKey = 'test-key', continueOnFail = false, items = [{ json: {} }], runIndex = 0 } = {}) {
	const calls = [];
	return {
		calls,
		getInputData: () => items,
		getNode: () => ({ name: 'Spring Edge', type: 'n8n-nodes-springedge.springEdge', typeVersion: 1, parameters: {} }),
		getNodeParameter: (name, _i, fallback) => (name in params ? params[name] : fallback),
		getExecutionId: () => 'exec-1',
		evaluateExpression: (expression) => (expression === '{{ $runIndex }}' ? runIndex : undefined),
		getCredentials: async () => ({ apiKey, whatsappBaseUrl: base }),
		continueOnFail: () => continueOnFail,
		helpers: { httpRequest: async (o) => { calls.push(o); return httpRequest(o); } },
	};
}
const IDS = { phoneNumberId: 'PNID-MOCK', wabaId: 'WABA-MOCK' };

test('template list for the picker', async () => {
	const opts = await new SpringEdgeWhatsApp().methods.loadOptions.getWhatsAppTemplates.call(ctx({ ...IDS }));
	assert.ok(opts.some((o) => o.value === 'order_update|en'));
});

test('send template: values filled, number cleaned, apikey header, n8n HTTP helper used', async () => {
	await ctl('/__mock/reset', {});
	const c = ctx({ resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '98765 43210', template: 'order_update|en',
		bodyValues: { value: [{ text: 'Asha' }, { text: '#1042' }] }, options: { reference: 'order-1042' } });
	const [[out]] = await new SpringEdgeWhatsApp().execute.call(c);
	assert.match(out.json.messageId, /^wamid\./);
	const send = c.calls.find((x) => x.method === 'POST');
	assert.equal(send.headers.apikey, 'test-key');
	assert.ok(send.headers['idempotency-key'].startsWith('n8n-exec-1-'));
	const last = (await ctl('/__mock/stats')).last;
	assert.equal(last.to, '919876543210');
	assert.deepEqual(last.template.components[0].parameters.map((p) => p.text), ['Asha', '#1042']);
	assert.equal(last.biz_opaque_callback_data, 'order-1042');
	await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '98765 43210', template: 'order_update|en',
		bodyValues: { value: [{ text: 'Asha' }, { text: '#1042' }] } }));
	assert.equal((await ctl('/__mock/stats')).sends, 1, 're-running the same execution item does not send twice');
});

test('loop: the same item number in the next run is a new message', async () => {
	await ctl('/__mock/reset', {});
	const order = (name, runIndex) => new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '98765 43210', template: 'order_update|en',
		bodyValues: { value: [{ text: name }, { text: '#1' }] } }, { runIndex }));
	await order('Asha', 0);
	await order('Ravi', 1);
	assert.equal((await ctl('/__mock/stats')).sends, 2);
	await order('Ravi', 1);
	assert.equal((await ctl('/__mock/stats')).sends, 2, 'repeating the same run does not send twice');
});

test('named, document header and buttons', async () => {
	await ctl('/__mock/reset', {});
	await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '9876543210', template: 'appointment_reminder|en',
		bodyValues: { value: [{ name: 'first_name', text: 'Asha' }, { name: 'date', text: '1 Jan' }] } }));
	assert.equal((await ctl('/__mock/stats')).last.template.components[0].parameters[0].parameter_name, 'first_name');
	await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '9876543210', template: 'invoice_ready|en',
		bodyValues: { value: [{ text: 'Asha' }] }, options: { header: 'https://x.example/i.pdf', headerFilename: 'Invoice.pdf' } }, { items: [{ json: {} }] }));
	const doc = (await ctl('/__mock/stats')).last.template.components.find((x) => x.type === 'header').parameters[0].document;
	assert.deepEqual(doc, { link: 'https://x.example/i.pdf', filename: 'Invoice.pdf' });
	await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '9876543210', template: 'festive_offer|en',
		bodyValues: { value: [{ text: 'Asha' }] }, options: { header: 'https://x.example/o.jpg' }, buttonValues: { value: [{ text: 'offers' }, { text: 'SAVE20' }] } }));
	const btns = (await ctl('/__mock/stats')).last.template.components.filter((x) => x.type === 'button');
	assert.equal(btns.length, 2, 'both value buttons filled');
	assert.equal(btns.find((b) => b.sub_type === 'url').parameters[0].text, 'offers');
	assert.equal(btns.find((b) => b.sub_type === 'copy_code').parameters[0].coupon_code, 'SAVE20');
});

test('button values: missing second value refused, too many refused, nothing sent', async () => {
	await ctl('/__mock/reset', {});
	const base = { resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '9876543210', template: 'festive_offer|en',
		bodyValues: { value: [{ text: 'Asha' }] }, options: { header: 'https://x.example/o.jpg' } };
	await assert.rejects(new SpringEdgeWhatsApp().execute.call(ctx({ ...base, buttonValues: { value: [{ text: 'offers' }] } })), /button 1 needs a value/);
	await assert.rejects(new SpringEdgeWhatsApp().execute.call(ctx({ ...base, buttonValues: { value: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] } })), /2 buttons that take a value, but 3/);
	await assert.rejects(new SpringEdgeWhatsApp().execute.call(ctx({ ...base, buttonValues: { value: [{ text: '' }, { text: 'SAVE20' }] } })), /button 0 needs a value/);
	assert.equal((await ctl('/__mock/stats')).sends, 0);
	// OTP (authentication) template: buttons filled by the library, extra button values ignored.
	await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '9876543210', template: 'otp|en',
		bodyValues: { value: [{ text: '123456' }] }, buttonValues: { value: [{ text: 'ignored' }] } }));
	const otpBtn = (await ctl('/__mock/stats')).last.template.components.find((x) => x.type === 'button');
	assert.equal(otpBtn.parameters[0].text, '123456');
});

test('missing value is refused before sending, with a clear error', async () => {
	await ctl('/__mock/reset', {});
	await assert.rejects(new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendTemplate', ...IDS, to: '9876543210',
		template: 'order_update|en', bodyValues: { value: [{ text: 'Asha' }] } })), /needs 2 values/);
	assert.equal((await ctl('/__mock/stats')).sends, 0);
});

test('text outside the window: continueOnFail gives code and fallback flag', async () => {
	const [[out]] = await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendText', ...IDS, to: '9000000001', text: 'hi' }, { continueOnFail: true }));
	assert.equal(out.json.code, 131047);
	assert.equal(out.json.canFallBackToSms, true);
});

test('media, status, lists, wrong key', async () => {
	const [[m]] = await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendMedia', ...IDS, to: '9876543210', mediaType: 'document', mediaLink: 'https://x.example/a.pdf', options: { caption: 'Bill', filename: 'a.pdf' } }));
	const [[s]] = await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'getStatus', ...IDS, messageId: m.json.messageId }));
	assert.equal(s.json.status, 'delivered');
	const [nums] = await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappAccount', operation: 'listNumbers', ...IDS }));
	assert.equal(nums[0].json.id, 'PNID-MOCK');
	const [tpls] = await new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappAccount', operation: 'listTemplates', ...IDS }));
	assert.ok(tpls.length >= 4);
	await assert.rejects(new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappAccount', operation: 'listNumbers', ...IDS }, { apiKey: 'sms-only-key' })), (e) => {
		assert.equal(e.constructor.name, 'NodeApiError', 'HTTP refusals reach n8n as NodeApiError');
		assert.match(e.message, /190/);
		return true;
	});
	await assert.rejects(new SpringEdgeWhatsApp().execute.call(ctx({ resource: 'whatsappMessage', operation: 'sendText', ...IDS, to: 'abc', text: 'hi' })), (e) => {
		assert.equal(e.constructor.name, 'NodeOperationError', 'input problems reach n8n as NodeOperationError');
		return true;
	});
});

test('one action node: SMS defaults unchanged, WhatsApp added as resources', () => {
	const d = new SpringEdgeWhatsApp().description;
	assert.equal(d.name, 'springEdge');
	const resource = d.properties.find((p) => p.name === 'resource');
	assert.equal(resource.default, 'sms');
	assert.deepEqual(resource.options.map((o) => o.value), ['sms', 'account', 'sender', 'template', 'whatsappAccount', 'whatsappMessage']);
	const pkg = require('../package.json');
	assert.deepEqual(pkg.n8n.nodes.filter((n) => !/Trigger/.test(n)), ['dist/nodes/SpringEdge/SpringEdge.node.js']);
});

function hookCtx(params, rawBody, headers = {}) {
	const res = { code: 200, sent: null, status(c) { this.code = c; return this; }, send(b) { this.sent = b; return this; } };
	return { res, ctx: {
		getRequestObject: () => ({ rawBody: Buffer.from(rawBody), body: JSON.parse(rawBody), headers }),
		getResponseObject: () => res,
		getNodeParameter: (n, f) => (n in params ? params[n] : f),
	} };
}

test('trigger: signed events become items; bad signature refused; filter by kind', async () => {
	const sample = await ctl('/__mock/webhook-sample?kind=message');
	const t = new SpringEdgeWhatsAppTrigger();
	let { ctx: c } = hookCtx({ secret: sample.secret, events: ['message', 'status'] }, sample.body, { 'x-hub-signature-256': sample.signature });
	let r = await t.webhook.call(c);
	assert.equal(r.workflowData[0][0].json.button.id, 'delivery-yes');
	assert.equal('raw' in r.workflowData[0][0].json, false);
	const bad = hookCtx({ secret: sample.secret, events: ['message'] }, sample.body, { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) });
	r = await t.webhook.call(bad.ctx);
	assert.equal(bad.res.code, 401);
	assert.equal(r.noWebhookResponse, true);
	const st = await ctl('/__mock/webhook-sample?kind=status');
	const sig = 'sha256=' + createHmac('sha256', 's3').update(st.body).digest('hex');
	({ ctx: c } = hookCtx({ secret: 's3', events: ['message'] }, st.body, { 'x-hub-signature-256': sig }));
	r = await t.webhook.call(c);
	assert.deepEqual(r.workflowData, [], 'status filtered out');
	const unsigned = hookCtx({ secret: '', events: ['status'] }, st.body);
	r = await t.webhook.call(unsigned.ctx);
	assert.equal(unsigned.res.code, 401, 'no signing secret set: refused');
	({ ctx: c } = hookCtx({ secret: 's3', events: ['status'], options: { includeRaw: true } }, st.body, { 'x-hub-signature-256': sig }));
	r = await t.webhook.call(c);
	assert.equal(r.workflowData[0][0].json.status, 'delivered');
	assert.ok(r.workflowData[0][0].json.raw);
});
