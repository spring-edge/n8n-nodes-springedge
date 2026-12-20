// Copies the shared SpringEdge WhatsApp library (../../whatsapp/ts/src) into nodes/SpringEdgeWhatsApp/lib/ for the
// n8n package, adapted to n8n's verified-node rules: no fetch / timers / globalThis (the node passes n8n's
// httpRequest as the transport and n8n's sleep), and errors are converted to NodeOperationError in the node.
import { readFileSync, writeFileSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, '..', '..', 'whatsapp', 'ts', 'src');
const dst = join(root, 'nodes', 'SpringEdgeWhatsApp', 'lib');
rmSync(dst, { recursive: true, force: true });
mkdirSync(dst, { recursive: true });
const NOTE = '/* eslint-disable @n8n/community-nodes/require-node-api-error -- shared SpringEdge library: the node turns every error into a NodeOperationError */\n';
for (const f of readdirSync(src).filter((f) => f.endsWith('.ts'))) {
	let s = readFileSync(join(src, f), 'utf8');
	if (f === 'client.ts') {
		const a = s.indexOf('interface FetchResponse');
		const b = s.indexOf('const defaultSleep');
		const c = s.indexOf('\n', s.indexOf('const defaultSleep')) + 1;
		if (a < 0 || b < 0) throw new Error('client.ts changed: update scripts-vendor-whatsapp.mjs');
		s = s.slice(0, a) +
			"export const fetchTransport: Transport = async () => {\n  throw new Error('Pass a transport (the n8n node uses this.helpers.httpRequest)');\n};\n\n" +
			"const defaultSleep = async (): Promise<void> => {\n  throw new Error('Pass sleep (the n8n node uses sleep from n8n-workflow)');\n};\n" +
			s.slice(c);
		const r = s.indexOf('function randomHex');
		s = s.slice(0, r) + "function randomHex(bytes: number): string {\n  let s = '';\n  for (let i = 0; i < bytes; i++) s += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');\n  return s;\n}\n";
		if (/\b(fetch|setTimeout|clearTimeout|globalThis)\b/.test(s.replace(/fetchTransport/g, ''))) throw new Error('restricted global left in client.ts');
	}
	writeFileSync(join(dst, f), (['client.ts', 'webhook.ts'].includes(f) ? NOTE : '') + s);
}
console.log('vendored', readdirSync(dst).length, 'files into nodes/SpringEdgeWhatsApp/lib');
// The tests use the shared mock server; a copy lives in test/ so the package repo tests on its own (CI, publish).
writeFileSync(join(root, 'test', 'whatsapp-mock-server.mjs'),
	'// Copy of ../../whatsapp/mock-server/server.mjs (scripts-vendor-whatsapp.mjs); do not edit here.\n' +
	readFileSync(join(root, '..', '..', 'whatsapp', 'mock-server', 'server.mjs'), 'utf8'));
console.log('copied the WhatsApp mock server into test/');
