import {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeConnectionTypes,
	NodeOperationError,
	OperationalError,
} from 'n8n-workflow';

import { spawn } from 'child_process';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

async function edgeSynthesizeMp3(voice: string, text: string): Promise<Buffer> {
	const tts = new MsEdgeTTS();
	await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
	const { audioStream } = await tts.toStream(text);
	const chunks: Buffer[] = [];
	for await (const c of audioStream) chunks.push(c as Buffer);
	const mp3 = Buffer.concat(chunks);
	if (!mp3.length) throw new OperationalError('Edge TTS returned empty audio');
	return mp3;
}

/**
 * Transcode MP3 to OGG/Opus so Telegram renders a proper voice waveform.
 * Uses ffmpeg from PATH (installed in the image).
 */
function mp3ToOggOpus(ffmpegPath: string, mp3: Buffer): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		// 40k VBR voip keeps ~3.5 min of speech under 1 MB - Telegram only
		// generates voice waveforms server-side for files below 1 MB.
		const ff = spawn(ffmpegPath, [
			'-i',
			'pipe:0',
			'-c:a',
			'libopus',
			'-b:a',
			'40k',
			'-vbr',
			'on',
			'-compression_level',
			'10',
			'-frame_duration',
			'60',
			'-application',
			'voip',
			'-ac',
			'1',
			'-f',
			'ogg',
			'pipe:1',
		]);
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		ff.stdout.on('data', (d) => out.push(d));
		ff.stderr.on('data', (d) => err.push(d));
		ff.on('error', reject);
		ff.on('close', (code) => {
			if (code === 0 && out.length) resolve(Buffer.concat(out));
			else reject(new Error(`ffmpeg exit ${code}: ${Buffer.concat(err).toString().slice(-300)}`));
		});
		ff.stdin.write(mp3);
		ff.stdin.end();
	});
}

export class EdgeTts implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Edge TTS',
		name: 'edgeTts',
		icon: 'file:edgeTts.svg',
		group: ['transform'],
		version: 1,
		description:
			'Text-to-speech via Microsoft Edge Neural TTS (free websocket endpoint), output as OGG/Opus voice (ffmpeg) with MP3 fallback',
		subtitle: 'text to voice (OGG/Opus)',
		defaults: { name: 'Edge TTS' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		properties: [
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				default: '',
				required: true,
				typeOptions: { rows: 4 },
			},
			{
				displayName: 'Voice',
				name: 'voice',
				type: 'string',
				default: 'sk-SK-LukasNeural',
			},
			{
				displayName: 'Ffmpeg Path',
				name: 'ffmpegPath',
				type: 'string',
				default: 'ffmpeg',
				description:
					'Static ffmpeg binary used to transcode to OGG/Opus. If missing, the node falls back to sending MP3 (Telegram may show a flat waveform).',
			},
			{
				displayName: 'Binary Property',
				name: 'binaryProperty',
				type: 'string',
				default: 'data',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const text = (this.getNodeParameter('text', 0) as string).trim();
		const voice = ((this.getNodeParameter('voice', 0) as string) || 'sk-SK-LukasNeural').trim();
		const ffmpegPath = ((this.getNodeParameter('ffmpegPath', 0) as string) || '').trim();
		const binaryProperty = (this.getNodeParameter('binaryProperty', 0) as string) || 'data';
		if (!text) throw new NodeOperationError(this.getNode(), 'Text is empty');

		const inputJson = this.getInputData()[0]?.json ?? {};

		const mp3 = await edgeSynthesizeMp3(voice, text);

		let audio = mp3;
		let format: 'ogg' | 'mp3' = 'mp3';
		if (ffmpegPath) {
			try {
				audio = await mp3ToOggOpus(ffmpegPath, mp3);
				format = 'ogg';
			} catch (e: any) {
				this.logger?.warn(
					`EdgeTts: opus transcode failed, sending mp3 (${String(e?.message ?? e).slice(0, 200)})`,
				);
			}
		}

		const binary = await this.helpers.prepareBinaryData(
			audio,
			format === 'ogg' ? 'voice.ogg' : 'voice.mp3',
			format === 'ogg' ? 'audio/ogg' : 'audio/mpeg',
		);

		return [
			[
				{
					json: {
						...inputJson,
						ttsProvider: 'edge',
						ttsVoice: voice,
						ttsFormat: format,
						audioBytes: audio.length,
					},
					binary: { [binaryProperty]: binary },
					pairedItem: { item: 0 },
				},
			],
		];
	}
}
