import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
} from 'n8n-workflow';
import { fillTemplate, springEdgeRequest } from './GenericFunctions';
import { whatsappFields, whatsappOperations } from './WhatsAppDescription';
import {
	executeWhatsApp,
	getWhatsAppTemplates,
	isWhatsAppError,
	toNodeError,
	whatsappErrorItem,
} from './WhatsAppFunctions';

export class SpringEdge implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Spring Edge',
		name: 'springEdge',
		icon: {
			light: 'file:../../icons/springedge.svg',
			dark: 'file:../../icons/springedge.dark.svg',
		},
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send DLT SMS and WhatsApp messages with Spring Edge and check their status',
		defaults: { name: 'Spring Edge' },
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
					{ name: 'SMS', value: 'sms' },
					{ name: 'SMS Account', value: 'account' },
					{ name: 'SMS Sender', value: 'sender' },
					{ name: 'SMS Template', value: 'template' },
					{ name: 'WhatsApp Account', value: 'whatsappAccount' },
					{ name: 'WhatsApp Message', value: 'whatsappMessage' },
				],
				default: 'sms',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['sms'] } },
				options: [
					{
						name: 'Get Group Status',
						value: 'getGroupStatus',
						description: 'Get the delivery status of every message in a send batch',
						action: 'Get group status',
					},
					{
						name: 'Get Status',
						value: 'getStatus',
						description: 'Get the delivery status of one message',
						action: 'Get message status',
					},
					{
						name: 'Send',
						value: 'send',
						description: 'Send an SMS to one or more numbers',
						action: 'Send an SMS',
					},
				],
				default: 'send',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['account'] } },
				options: [
					{
						name: 'Get Balance',
						value: 'getBalance',
						description: 'Get the remaining SMS credits',
						action: 'Get balance',
					},
				],
				default: 'getBalance',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['sender'] } },
				options: [
					{
						name: 'List Headers',
						value: 'listHeaders',
						description: 'List the approved sender headers',
						action: 'List sender headers',
					},
				],
				default: 'listHeaders',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['template'] } },
				options: [
					{
						name: 'Fill',
						value: 'fill',
						description: 'Replace each {#var#} slot in a template with a value, in order',
						action: 'Fill a template',
					},
					{
						name: 'List',
						value: 'listTemplates',
						description: 'List the approved DLT templates of a sender header',
						action: 'List templates',
					},
				],
				default: 'listTemplates',
			},
			...whatsappOperations,

			// SMS > Send
			{
				displayName: 'Sender Name or ID',
				name: 'sender',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getHeaders' },
				required: true,
				default: '',
				description:
					'Approved sender header. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: {
					show: { resource: ['sms', 'template'], operation: ['send', 'listTemplates'] },
				},
			},
			{
				displayName: 'To',
				name: 'to',
				type: 'string',
				required: true,
				default: '',
				placeholder: '919876543210',
				description: 'Mobile number, or several separated by commas',
				displayOptions: { show: { resource: ['sms'], operation: ['send'] } },
			},
			{
				displayName: 'Message',
				name: 'message',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				default: '',
				description: 'Text that matches an approved DLT template for this sender exactly',
				displayOptions: { show: { resource: ['sms'], operation: ['send'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: { show: { resource: ['sms'], operation: ['send'] } },
				options: [
					{
						displayName: 'Callback URL',
						name: 'callbackurl',
						type: 'string',
						default: '',
						placeholder: 'https://example.com/webhook/springedge',
						description:
							'URL that Spring Edge calls with the delivery report. Paste the Spring Edge Delivery Trigger URL here.',
					},
					{
						displayName: 'Label',
						name: 'label',
						type: 'string',
						default: '',
						description: 'Your own reference, returned in the delivery report',
					},
					{
						displayName: 'Promotional',
						name: 'promo',
						type: 'boolean',
						default: false,
						description:
							'Whether to send as promotional SMS. Allowed only between 9 AM and 9 PM IST.',
					},
					{
						displayName: 'Unicode',
						name: 'unicode',
						type: 'boolean',
						default: false,
						description: 'Whether the message contains non-Latin text, such as Hindi',
					},
				],
			},

			// SMS > Get Status
			{
				displayName: 'Look Up By',
				name: 'lookupBy',
				type: 'options',
				options: [
					{ name: 'Message ID', value: 'messageid' },
					{ name: 'Mobile Number', value: 'mobile' },
				],
				default: 'messageid',
				required: true,
				displayOptions: { show: { resource: ['sms'], operation: ['getStatus'] } },
			},
			{
				displayName: 'Message ID',
				name: 'messageId',
				type: 'string',
				required: true,
				default: '',
				description: 'A value from MessageIDs returned by Send',
				displayOptions: {
					show: { resource: ['sms'], operation: ['getStatus'], lookupBy: ['messageid'] },
				},
			},
			{
				displayName: 'Mobile Number',
				name: 'mobile',
				type: 'string',
				required: true,
				default: '',
				displayOptions: {
					show: { resource: ['sms'], operation: ['getStatus'], lookupBy: ['mobile'] },
				},
			},

			// SMS > Get Group Status
			{
				displayName: 'Group ID',
				name: 'groupId',
				type: 'string',
				required: true,
				default: '',
				description: 'The groupID returned by Send',
				displayOptions: { show: { resource: ['sms'], operation: ['getGroupStatus'] } },
			},

			// Template > Fill
			{
				displayName: 'Template Text',
				name: 'templateText',
				type: 'string',
				typeOptions: { rows: 3 },
				required: true,
				default: '',
				placeholder: 'Hello {#var#}, your order {#var#} has shipped',
				displayOptions: { show: { resource: ['template'], operation: ['fill'] } },
			},
			{
				displayName: 'Values',
				name: 'values',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true, sortable: true },
				default: {},
				placeholder: 'Add value',
				description: 'One value per {#var#} slot, in order',
				displayOptions: { show: { resource: ['template'], operation: ['fill'] } },
				options: [
					{
						displayName: 'Value',
						name: 'value',
						values: [
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
							},
						],
					},
				],
			},

			// WhatsApp
			...whatsappFields,
		],
	};

	methods = {
		loadOptions: {
			async getHeaders(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const res = (await springEdgeRequest.call(this, 'web/get_headers')) as IDataObject;
				const headers = (res.headers ?? []) as IDataObject[];
				return headers.map((h) => ({
					name: `${h.header_name as string} (${h.type as string})`,
					value: h.header_name as string,
				}));
			},
			getWhatsAppTemplates,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const whatsappTemplates = new Map<string, IDataObject>();

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				let result: IDataObject | IDataObject[];

				if (resource === 'whatsappMessage' || resource === 'whatsappAccount') {
					result = await executeWhatsApp.call(this, i, operation, whatsappTemplates);
				} else if (resource === 'sms' && operation === 'send') {
					const to = (this.getNodeParameter('to', i) as string)
						.split(',')
						.map((n) => n.trim())
						.filter((n) => n)
						.join(',');
					const message = this.getNodeParameter('message', i) as string;
					if (!to) throw new NodeOperationError(this.getNode(), 'To is empty', { itemIndex: i });
					if (!message.trim()) {
						throw new NodeOperationError(this.getNode(), 'Message is empty', { itemIndex: i });
					}
					const options = this.getNodeParameter('options', i, {}) as IDataObject;
					const body: IDataObject = {
						sender: this.getNodeParameter('sender', i) as string,
						to,
						message,
					};
					if (options.unicode) body.unicode = 1;
					if (options.promo) body.promo = 1;
					if (options.label) body.label = options.label;
					if (options.callbackurl) body.callbackurl = options.callbackurl;
					result = await springEdgeRequest.call(this, 'web/send', body, i);
				} else if (resource === 'sms' && operation === 'getStatus') {
					const by = this.getNodeParameter('lookupBy', i) as string;
					const value =
						by === 'mobile'
							? (this.getNodeParameter('mobile', i) as string)
							: (this.getNodeParameter('messageId', i) as string);
					result = await springEdgeRequest.call(this, 'status/message', { [by]: value }, i);
				} else if (resource === 'sms' && operation === 'getGroupStatus') {
					const gid = this.getNodeParameter('groupId', i) as string;
					result = await springEdgeRequest.call(this, 'status/group', { messagegid: gid }, i);
				} else if (resource === 'account' && operation === 'getBalance') {
					result = await springEdgeRequest.call(this, 'status/credit', {}, i);
				} else if (resource === 'sender' && operation === 'listHeaders') {
					const res = (await springEdgeRequest.call(this, 'web/get_headers', {}, i)) as IDataObject;
					result = (res.headers ?? []) as IDataObject[];
				} else if (resource === 'template' && operation === 'listTemplates') {
					const sender = this.getNodeParameter('sender', i) as string;
					const res = (await springEdgeRequest.call(
						this,
						'web/get_templates',
						{ sender },
						i,
					)) as IDataObject;
					result = ((res.templates ?? []) as IDataObject[]).map((t) => ({
						header_name: res.header_name,
						template_text: t.template_text,
						variables: String(t.template_text ?? '').split('{#var#}').length - 1,
					}));
				} else if (resource === 'template' && operation === 'fill') {
					const template = this.getNodeParameter('templateText', i) as string;
					const coll = this.getNodeParameter('values', i, {}) as {
						value?: Array<{ value: string }>;
					};
					const values = (coll.value ?? []).map((v) => String(v.value));
					try {
						result = { message: fillTemplate(template, values) };
					} catch (e) {
						throw new NodeOperationError(this.getNode(), (e as Error).message, { itemIndex: i });
					}
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Unsupported operation ${operation} for ${resource}`,
						{ itemIndex: i },
					);
				}

				const list = Array.isArray(result) ? result : [result];
				for (const json of list) returnData.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (isWhatsAppError(error)) {
					if (this.continueOnFail()) {
						returnData.push({ json: whatsappErrorItem(error), pairedItem: { item: i } });
						continue;
					}
					throw toNodeError(this, error, i);
				}
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				const nodeError =
					error instanceof NodeApiError || error instanceof NodeOperationError
						? error
						: new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				throw nodeError;
			}
		}

		return [returnData];
	}
}
