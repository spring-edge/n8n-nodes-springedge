import {
	NodeConnectionTypes,
	type IDataObject,
	type IHookFunctions,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
} from 'n8n-workflow';

import { parseWebhook, verifySignature } from '../SpringEdge/whatsapp/index';

export class SpringEdgeWhatsAppTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Spring Edge WhatsApp Trigger',
		name: 'springEdgeWhatsAppTrigger',
		icon: {
			light: 'file:../../icons/springedge.svg',
			dark: 'file:../../icons/springedge.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow on WhatsApp delivery updates and customers\' messages from Spring Edge',
		defaults: { name: 'Spring Edge WhatsApp Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'springedge-whatsapp',
			},
		],
		properties: [
			{
				displayName:
					"Copy this node's Production URL (https) into the Spring Edge panel: WhatsApp API > Webhook settings, and paste the signing secret shown there below. Use the panel's test button to try it.",
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Signing Secret',
				name: 'secret',
				type: 'string',
				typeOptions: { password: true },
				required: true,
				default: '',
				description: 'From Webhook settings in the Spring Edge panel. Events without a valid X-Hub-Signature-256 are refused (HTTP 401).',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: [
					{ name: 'Customer Message', value: 'message', description: 'Text, button or list reply, photo, document, location, reaction' },
					{ name: 'Delivery Update', value: 'status', description: 'Sent, delivered, read or failed' },
				],
				default: ['message', 'status'],
				required: true,
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Include Raw',
						name: 'includeRaw',
						type: 'boolean',
						default: false,
						description: 'Whether to also output the part of the payload each event came from',
					},
				],
			},
		],
	};

	// Spring Edge has no API to register a webhook: the address is entered once in the panel.
	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject() as unknown as { rawBody?: Buffer; body?: unknown; headers: Record<string, string | undefined> };
		const res = this.getResponseObject();
		const secret = String(this.getNodeParameter('secret', ''));
		const raw: Uint8Array | string = req.rawBody ? new Uint8Array(req.rawBody) : JSON.stringify(req.body ?? {});
		if (!secret || !verifySignature(raw, req.headers['x-hub-signature-256'], secret)) {
			res.status(401).send('Invalid signature');
			return { noWebhookResponse: true };
		}
		let events;
		try {
			events = parseWebhook(req.rawBody ? raw : ((req.body ?? {}) as Record<string, unknown>));
		} catch {
			res.status(400).send('Not a WhatsApp webhook body');
			return { noWebhookResponse: true };
		}
		const wanted = this.getNodeParameter('events', []) as string[];
		const options = this.getNodeParameter('options', {}) as { includeRaw?: boolean };
		const includeRaw = options.includeRaw === true;
		const items = events
			.filter((e) => wanted.includes(e.kind))
			.map((e) => {
				const json = { ...e } as unknown as IDataObject;
				if (!includeRaw) delete json.raw;
				return { json };
			});
		if (items.length === 0) return { webhookResponse: 'ok', workflowData: [] };
		return { workflowData: [items] };
	}
}
