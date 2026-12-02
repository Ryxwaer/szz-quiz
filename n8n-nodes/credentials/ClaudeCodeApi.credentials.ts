import { ICredentialType, INodeProperties } from 'n8n-workflow';

/**
 * Claude subscription token for the Claude Code CLI.
 * Create it once with `claude setup-token` (on any machine with Claude Code, or
 * `docker exec -it szz claude setup-token`). The Claude Code node passes it to the
 * spawned CLI as CLAUDE_CODE_OAUTH_TOKEN; it is never written to disk.
 */
export class ClaudeCodeApi implements ICredentialType {
	name = 'claudeCodeApi';
	displayName = 'Claude Code (Subscription)';
	documentationUrl = 'https://code.claude.com/docs/en/authentication';
	properties: INodeProperties[] = [
		{
			displayName: 'OAuth Token',
			name: 'token',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Output of `claude setup-token`. Leave empty to use the login already stored on this machine (development only).',
		},
	];
}
