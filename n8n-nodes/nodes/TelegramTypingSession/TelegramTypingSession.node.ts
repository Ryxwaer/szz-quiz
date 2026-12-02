import {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';

/**
 * Starts a Telegram chat-action keepalive (typing / recording indicator) that
 * outlives this node and runs until the workflow execution finishes. Custom
 * nodes run in the n8n main process, so the interval survives the node's
 * return; the workflow.postExecute external hook (files/hooks/typing-session.js)
 * stops it by execution ID. A configurable max duration acts as a safety cap.
 */

interface TypingSession {
	stop: () => void;
}

const REGISTRY_KEY = '__telegramTypingSessions';

function sessionRegistry(): Map<string, TypingSession> {
	const g = globalThis as Record<string, unknown>;
	if (!g[REGISTRY_KEY]) g[REGISTRY_KEY] = new Map<string, TypingSession>();
	return g[REGISTRY_KEY] as Map<string, TypingSession>;
}

export class TelegramTypingSession implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Telegram Typing Session',
		name: 'telegramTypingSession',
		icon: 'file:telegramTypingSession.svg',
		group: ['output'],
		version: 1,
		description:
			'Keep a Telegram chat action (typing/recording) visible for the whole workflow execution',
		subtitle: '={{ $parameter["action"] }}',
		defaults: { name: 'Telegram Typing Session' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'telegramApi', required: true }],
		properties: [
			{
				displayName: 'Chat ID',
				name: 'chatId',
				type: 'string',
				default: '={{ $json.chatId }}',
				required: true,
			},
			{
				displayName: 'Action',
				name: 'action',
				type: 'options',
				options: [
					{ name: 'Typing', value: 'typing' },
					{ name: 'Recording Voice', value: 'record_voice' },
				],
				default: 'typing',
			},
			{
				displayName: 'Max Duration (Seconds)',
				name: 'maxDurationSeconds',
				type: 'number',
				default: 300,
				description:
					'Safety cap: the indicator stops after this time even if the execution is still running',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const chatId = this.getNodeParameter('chatId', 0) as string;
		const action = this.getNodeParameter('action', 0) as string;
		const maxDurationSeconds = this.getNodeParameter('maxDurationSeconds', 0) as number;
		if (!chatId) throw new NodeOperationError(this.getNode(), 'Chat ID is empty');

		const tgCred = (await this.getCredentials('telegramApi')) as {
			accessToken: string;
			baseUrl?: string;
		};
		const base = `${(tgCred.baseUrl || 'https://api.telegram.org').replace(/\/$/, '')}/bot${tgCred.accessToken}`;

		const sendAction = () => {
			fetch(`${base}/sendChatAction`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ chat_id: chatId, action }),
			}).catch((e: unknown) => console.warn(`TelegramTypingSession sendChatAction failed: ${e}`));
		};

		const executionId = this.getExecutionId();
		const registry = sessionRegistry();
		registry.get(executionId)?.stop();

		sendAction();
		// one sendChatAction lasts ~5s, refresh just before it expires
		const interval = setInterval(sendAction, 4500);
		interval.unref?.();
		const stop = () => {
			clearInterval(interval);
			clearTimeout(cap);
			registry.delete(executionId);
		};
		const cap = setTimeout(stop, maxDurationSeconds * 1000);
		cap.unref?.();
		registry.set(executionId, { stop });

		return [items];
	}
}
