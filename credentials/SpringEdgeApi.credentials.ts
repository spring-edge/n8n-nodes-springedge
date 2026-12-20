import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class SpringEdgeApi implements ICredentialType {
	name = 'springEdgeApi';

	displayName = 'Spring Edge API';

	icon: Icon = { light: 'file:../icons/springedge.svg', dark: 'file:../icons/springedge.dark.svg' };

	documentationUrl = 'https://github.com/aditya-springedge/n8n-nodes-springedge#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'API key from the Spring Edge panel',
		},
		{
			// Not shown in the UI. Empty = the real SpringEdge WhatsApp API; set only for tests against a mock server.
			displayName: 'WhatsApp Base URL',
			name: 'whatsappBaseUrl',
			type: 'hidden',
			default: '',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			body: {
				apikey: '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://web.springedge.com/api',
			url: '/status/credit',
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: { format: 'json' },
		},
		rules: [
			{
				type: 'responseSuccessBody',
				properties: {
					key: 'error',
					value: 'Invalid Credentials or Inactive Account',
					message: 'Invalid API key, inactive account, or zero balance',
				},
			},
			{
				type: 'responseSuccessBody',
				properties: {
					key: 'error',
					value: 'Invalid API Key',
					message: 'Invalid API key',
				},
			},
		],
	};
}
