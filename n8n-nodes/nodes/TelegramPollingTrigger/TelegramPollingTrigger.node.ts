import {
	INodeType,
	INodeTypeDescription,
	ITriggerFunctions,
	ITriggerResponse,
	NodeConnectionTypes,
} from 'n8n-workflow';

/**
 * Receives Telegram updates by long polling (getUpdates) instead of a webhook,
 * so the bot works on a laptop or home server without a public URL or tunnel.
 * Emits each update unchanged, the same shape as n8n's Telegram Trigger.
 *
 * Telegram allows only one consumer per bot: while the workflow is published,
 * "Execute step" on this node would compete with it, so test with the workflow
 * unpublished.
 */
export class TelegramPollingTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Telegram Polling Trigger',
		name: 'telegramPollingTrigger',
		icon: 'file:telegramPollingTrigger.svg',
		group: ['trigger'],
		version: 1,
		description: 'Starts the workflow on Telegram updates, using long polling (no public URL needed)',
		subtitle: '={{ $parameter["updates"].join(", ") }}',
		defaults: { name: 'Telegram Polling Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'telegramApi', required: true }],
		properties: [
			{
				displayName: 'Updates',
				name: 'updates',
				type: 'multiOptions',
				options: [
					{ name: 'Message', value: 'message' },
					{ name: 'Callback Query (Button Press)', value: 'callback_query' },
					{ name: 'Edited Message', value: 'edited_message' },
				],
				default: ['message', 'callback_query'],
			},
		],
	};

	async trigger(this: ITriggerFunctions): Promise<ITriggerResponse> {
		const cred = (await this.getCredentials('telegramApi')) as { accessToken: string; baseUrl?: string };
		const base = `${(cred.baseUrl || 'https://api.telegram.org').replace(/\/$/, '')}/bot${cred.accessToken}`;
		const updates = this.getNodeParameter('updates', []) as string[];

		let running = true;
		let offset = 0;
		let controller = new AbortController();

		const getUpdates = async (timeoutSeconds: number): Promise<any[]> => {
			const params = new URLSearchParams({
				offset: String(offset),
				timeout: String(timeoutSeconds),
				allowed_updates: JSON.stringify(updates),
			});
			const res = await fetch(`${base}/getUpdates?${params}`, { signal: controller.signal });
			const data: any = await res.json();
			if (!data.ok) throw new Error(`getUpdates: ${data.description ?? res.status}`);
			return data.result ?? [];
		};

		// A webhook left over from n8n's own Telegram Trigger would block getUpdates.
		await fetch(`${base}/deleteWebhook`, { method: 'POST' });

		const emit = (update: any) => {
			offset = update.update_id + 1; // the next getUpdates call confirms it to Telegram
			this.emit([this.helpers.returnJsonArray([update])]);
		};

		const pollForever = async () => {
			while (running) {
				try {
					for (const update of await getUpdates(50)) emit(update);
				} catch (error) {
					if (!running) return;
					this.logger.warn(`Telegram polling failed, retrying in 5 s: ${(error as Error).message}`);
					await new Promise((r) => setTimeout(r, 5000));
				}
			}
		};

		if (this.getMode() === 'trigger') void pollForever();

		return {
			closeFunction: async () => {
				running = false;
				controller.abort();
			},
			// "Execute step" in the editor: wait for the next update and emit just that one.
			manualTriggerFunction: async () => {
				controller = new AbortController();
				for (let attempt = 0; attempt < 6; attempt++) {
					const [first] = await getUpdates(50);
					if (first) {
						emit(first);
						return;
					}
				}
			},
		};
	}
}
