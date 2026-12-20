import {
	NodeConnectionTypes,
	NodeOperationError,
	sleep,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestOptions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
} from 'n8n-workflow';

import {
	WhatsAppClient,
	SpringEdgeWhatsAppError,
	idempotencyKey,
	templateRequirements,
	type Transport,
} from './lib/index';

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
	if (e.kind === 'unknown') parts.push('- no clear answer: it may have been sent, check Get Status before sending again');
	return parts.join(' ');
}

const IDS = [
	{
		displayName: 'Phone Number ID',
		name: 'phoneNumberId',
		type: 'string' as const,
		required: true,
		default: '',
		description: 'From the SpringEdge panel: WhatsApp > Connections',
	},
	{
		displayName: 'WABA ID',
		name: 'wabaId',
		type: 'string' as const,
		required: true,
		default: '',
		description: 'WhatsApp Business Account ID, from the SpringEdge panel: WhatsApp > Connections',
	},
];

export class SpringEdgeWhatsApp implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Spring Edge WhatsApp',
		name: 'springEdgeWhatsApp',
		icon: {
			light: 'file:../../icons/springedge.svg',
			dark: 'file:../../icons/springedge.dark.svg',
		},
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Send WhatsApp templates and messages through Spring Edge and check their status',
		defaults: { name: 'Spring Edge WhatsApp' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'springEdgeApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Message', value: 'message' },
					{ name: 'Account', value: 'account' },
				],
				default: 'message',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['message'] } },
				options: [
					{ name: 'Get Status', value: 'getStatus', action: 'Get the status of a whatsapp message', description: 'Sent, delivered, read or failed' },
					{ name: 'Send Media', value: 'sendMedia', action: 'Send a whatsapp file', description: 'Photo, document, video or audio; only within 24 hours of the customer\'s last message' },
					{ name: 'Send Template', value: 'sendTemplate', action: 'Send a whatsapp template', description: 'Any time, also to people who never wrote to you' },
					{ name: 'Send Text', value: 'sendText', action: 'Send a whatsapp text', description: 'Only within 24 hours of the customer\'s last message' },
				],
				default: 'sendTemplate',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['account'] } },
				options: [
					{ name: 'List Numbers', value: 'listNumbers', action: 'List whatsapp numbers', description: 'Your WhatsApp numbers and their quality rating' },
					{ name: 'List Templates', value: 'listTemplates', action: 'List approved whatsapp templates' },
				],
				default: 'listTemplates',
			},
			...IDS,
			{
				displayName: 'To',
				name: 'to',
				type: 'string',
				required: true,
				default: '',
				placeholder: '919876543210',
				description: 'Number with country code. Ten digits are read as Indian; other countries start with +.',
				displayOptions: { show: { operation: ['sendTemplate', 'sendText', 'sendMedia'] } },
			},
			{
				displayName: 'Template Name or ID',
				name: 'template',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getTemplates', loadOptionsDependsOn: ['phoneNumberId', 'wabaId'] },
				required: true,
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				hint: 'With an expression, give "name|language", e.g. order_update|en',
				displayOptions: { show: { operation: ['sendTemplate'] } },
			},
			{
				displayName: 'Body Values',
				name: 'bodyValues',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true, sortable: true },
				default: {},
				placeholder: 'Add Value',
				description: 'One value per template variable, in order ({{1}}, {{2}}...). For named variables fill Name too.',
				displayOptions: { show: { operation: ['sendTemplate'] } },
				options: [
					{
						displayName: 'Value',
						name: 'value',
						values: [
							{ displayName: 'Name', name: 'name', type: 'string', default: '', description: 'Only for named variables, e.g. first_name' },
							{ displayName: 'Text', name: 'text', type: 'string', default: '' },
						],
					},
				],
			},
			{
				displayName: 'Header',
				name: 'header',
				type: 'string',
				default: '',
				description: 'Only for templates with a header: the text for a text header with a variable, or a public https:// link (or uploaded file ID) for an image, video or PDF header',
				displayOptions: { show: { operation: ['sendTemplate'] } },
			},
			{
				displayName: 'Header File Name',
				name: 'headerFilename',
				type: 'string',
				default: '',
				placeholder: 'Invoice 1042.pdf',
				displayOptions: { show: { operation: ['sendTemplate'] } },
			},
			{
				displayName: 'Button Values',
				name: 'buttonValues',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true, sortable: true },
				default: {},
				placeholder: 'Add Button Value',
				description:
					'One value per button that takes one, in the order the buttons appear in the template: a link button that ends in a variable, or a copy-code (coupon) button. Buttons without a variable are skipped. Authentication templates fill their button by themselves.',
				displayOptions: { show: { operation: ['sendTemplate'] } },
				options: [
					{
						displayName: 'Value',
						name: 'value',
						values: [{ displayName: 'Text', name: 'text', type: 'string', default: '' }],
					},
				],
			},
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 3 },
				required: true,
				default: '',
				displayOptions: { show: { operation: ['sendText'] } },
			},
			{
				displayName: 'Media Type',
				name: 'mediaType',
				type: 'options',
				options: [
					{ name: 'Audio', value: 'audio' },
					{ name: 'Document', value: 'document' },
					{ name: 'Image', value: 'image' },
					{ name: 'Video', value: 'video' },
				],
				default: 'document',
				displayOptions: { show: { operation: ['sendMedia'] } },
			},
			{
				displayName: 'Link',
				name: 'mediaLink',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'https://example.com/invoice.pdf',
				description: 'Public https:// link to the file',
				displayOptions: { show: { operation: ['sendMedia'] } },
			},
			{
				displayName: 'Caption',
				name: 'caption',
				type: 'string',
				default: '',
				displayOptions: { show: { operation: ['sendMedia'], mediaType: ['document', 'image', 'video'] } },
			},
			{
				displayName: 'File Name',
				name: 'filename',
				type: 'string',
				default: '',
				displayOptions: { show: { operation: ['sendMedia'], mediaType: ['document'] } },
			},
			{
				displayName: 'Message ID',
				name: 'messageId',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'wamid.HBgM...',
				displayOptions: { show: { operation: ['getStatus'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { operation: ['sendTemplate', 'sendText', 'sendMedia'] } },
				options: [
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						description: 'Same key = same message: a retry is never sent or charged twice. Default: this execution and item.',
					},
					{
						displayName: 'Reference',
						name: 'reference',
						type: 'string',
						default: '',
						description: 'Your own reference (up to 512 characters); it comes back in delivery updates and Get Status',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async getTemplates(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const client = await clientFor(this, String(this.getNodeParameter('phoneNumberId', '')), String(this.getNodeParameter('wabaId', '')));
				const list = await client.listTemplates({ status: 'APPROVED' });
				return list
					.map((t) => ({
						name: `${String(t.name)} (${String(t.language)}, ${String(t.category ?? '').toLowerCase()})`,
						value: `${String(t.name)}|${String(t.language)}`,
					}))
					.sort((a, b) => a.name.localeCompare(b.name));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		const templateCache = new Map<string, IDataObject>();

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				const client = await clientFor(this, String(this.getNodeParameter('phoneNumberId', i)), String(this.getNodeParameter('wabaId', i)));
				const opts = (this.getNodeParameter('options', i, {}) ?? {}) as IDataObject;
				const sendOpts = {
					idempotencyKey:
						(opts.idempotencyKey as string) ||
						idempotencyKey('n8n', this.getExecutionId?.() ?? 'manual', this.getNode().name, i),
					...(opts.reference ? { reference: String(opts.reference) } : {}),
				};
				let json: IDataObject | IDataObject[];

				if (operation === 'sendTemplate') {
					const ref = String(this.getNodeParameter('template', i));
					const [name, language] = ref.split('|');
					if (!name || !language) {
						throw new NodeOperationError(this.getNode(), 'Template must be "name|language", e.g. order_update|en', { itemIndex: i });
					}
					let template = templateCache.get(ref);
					if (!template) {
						const found = (await client.listTemplates({ name })).find((t) => String(t.language) === language);
						if (!found) throw new NodeOperationError(this.getNode(), `No template "${name}" in language "${language}"`, { itemIndex: i });
						template = found as IDataObject;
						templateCache.set(ref, template);
					}
					const req = templateRequirements(template);
					const rows = ((this.getNodeParameter('bodyValues', i, {}) as IDataObject).value ?? []) as Array<{ name?: string; text?: string }>;
					const values: IDataObject = {};
					if (req.body.variables.length) {
						values.body = req.body.named
							? Object.fromEntries(rows.map((r) => [String(r.name ?? '').trim(), r.text ?? '']))
							: rows.map((r) => r.text ?? '');
					}
					const header = String(this.getNodeParameter('header', i, '')).trim();
					if (header && req.header) {
						if (req.header.format === 'TEXT') values.header = { text: header };
						else {
							const filename = String(this.getNodeParameter('headerFilename', i, '')).trim();
							values.header = {
								...(/^https:\/\//i.test(header) ? { link: header } : { id: header }),
								...(filename && req.header.format === 'DOCUMENT' ? { filename } : {}),
							};
						}
					}
					if (req.category !== 'AUTHENTICATION') {
						const given = (((this.getNodeParameter('buttonValues', i, {}) as IDataObject).value ?? []) as Array<{ text?: string }>)
							.map((r) => String(r.text ?? '').trim());
						const slots = req.buttons.filter((x) => x.needsValue);
						if (given.length > slots.length) {
							throw new NodeOperationError(
								this.getNode(),
								`Template "${name}" has ${slots.length} button${slots.length === 1 ? '' : 's'} that take${slots.length === 1 ? 's' : ''} a value, but ${given.length} button values were given`,
								{ itemIndex: i },
							);
						}
						const filled = given.map((t, k) => [slots[k].index, t] as const).filter(([, t]) => t !== '');
						if (filled.length) values.buttons = Object.fromEntries(filled);
					}
					json = (await client.sendTemplateWithValues(String(this.getNodeParameter('to', i)), template, values, sendOpts)) as unknown as IDataObject;
				} else if (operation === 'sendText') {
					json = (await client.sendText(String(this.getNodeParameter('to', i)), String(this.getNodeParameter('text', i)), sendOpts)) as unknown as IDataObject;
				} else if (operation === 'sendMedia') {
					const type = this.getNodeParameter('mediaType', i) as 'image' | 'document' | 'video' | 'audio';
					const media: { link: string; caption?: string; filename?: string } = { link: String(this.getNodeParameter('mediaLink', i)) };
					const caption = type === 'audio' ? '' : String(this.getNodeParameter('caption', i, ''));
					const filename = type === 'document' ? String(this.getNodeParameter('filename', i, '')) : '';
					if (caption) media.caption = caption;
					if (filename) media.filename = filename;
					json = (await client.sendMedia(String(this.getNodeParameter('to', i)), type, media, sendOpts)) as unknown as IDataObject;
				} else if (operation === 'getStatus') {
					json = (await client.getStatus(String(this.getNodeParameter('messageId', i)))) as unknown as IDataObject;
				} else if (operation === 'listTemplates') {
					json = (await client.listTemplates({ status: 'APPROVED' })) as IDataObject[];
				} else if (operation === 'listNumbers') {
					json = (await client.listNumbers()) as IDataObject[];
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation ${operation}`, { itemIndex: i });
				}

				for (const j of Array.isArray(json) ? json : [json]) out.push({ json: j, pairedItem: { item: i } });
			} catch (error) {
				const message = error instanceof SpringEdgeWhatsAppError ? describe(error) : (error as Error).message;
				if (this.continueOnFail()) {
					const e = error as SpringEdgeWhatsAppError;
					out.push({
						json: { error: message, kind: e.kind ?? null, code: e.code ?? null, canFallBackToSms: e.canFallBackToSms ?? null },
						pairedItem: { item: i },
					});
					continue;
				}
				throw new NodeOperationError(this.getNode(), message, { itemIndex: i });
			}
		}
		return [out];
	}
}
