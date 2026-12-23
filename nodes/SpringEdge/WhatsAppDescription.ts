import type { INodeProperties } from 'n8n-workflow';

// WhatsApp resources of the Spring Edge node. Every field names its resource in displayOptions,
// because the SMS resources use some of the same operation values (getStatus, listTemplates).

const MESSAGE = ['whatsappMessage'];
const ACCOUNT = ['whatsappAccount'];
const WHATSAPP = [...MESSAGE, ...ACCOUNT];
const SENDS = ['sendTemplate', 'sendText', 'sendMedia'];

const idempotencyKey: INodeProperties = {
	displayName: 'Idempotency Key',
	name: 'idempotencyKey',
	type: 'string',
	default: '',
	description:
		'Same key = same message: a retry is never sent or charged twice. Default: this execution and item.',
};

const reference: INodeProperties = {
	displayName: 'Reference',
	name: 'reference',
	type: 'string',
	default: '',
	description:
		'Your own reference (up to 512 characters); it comes back in delivery updates and Get Status',
};

export const whatsappOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: MESSAGE } },
		options: [
			{
				name: 'Get Status',
				value: 'getStatus',
				action: 'Get the status of a whatsapp message',
				description: 'Sent, delivered, read or failed',
			},
			{
				name: 'Send Media',
				value: 'sendMedia',
				action: 'Send a whatsapp file',
				description:
					"Photo, document, video or audio; only within 24 hours of the customer's last message",
			},
			{
				name: 'Send Template',
				value: 'sendTemplate',
				action: 'Send a whatsapp template',
				description: 'Any time, also to people who never wrote to you',
			},
			{
				name: 'Send Text',
				value: 'sendText',
				action: 'Send a whatsapp text',
				description: "Only within 24 hours of the customer's last message",
			},
		],
		default: 'sendTemplate',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ACCOUNT } },
		options: [
			{
				name: 'List Numbers',
				value: 'listNumbers',
				action: 'List whatsapp numbers',
				description: 'Your WhatsApp numbers and their quality rating',
			},
			{
				name: 'List Templates',
				value: 'listTemplates',
				action: 'List approved whatsapp templates',
			},
		],
		default: 'listTemplates',
	},
];

export const whatsappFields: INodeProperties[] = [
	{
		displayName: 'Phone Number ID',
		name: 'phoneNumberId',
		type: 'string',
		required: true,
		default: '',
		description: 'From the SpringEdge panel: WhatsApp > Connections',
		displayOptions: { show: { resource: WHATSAPP } },
	},
	{
		displayName: 'WABA ID',
		name: 'wabaId',
		type: 'string',
		required: true,
		default: '',
		description: 'WhatsApp Business Account ID, from the SpringEdge panel: WhatsApp > Connections',
		displayOptions: { show: { resource: WHATSAPP } },
	},
	{
		displayName: 'To',
		name: 'to',
		type: 'string',
		required: true,
		default: '',
		placeholder: '919876543210',
		description:
			'Number with country code. Ten digits are read as Indian; other countries start with +.',
		displayOptions: { show: { resource: MESSAGE, operation: SENDS } },
	},

	// Send Template
	{
		displayName: 'Template Name or ID',
		name: 'template',
		type: 'options',
		typeOptions: {
			loadOptionsMethod: 'getWhatsAppTemplates',
			loadOptionsDependsOn: ['phoneNumberId', 'wabaId'],
		},
		required: true,
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		hint: 'With an expression, give "name|language", e.g. order_update|en',
		displayOptions: { show: { resource: MESSAGE, operation: ['sendTemplate'] } },
	},
	{
		displayName: 'Body Values',
		name: 'bodyValues',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true, sortable: true },
		default: {},
		placeholder: 'Add Value',
		description:
			'One value per template variable, in order ({{1}}, {{2}}...). For named variables fill Name too.',
		displayOptions: { show: { resource: MESSAGE, operation: ['sendTemplate'] } },
		options: [
			{
				displayName: 'Value',
				name: 'value',
				values: [
					{
						displayName: 'Name',
						name: 'name',
						type: 'string',
						default: '',
						description: 'Only for named variables, e.g. first_name',
					},
					{ displayName: 'Text', name: 'text', type: 'string', default: '' },
				],
			},
		],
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
		displayOptions: { show: { resource: MESSAGE, operation: ['sendTemplate'] } },
		options: [
			{
				displayName: 'Value',
				name: 'value',
				values: [{ displayName: 'Text', name: 'text', type: 'string', default: '' }],
			},
		],
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: MESSAGE, operation: ['sendTemplate'] } },
		options: [
			{
				displayName: 'Header',
				name: 'header',
				type: 'string',
				default: '',
				description:
					'Only for templates with a header: the text for a text header with a variable, or a public https:// link (or uploaded file ID) for an image, video or PDF header',
			},
			{
				displayName: 'Header File Name',
				name: 'headerFilename',
				type: 'string',
				default: '',
				placeholder: 'Invoice 1042.pdf',
				description: 'File name shown for a PDF (document) header',
			},
			idempotencyKey,
			reference,
		],
	},

	// Send Text
	{
		displayName: 'Text',
		name: 'text',
		type: 'string',
		typeOptions: { rows: 3 },
		required: true,
		default: '',
		displayOptions: { show: { resource: MESSAGE, operation: ['sendText'] } },
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: MESSAGE, operation: ['sendText'] } },
		options: [idempotencyKey, reference],
	},

	// Send Media
	{
		displayName: 'Media Type',
		name: 'mediaType',
		type: 'options',
		required: true,
		options: [
			{ name: 'Audio', value: 'audio' },
			{ name: 'Document', value: 'document' },
			{ name: 'Image', value: 'image' },
			{ name: 'Video', value: 'video' },
		],
		default: 'document',
		displayOptions: { show: { resource: MESSAGE, operation: ['sendMedia'] } },
	},
	{
		displayName: 'Link',
		name: 'mediaLink',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'https://example.com/invoice.pdf',
		description: 'Public https:// link to the file',
		displayOptions: { show: { resource: MESSAGE, operation: ['sendMedia'] } },
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: MESSAGE, operation: ['sendMedia'] } },
		options: [
			{
				displayName: 'Caption',
				name: 'caption',
				type: 'string',
				default: '',
				description: 'For a document, image or video (audio has no caption)',
			},
			{
				displayName: 'File Name',
				name: 'filename',
				type: 'string',
				default: '',
				description: 'Only for a document',
			},
			idempotencyKey,
			reference,
		],
	},

	// Get Status
	{
		displayName: 'Message ID',
		name: 'messageId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'wamid.HBgM...',
		displayOptions: { show: { resource: MESSAGE, operation: ['getStatus'] } },
	},
];
