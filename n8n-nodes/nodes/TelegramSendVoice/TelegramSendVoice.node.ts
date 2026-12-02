import {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';

/**
 * Telegram sendVoice with the token loaded from the telegramApi credential.
 * The official Telegram node only supports sendAudio (music player card,
 * MP3/M4A) - the voice-bubble waveform requires sendVoice with OGG/Opus.
 * A plain HTTP Request node would leak the bot token into workflow exports.
 */
export class TelegramSendVoice implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Telegram Send Voice',
		name: 'telegramSendVoice',
		icon: 'file:telegramSendVoice.svg',
		group: ['output'],
		version: 1,
		description: 'Send a binary audio file as a Telegram voice message (waveform bubble)',
		subtitle: 'sendVoice',
		defaults: { name: 'Telegram Send Voice' },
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
				displayName: 'Input Binary Field',
				name: 'binaryProperty',
				type: 'string',
				default: 'data',
				description: 'Name of the binary property containing the audio (OGG/Opus or MP3)',
			},
			{
				displayName: 'Reply To Message ID',
				name: 'replyToMessageId',
				type: 'string',
				default: '',
				description: 'Optional message ID the voice message should reply to',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const tgCred = (await this.getCredentials('telegramApi')) as {
			accessToken: string;
			baseUrl?: string;
		};
		const base = `${(tgCred.baseUrl || 'https://api.telegram.org').replace(/\/$/, '')}/bot${tgCred.accessToken}`;

		const out: INodeExecutionData[] = [];
		const items = this.getInputData();
		for (let i = 0; i < items.length; i++) {
			const chatId = this.getNodeParameter('chatId', i) as string;
			const binaryProperty = this.getNodeParameter('binaryProperty', i) as string;
			const replyTo = (this.getNodeParameter('replyToMessageId', i, '') as string).trim();

			const binary = this.helpers.assertBinaryData(i, binaryProperty);
			const buffer = await this.helpers.getBinaryDataBuffer(i, binaryProperty);

			const form = new FormData();
			form.append('chat_id', chatId);
			if (replyTo) form.append('reply_parameters', JSON.stringify({ message_id: Number(replyTo) }));
			form.append(
				'voice',
				new Blob([new Uint8Array(buffer)], { type: binary.mimeType || 'audio/ogg' }),
				binary.fileName || 'voice.ogg',
			);

			const res = await fetch(`${base}/sendVoice`, { method: 'POST', body: form });
			const data: any = await res.json().catch(() => ({}));
			if (!res.ok || !data.ok) {
				throw new NodeOperationError(
					this.getNode(),
					`Telegram sendVoice failed (${res.status}): ${JSON.stringify(data).slice(0, 300)}`,
				);
			}
			out.push({
				json: { ...items[i].json, sentMessageId: data.result?.message_id },
				pairedItem: { item: i },
			});
		}
		return [out];
	}
}
