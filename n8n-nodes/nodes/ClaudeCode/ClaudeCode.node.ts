import {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';

import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * Runs one turn of a Claude Code conversation (`claude -p`) on the user's Claude
 * subscription and, optionally, streams the answer into a Telegram message.
 *
 * - Sessions: the first turn starts a session with a known ID, later turns resume
 *   it, so Claude keeps the whole conversation (including images it has read).
 * - The CLI runs lean: no settings files, no MCP servers, no tools except Read
 *   for the directories you allow. That keeps overhead at ~1k tokens per call.
 * - Images: put file paths in the prompt and allow their directory; Claude reads
 *   and scales them itself.
 */

const TG_MESSAGE_LIMIT = 3900; // Telegram's hard limit is 4096

export class ClaudeCode implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Claude Code',
		name: 'claudeCode',
		icon: 'file:claudeCode.svg',
		group: ['transform'],
		version: 1,
		description: 'One turn of a Claude Code conversation on your Claude subscription, optionally streamed to Telegram',
		subtitle: '={{ $parameter["session"] + " · " + $parameter["model"] }}',
		defaults: { name: 'Claude Code' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{ name: 'claudeCodeApi', required: true },
			{
				name: 'telegramApi',
				required: true,
				displayOptions: { show: { streamToTelegram: [true] } },
			},
		],
		properties: [
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				required: true,
				description: 'The user message for this turn',
			},
			{
				displayName: 'Session',
				name: 'session',
				type: 'options',
				options: [
					{ name: 'Start New', value: 'new', description: 'Start a conversation; later turns can resume it' },
					{ name: 'Resume', value: 'resume', description: 'Continue an existing conversation' },
					{ name: 'One-Off', value: 'none', description: 'Single call, nothing is kept' },
				],
				default: 'new',
			},
			{
				displayName: 'Session ID',
				name: 'sessionId',
				type: 'string',
				default: '',
				displayOptions: { show: { session: ['new', 'resume'] } },
				description: 'UUID of the conversation. When starting a new one, leave empty to generate it.',
			},
			{
				displayName: 'System Prompt',
				name: 'systemPrompt',
				type: 'string',
				typeOptions: { rows: 6 },
				default: '',
				displayOptions: { show: { session: ['new', 'none'] } },
				description: 'Replaces Claude Code\'s own system prompt. A resumed session keeps the one it started with.',
			},
			{
				displayName: 'Model',
				name: 'model',
				type: 'string',
				default: 'sonnet',
				description: 'sonnet, opus, haiku, or a full model ID',
			},
			{
				displayName: 'Effort',
				name: 'effort',
				type: 'options',
				options: [
					{ name: 'Default', value: '' },
					{ name: 'Low', value: 'low' },
					{ name: 'Medium', value: 'medium' },
					{ name: 'High', value: 'high' },
					{ name: 'Extra High', value: 'xhigh' },
					{ name: 'Max', value: 'max' },
				],
				default: '',
			},
			{
				displayName: 'Readable Directories',
				name: 'readableDirectories',
				type: 'string',
				default: '',
				placeholder: '/notes, /tmp/szz',
				description:
					'Comma-separated directories Claude may read (images, notes). Empty = no tools at all.',
			},
			{
				displayName: 'JSON Schema',
				name: 'jsonSchema',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				description: 'Optional. When set, the answer is validated against it and returned as "structured".',
			},
			{
				displayName: 'Stream to Telegram',
				name: 'streamToTelegram',
				type: 'boolean',
				default: false,
				description: 'Whether to show the answer in a Telegram message while it is being written',
			},
			{
				displayName: 'Chat ID',
				name: 'chatId',
				type: 'string',
				default: '',
				displayOptions: { show: { streamToTelegram: [true] } },
			},
			{
				displayName: 'Hide From Marker',
				name: 'hideFromMarker',
				type: 'string',
				default: '',
				displayOptions: { show: { streamToTelegram: [true] } },
				description: 'Text from a line starting with this marker onward is never shown in Telegram (e.g. VERDICT)',
			},
			{
				displayName: 'Timeout (Seconds)',
				name: 'timeoutSeconds',
				type: 'number',
				default: 600,
			},
			{
				displayName: 'Working Directory',
				name: 'workingDirectory',
				type: 'string',
				default: '',
				description:
					'Where the CLI runs. Sessions are stored per directory, so every turn of a conversation must use the same one. Empty = <tmp>/claude-code-n8n.',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const results: INodeExecutionData[] = [];
		const credentials = (await this.getCredentials('claudeCodeApi')) as { token?: string };

		for (let i = 0; i < items.length; i++) {
			const param = <T>(name: string, fallback?: T) => this.getNodeParameter(name, i, fallback) as T;
			const session = param<string>('session');
			const sessionId =
				session === 'none' ? '' : param<string>('sessionId', '').trim() || (session === 'new' ? randomUUID() : '');
			if (session === 'resume' && !sessionId) {
				throw new NodeOperationError(this.getNode(), 'Session ID is required to resume', { itemIndex: i });
			}

			const workDir = param<string>('workingDirectory', '').trim() || join(tmpdir(), 'claude-code-n8n');
			mkdirSync(workDir, { recursive: true });

			const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
			args.push('--setting-sources', '', '--strict-mcp-config');
			args.push('--model', param<string>('model', 'sonnet'));
			const effort = param<string>('effort', '');
			if (effort) args.push('--effort', effort);

			const dirs = param<string>('readableDirectories', '')
				.split(',')
				.map((d) => d.trim())
				.filter(Boolean);
			if (dirs.length) args.push('--tools', 'Read', '--allowedTools', 'Read', '--add-dir', ...dirs);
			else args.push('--tools', '');

			const jsonSchema = param<string>('jsonSchema', '').trim();
			if (jsonSchema) args.push('--json-schema', jsonSchema);

			// The system prompt can be long (a whole topic document), so it goes through a file.
			let systemPromptFile = '';
			const systemPrompt = session === 'resume' ? '' : param<string>('systemPrompt', '');
			if (systemPrompt) {
				systemPromptFile = join(workDir, `system-${randomUUID()}.md`);
				writeFileSync(systemPromptFile, systemPrompt);
				args.push('--system-prompt-file', systemPromptFile);
			}

			if (session === 'new') args.push('--session-id', sessionId);
			else if (session === 'resume') args.push('--resume', sessionId);
			else args.push('--no-session-persistence');

			const telegram = param<boolean>('streamToTelegram', false)
				? await TelegramStream.create(this, param<string>('chatId', ''), param<string>('hideFromMarker', ''))
				: null;

			const env = { ...process.env };
			if (credentials.token) env.CLAUDE_CODE_OAUTH_TOKEN = credentials.token;

			try {
				const result = await runClaude({
					args,
					prompt: param<string>('prompt'),
					cwd: workDir,
					env,
					timeoutMs: param<number>('timeoutSeconds', 600) * 1000,
					onText: (text) => telegram?.update(text),
				});
				if (result.isError) {
					throw new NodeOperationError(this.getNode(), `Claude Code: ${result.text || 'error'}`, { itemIndex: i });
				}
				const sent = telegram ? await telegram.finish(result.text) : [];
				results.push({
					json: {
						text: result.text,
						displayedText: telegram ? telegram.displayed(result.text) : result.text,
						structured: result.structured,
						sessionId: result.sessionId || sessionId,
						usage: result.usage,
						durationMs: result.durationMs,
						sentMessageIds: sent,
						lastMessageId: sent.length ? sent[sent.length - 1] : null,
					},
					pairedItem: { item: i },
				});
			} finally {
				if (systemPromptFile) rmSync(systemPromptFile, { force: true });
			}
		}
		return [results];
	}
}

interface ClaudeResult {
	text: string;
	structured: IDataObject | null;
	sessionId: string;
	isError: boolean;
	usage: IDataObject;
	durationMs: number;
}

/** Spawns the CLI, feeds the prompt on stdin and follows the stream-json events. */
function runClaude(opts: {
	args: string[];
	prompt: string;
	cwd: string;
	env: NodeJS.ProcessEnv;
	timeoutMs: number;
	onText: (textSoFar: string) => void;
}): Promise<ClaudeResult> {
	return new Promise((resolve, reject) => {
		const child = spawn('claude', opts.args, { cwd: opts.cwd, env: opts.env });
		const timer = setTimeout(() => child.kill('SIGTERM'), opts.timeoutMs);
		let buffer = '';
		let stderr = '';
		let messageText = ''; // text of the assistant message currently being written
		let final: ClaudeResult | null = null;

		const handle = (event: any) => {
			if (event.type === 'stream_event') {
				const e = event.event;
				// Each assistant message starts fresh: text written before a tool call
				// ("let me look at the diagram") is replaced by the final answer.
				if (e?.type === 'message_start') messageText = '';
				if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
					messageText += e.delta.text;
					opts.onText(messageText);
				}
			} else if (event.type === 'result') {
				final = {
					text: typeof event.result === 'string' ? event.result : '',
					structured: event.structured_output ?? null,
					sessionId: event.session_id ?? '',
					isError: Boolean(event.is_error),
					usage: event.usage ?? {},
					durationMs: event.duration_ms ?? 0,
				};
			}
		};

		child.stdout.on('data', (chunk: Buffer) => {
			buffer += chunk.toString();
			let nl: number;
			while ((nl = buffer.indexOf('\n')) !== -1) {
				const line = buffer.slice(0, nl).trim();
				buffer = buffer.slice(nl + 1);
				if (!line) continue;
				try {
					handle(JSON.parse(line));
				} catch {
					// not JSON (a CLI warning) - ignore
				}
			}
		});
		child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
		child.on('error', (err) => {
			clearTimeout(timer);
			reject(new Error(`Could not start the claude CLI: ${err.message}`));
		});
		child.on('close', (code) => {
			clearTimeout(timer);
			if (final) resolve(final);
			else reject(new Error(`claude exited with code ${code}: ${stderr.trim().slice(-500) || 'no result'}`));
		});
		child.stdin.end(opts.prompt);
	});
}

/** Shows a growing answer in Telegram by editing one message (or several, past the size limit). */
class TelegramStream {
	private messageIds: number[] = [];
	private currentId: number | null = null;
	private windowStart = 0;
	private lastBody = '';
	private lastEditAt = 0;
	private pending: Promise<unknown> = Promise.resolve();

	private constructor(
		private readonly base: string,
		private readonly chatId: string,
		private readonly marker: string,
	) {}

	static async create(ctx: IExecuteFunctions, chatId: string, marker: string) {
		if (!chatId) throw new NodeOperationError(ctx.getNode(), 'Chat ID is empty');
		const cred = (await ctx.getCredentials('telegramApi')) as { accessToken: string; baseUrl?: string };
		const base = `${(cred.baseUrl || 'https://api.telegram.org').replace(/\/$/, '')}/bot${cred.accessToken}`;
		return new TelegramStream(base, chatId, marker);
	}

	/** Text that may be shown: everything before the marker line; a half-written marker is held back. */
	displayed(text: string): string {
		if (!this.marker) return text.trimEnd();
		const at = text.search(new RegExp(`\\n\\s*\\**${this.marker}`));
		let shown = at === -1 ? text : text.slice(0, at);
		if (at === -1) {
			for (let k = this.marker.length; k > 0; k--) {
				if (shown.endsWith('\n' + this.marker.slice(0, k))) {
					shown = shown.slice(0, shown.length - k - 1);
					break;
				}
			}
		}
		return shown.trimEnd();
	}

	update(text: string): void {
		if (Date.now() - this.lastEditAt < 700) return;
		this.lastEditAt = Date.now();
		this.pending = this.pending.then(() => this.render(text));
	}

	async finish(text: string): Promise<number[]> {
		await this.pending;
		await this.render(text);
		return this.messageIds;
	}

	private async render(text: string): Promise<void> {
		const shown = this.displayed(text);
		let body = shown.slice(this.windowStart).trimStart();
		if (!body) return;
		// Past the size limit: close this message at a line break and continue in a new one.
		while (body.length > TG_MESSAGE_LIMIT) {
			const lineBreak = body.lastIndexOf('\n', TG_MESSAGE_LIMIT);
			const cut = lineBreak > 200 ? lineBreak : TG_MESSAGE_LIMIT;
			await this.upsert(body.slice(0, cut).trimEnd());
			this.windowStart += shown.slice(this.windowStart).length - body.length + cut;
			this.currentId = null;
			this.lastBody = '';
			body = shown.slice(this.windowStart).trimStart();
		}
		if (body === this.lastBody) return;
		await this.upsert(body);
		this.lastBody = body;
	}

	private async upsert(markdown: string): Promise<void> {
		const target = this.currentId === null ? { method: 'sendMessage' } : { method: 'editMessageText', message_id: this.currentId };
		const { method, ...ids } = target;
		const base = { chat_id: this.chatId, ...ids };
		let result = await this.call(method, { ...base, text: markdownToTelegramHtml(markdown), parse_mode: 'HTML' });
		if (result === 'PARSE_ERROR') result = await this.call(method, { ...base, text: markdown });
		if (this.currentId === null && result && typeof result === 'object') {
			this.currentId = (result as { message_id: number }).message_id;
			this.messageIds.push(this.currentId);
		}
	}

	private async call(method: string, body: Record<string, unknown>): Promise<unknown> {
		for (let attempt = 0; attempt < 3; attempt++) {
			const res = await fetch(`${this.base}/${method}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
			});
			const data: any = await res.json().catch(() => ({}));
			if (data.ok) return data.result;
			if (res.status === 429) {
				await new Promise((r) => setTimeout(r, (data.parameters?.retry_after ?? 3) * 1000));
				continue;
			}
			if (/not modified/i.test(data.description ?? '')) return null;
			if (/can't parse entities/i.test(data.description ?? '')) return 'PARSE_ERROR';
			return null;
		}
		return null;
	}
}

function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Inline Markdown → Telegram HTML. Only complete pairs convert, so a half-streamed **bold stays literal. */
function inlineToHtml(s: string): string {
	return s
		.split(/(`[^`\n]+`)/g)
		.map((part) => {
			if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return `<code>${part.slice(1, -1)}</code>`;
			return part
				.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
				.replace(/\*\*([^*\n](?:[^*\n]*[^*\n\s])?)\*\*/g, '<b>$1</b>')
				.replace(/(^|[\s(])\*([^*\n\s](?:[^*\n]*[^*\n\s])?)\*(?=$|[\s.,!?;:)])/g, '$1<i>$2</i>')
				.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
		})
		.join('');
}

/** Markdown → Telegram HTML: headings become bold, fenced code becomes <pre>. */
export function markdownToTelegramHtml(markdown: string): string {
	const out: string[] = [];
	let inCode = false;
	for (const line of escapeHtml(markdown).split('\n')) {
		if (line.trimStart().startsWith('```')) {
			out.push(inCode ? '</pre>' : '<pre>');
			inCode = !inCode;
		} else if (inCode) {
			out.push(line);
		} else {
			const heading = line.match(/^#{1,6}\s+(.*)$/);
			out.push(heading ? `<b>${inlineToHtml(heading[1])}</b>` : inlineToHtml(line));
		}
	}
	if (inCode) out.push('</pre>');
	return out.join('\n');
}
