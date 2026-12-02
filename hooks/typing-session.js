// Stops TelegramTypingSession keepalives when their workflow execution ends
// (success or error). Registered via EXTERNAL_HOOK_FILES in compose.yml; the
// registry lives on globalThis, shared with the custom node in the main process.
module.exports = {
	workflow: {
		postExecute: [
			async function (_fullRunData, _workflowData, executionId) {
				const registry = globalThis.__telegramTypingSessions;
				const session = registry && registry.get(executionId);
				if (session) {
					session.stop();
					console.log(`typing-session hook: stopped keepalive for execution ${executionId}`);
				}
			},
		],
	},
};
