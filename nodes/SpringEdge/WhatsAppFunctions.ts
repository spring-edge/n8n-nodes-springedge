import {
	NodeApiError,
	NodeOperationError,
	sleep,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestOptions,
	type ILoadOptionsFunctions,
	type INodePropertyOptions,
	type JsonObject,
} from 'n8n-workflow';

import {
	WhatsAppClient,
	SpringEdgeWhatsAppError,
	idempotencyKey,
	templateRequirements,
	type Transport,
} from './whatsapp/index';

/** The shared WhatsApp client, sending through n8n's own HTTP helper (no fetch, proxies respected). */
async function clientFor(
	ctx: IExecuteFunctions | ILoadOptionsFunctions,
	phoneNumberId: string,
	wabaId: string,
): Promise<WhatsAppClient> {
	const creds = await ctx.getCredentials('springEdgeApi');
	const transport: Transport = async (req) => {
		const options: IHttpRequestOptions = {
			method: req.method as IHttpRequestOptions['method'],
			url: req.url,
			headers: req.headers,
			body: req.body ? Buffer.from(req.body) : undefined,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			encoding: 'arraybuffer',
			json: false,
			timeout: req.timeoutMs,
		};
		const res = (await ctx.helpers.httpRequest(options)) as {
			statusCode: number;
			headers: Record<string, string>;
			body: ArrayBuffer | Buffer;
		};
		const headers: Record<string, string> = {};
		for (const [k, v] of Object.entries(res.headers ?? {})) headers[k.toLowerCase()] = String(v);
		return { status: res.statusCode, headers, body: new Uint8Array(res.body as ArrayBuffer) };
	};
	return new WhatsAppClient({
		apiKey: String(creds.apiKey ?? ''),
		phoneNumberId,
		wabaId,
		baseUrl: (creds.whatsappBaseUrl as string) || undefined,
		transport,
		sleep: async (ms) => await sleep(ms),
	});
}

function describe(e: SpringEdgeWhatsAppError): string {
	const parts = [e.details ?? e.message];
	if (e.code !== null) parts.push(`(code ${e.code})`);
	if (e.kind === 'unknown') {
		parts.push('- no clear answer: it may have been sent, check Get Status before sending again');
	}
	return parts.join(' ');
}

export function isWhatsAppError(error: unknown): error is SpringEdgeWhatsAppError {
	return error instanceof SpringEdgeWhatsAppError;
}

/** The item n8n outputs for a failed WhatsApp call when "Continue On Fail" is on. */
export function whatsappErrorItem(error: SpringEdgeWhatsAppError): IDataObject {
	return {
		error: describe(error),
		kind: error.kind,
		code: error.code,
		canFallBackToSms: error.canFallBackToSms,
	};
}

/** Converts a WhatsApp library error into the n8n error shown in the UI. */
export function toNodeError(
	ctx: IExecuteFunctions,
	error: SpringEdgeWhatsAppError,
	itemIndex: number,
): NodeApiError | NodeOperationError {
	const message = describe(error);
	if (error.httpStatus !== null) {
		return new NodeApiError(
			ctx.getNode(),
			{ message, kind: error.kind, code: error.code, httpStatus: error.httpStatus } as JsonObject,
			{ message, httpCode: String(error.httpStatus), itemIndex },
		);
	}
	return new NodeOperationError(ctx.getNode(), message, { itemIndex });
}

export async function getWhatsAppTemplates(
	this: ILoadOptionsFunctions,
): Promise<INodePropertyOptions[]> {
	const client = await clientFor(
		this,
		String(this.getNodeParameter('phoneNumberId', '')),
		String(this.getNodeParameter('wabaId', '')),
	);
	const list = await client.listTemplates({ status: 'APPROVED' });
	return list
		.map((t) => ({
			name: `${String(t.name)} (${String(t.language)}, ${String(t.category ?? '').toLowerCase()})`,
			value: `${String(t.name)}|${String(t.language)}`,
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** Runs one WhatsApp operation for item i. Errors are thrown for the node to convert. */
export async function executeWhatsApp(
	this: IExecuteFunctions,
	i: number,
	operation: string,
	templateCache: Map<string, IDataObject>,
): Promise<IDataObject | IDataObject[]> {
	const client = await clientFor(
		this,
		String(this.getNodeParameter('phoneNumberId', i)),
		String(this.getNodeParameter('wabaId', i)),
	);
	const opts = (this.getNodeParameter('options', i, {}) ?? {}) as IDataObject;
	const sendOpts = {
		idempotencyKey:
			(opts.idempotencyKey as string) ||
			idempotencyKey(
				'n8n',
				this.getExecutionId?.() ?? 'manual',
				this.getNode().name,
				// In a loop the node runs several times with the same item numbers.
				Number(this.evaluateExpression('{{ $runIndex }}', i)) || 0,
				i,
			),
		...(opts.reference ? { reference: String(opts.reference) } : {}),
	};
	const to = () => String(this.getNodeParameter('to', i));

	if (operation === 'sendTemplate') {
		const ref = String(this.getNodeParameter('template', i));
		const [name, language] = ref.split('|');
		if (!name || !language) {
			throw new NodeOperationError(
				this.getNode(),
				'Template must be "name|language", e.g. order_update|en',
				{ itemIndex: i },
			);
		}
		let template = templateCache.get(ref);
		if (!template) {
			const found = (await client.listTemplates({ name })).find(
				(t) => String(t.language) === language,
			);
			if (!found) {
				throw new NodeOperationError(
					this.getNode(),
					`No template "${name}" in language "${language}"`,
					{ itemIndex: i },
				);
			}
			template = found as IDataObject;
			templateCache.set(ref, template);
		}
		const req = templateRequirements(template);
		const rows = ((this.getNodeParameter('bodyValues', i, {}) as IDataObject).value ??
			[]) as Array<{ name?: string; text?: string }>;
		const values: IDataObject = {};
		if (req.body.variables.length) {
			values.body = req.body.named
				? Object.fromEntries(rows.map((r) => [String(r.name ?? '').trim(), r.text ?? '']))
				: rows.map((r) => r.text ?? '');
		}
		const header = String(opts.header ?? '').trim();
		if (header && req.header) {
			if (req.header.format === 'TEXT') values.header = { text: header };
			else {
				const filename = String(opts.headerFilename ?? '').trim();
				values.header = {
					...(/^https:\/\//i.test(header) ? { link: header } : { id: header }),
					...(filename && req.header.format === 'DOCUMENT' ? { filename } : {}),
				};
			}
		}
		if (req.category !== 'AUTHENTICATION') {
			const given = (
				((this.getNodeParameter('buttonValues', i, {}) as IDataObject).value ?? []) as Array<{
					text?: string;
				}>
			).map((r) => String(r.text ?? '').trim());
			const slots = req.buttons.filter((x) => x.needsValue);
			if (given.length > slots.length) {
				throw new NodeOperationError(
					this.getNode(),
					`Template "${name}" has ${slots.length} button${slots.length === 1 ? '' : 's'} that take${slots.length === 1 ? 's' : ''} a value, but ${given.length} button values were given`,
					{ itemIndex: i },
				);
			}
			const filled = given
				.map((t, k) => [slots[k].index, t] as const)
				.filter(([, t]) => t !== '');
			if (filled.length) values.buttons = Object.fromEntries(filled);
		}
		return (await client.sendTemplateWithValues(
			to(),
			template,
			values,
			sendOpts,
		)) as unknown as IDataObject;
	}
	if (operation === 'sendText') {
		return (await client.sendText(
			to(),
			String(this.getNodeParameter('text', i)),
			sendOpts,
		)) as unknown as IDataObject;
	}
	if (operation === 'sendMedia') {
		const type = this.getNodeParameter('mediaType', i) as 'image' | 'document' | 'video' | 'audio';
		const media: { link: string; caption?: string; filename?: string } = {
			link: String(this.getNodeParameter('mediaLink', i)),
		};
		const caption = type === 'audio' ? '' : String(opts.caption ?? '');
		const filename = type === 'document' ? String(opts.filename ?? '') : '';
		if (caption) media.caption = caption;
		if (filename) media.filename = filename;
		return (await client.sendMedia(to(), type, media, sendOpts)) as unknown as IDataObject;
	}
	if (operation === 'getStatus') {
		return (await client.getStatus(
			String(this.getNodeParameter('messageId', i)),
		)) as unknown as IDataObject;
	}
	if (operation === 'listTemplates') {
		return (await client.listTemplates({ status: 'APPROVED' })) as IDataObject[];
	}
	if (operation === 'listNumbers') {
		return (await client.listNumbers()) as IDataObject[];
	}
	throw new NodeOperationError(this.getNode(), `Unknown WhatsApp operation ${operation}`, {
		itemIndex: i,
	});
}
