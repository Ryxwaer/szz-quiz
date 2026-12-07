#!/usr/bin/env node
// Assembles the n8n workflow files from workflows/src/**/*.js (the Code node sources).
//   node dev/build-workflows.mjs                → workflows/*.json (defaults for the Docker image)
//   node dev/build-workflows.mjs --dev <json>   → .dev/workflows/*.json with settings and
//                                                 credential IDs overridden from <json>
// The JSON files are what students import; edit the workflow in n8n, then copy changed
// Code node sources back here (or just edit the JSON).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

// Stable IDs (derived from names), so rebuilding gives the same JSON.
let idCounter = 0;
function stableId(seed = `auto-${idCounter++}`) {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const devIndex = process.argv.indexOf('--dev');
const dev = devIndex === -1 ? null : JSON.parse(readFileSync(process.argv[devIndex + 1], 'utf8'));
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex !== -1 ? process.argv[outIndex + 1] : dev ? join(root, '.dev', 'workflows') : join(root, 'workflows');
// Notion API base URL; the dev config can point it at dev/mock-notion.mjs.
const NOTION_API = dev?.notionApiUrl ?? 'https://api.notion.com';
const NOTION_VERSION = '2026-03-11';

export const IDS = {
  quiz: 'SzzQuizMain00001',
  notes: 'SzzNotesPort0001',
  notesMarkdown: 'SzzNotesMarkdown',
  notesNotion: 'SzzNotesNotion01',
  voice: 'SzzVoiceReply001',
};

// ---------------------------------------------------------------- settings (Config node)

const CONFIG = [
  // [name, type, image default, comment shown in the sticky note]
  ['ALLOWED_CHAT_IDS', 'string', '', 'Your Telegram chat ID (the bot tells you on first message). Comma-separated.'],
  ['CATALOG_FILE', 'string', '/opt/szz/catalog/vut-fit-nisd-2026.json', 'Official topic list and wording (the committee questions are in your notes)'],
  ['READY_STATUS', 'string', 'ready', 'Status of a topic note you have prepared (any case): /quiz picks only these, /quiz 22 starts any topic'],
  ['WEIGHT_INFLUENCE', 'number', 0.5, 'How much the weight in your topic notes counts: 0 = not at all, 1 = proportional'],
  ['HISTORY_WINDOW', 'number', 3, 'How many of your last exams on a topic count: their grades weight the topic, and the examiner sees them'],
  ['RECENCY_DAYS', 'number', 3, 'A topic you just did comes back to full weight after this many days'],
  ['MODEL_EXAMINER', 'string', 'sonnet', 'sonnet / opus / haiku'],
  ['EFFORT_EXAMINER', 'string', 'medium', 'low / medium / high / xhigh / max'],
  ['MODEL_GRADER', 'string', 'opus', ''],
  ['EFFORT_GRADER', 'string', 'high', ''],
  ['VOICE_TRANSCRIPTION', 'boolean', false, 'Voice notes → text (needs a Groq credential, free tier is enough)'],
  ['VOICE_REPLIES', 'boolean', true, 'Answer voice notes with a voice note (Edge TTS, no key)'],
  ['TTS_VOICE', 'string', 'sk-SK-LukasNeural', 'Edge TTS voice'],
  ['TEMP_DIR', 'string', '/tmp/szz', 'Scratch folder Claude may read: photos you send, images of the current topic'],
  ['CLAUDE_WORKDIR', 'string', '/home/node/.n8n/claude', 'Where Claude Code runs (sessions are kept per folder)'],
  ['TIMEZONE', 'string', 'Europe/Prague', ''],
];

// ---------------------------------------------------------------- tiny workflow builder

class Workflow {
  constructor(id, name, description) {
    Object.assign(this, { id, name, description, nodes: [], connections: {} });
  }

  add(name, type, typeVersion, position, parameters = {}, extra = {}) {
    const node = { id: stableId(`${this.id}/${name}`), name, type, typeVersion, position, parameters, ...extra };
    this.nodes.push(node);
    return node;
  }

  code(name, file, position, extra = {}) {
    const jsCode = readFileSync(join(root, 'workflows', 'src', file), 'utf8');
    return this.add(name, 'n8n-nodes-base.code', 2, position, { jsCode }, extra);
  }

  note(content, position, width, height, color = 7) {
    return this.add(`Note ${this.nodes.length}`, 'n8n-nodes-base.stickyNote', 1, position, { content, width, height, color });
  }

  connect(from, to, output = 0, input = 0) {
    const outputs = (this.connections[from] ??= { main: [] }).main;
    while (outputs.length <= output) outputs.push([]);
    outputs[output].push({ node: to, type: 'main', index: input });
  }

  chain(...names) {
    for (let i = 1; i < names.length; i++) this.connect(names[i - 1], names[i]);
  }

  toJSON(settings = {}) {
    return {
      id: this.id,
      name: this.name,
      description: this.description,
      nodes: this.nodes,
      connections: this.connections,
      settings: { executionOrder: 'v1', ...settings },
      pinData: {},
      active: false,
      meta: { templateCredsSetupCompleted: false },
    };
  }
}

// ---------------------------------------------------------------- node parameter helpers

const cfg = (name) => `$('Config').first().json.${name}`;
// The image creates these credentials (empty) on first boot - docker/credentials.json.
export const CREDENTIALS = {
  telegramApi: { id: 'SzzCredTelegram1', name: 'Telegram bot' },
  claudeCodeApi: { id: 'SzzCredClaude001', name: 'Claude subscription' },
  groqApi: { id: 'SzzCredGroq00001', name: 'Groq' },
  notionApi: { id: 'SzzCredNotion001', name: 'Notion' },
};
const credential = (type) => ({ [type]: dev?.credentials?.[type] ?? CREDENTIALS[type] });
const telegramCred = () => credential('telegramApi');
const claudeCred = () => credential('claudeCodeApi');
const groqCred = () => credential('groqApi');
const notionCred = () => credential('notionApi');

function condition(leftValue, operator) {
  const operators = {
    true: { type: 'boolean', operation: 'true', singleValue: true },
    notEmpty: { type: 'string', operation: 'notEmpty', singleValue: true },
  };
  return { id: stableId(), leftValue, rightValue: '', operator: operators[operator] };
}

function ifParams(conditions, combinator = 'and') {
  return {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions,
      combinator,
    },
    looseTypeValidation: true,
    options: {},
  };
}

function switchParams(rules, field = 'action') {
  return {
    rules: {
      values: rules.map(([outputKey, actions]) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
          conditions: actions.map((action) => ({
            id: stableId(),
            leftValue: `={{ $json.${field} }}`,
            rightValue: action,
            operator: { type: 'string', operation: 'equals' },
          })),
          combinator: 'or',
        },
        renameOutput: true,
        outputKey,
      })),
    },
    options: {},
  };
}

const table = (name) => ({ __rl: true, mode: 'name', value: name });

function columns(values) {
  return {
    mappingMode: 'defineBelow',
    value: values,
    matchingColumns: [],
    schema: Object.keys(values).map((id) => ({
      id,
      displayName: id,
      required: false,
      defaultMatch: false,
      display: true,
      type: 'string',
      readOnly: false,
      removed: false,
    })),
    attemptToConvertTypes: false,
    convertFieldsToString: true,
  };
}

const byChat = { conditions: [{ keyName: 'chatId', keyValue: '={{ $json.chatId }}' }] };

function telegramMessage(chatId, text, extra = {}) {
  return {
    chatId,
    text,
    additionalFields: { appendAttribution: false, ...extra },
  };
}

function callWorkflow(workflowId, inputs, wait = true) {
  return {
    workflowId: { __rl: true, mode: 'id', value: workflowId },
    workflowInputs: {
      mappingMode: 'defineBelow',
      value: inputs,
      matchingColumns: [],
      schema: Object.keys(inputs).map((id) => ({
        id,
        displayName: id,
        required: false,
        defaultMatch: false,
        display: true,
        canBeUsedToMatch: true,
        type: 'string',
        removed: false,
      })),
      attemptToConvertTypes: false,
      convertFieldsToString: true,
    },
    options: { waitForSubWorkflow: wait },
  };
}

// Notes are only reached through the SZZ Notes workflow (the port), see buildNotesPort().
const notesCall = (inputs) => callWorkflow(IDS.notes, { operation: '', ref: '', imageDir: '', exam: '', ...inputs });

// ================================================================ SZZ Quiz (main workflow)

function buildQuiz() {
  const w = new Workflow(
    IDS.quiz,
    'SZZ Quiz',
    'Oral state-exam (SZZ) practice over Telegram: picks a topic, Claude examines you on it, an independent Claude committee grades the transcript.',
  );
  const settings = Object.fromEntries(CONFIG.map(([name, , value]) => [name, dev?.config?.[name] ?? value]));

  // ---- triggers and settings
  w.add('Telegram', 'CUSTOM.telegramPollingTrigger', 1, [0, 0], { updates: ['message', 'callback_query'] }, { credentials: telegramCred() });
  w.add('Replay', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, [0, 200], { inputSource: 'passthrough' });
  w.add('Error Trigger', 'n8n-nodes-base.errorTrigger', 1, [0, 400]);
  w.add('Config', 'n8n-nodes-base.set', 3.4, [240, 200], {
    assignments: {
      assignments: CONFIG.map(([name, type]) => ({ id: stableId(), name, type, value: settings[name] })),
    },
    includeOtherFields: true,
    options: {},
  });
  w.add('Error?', 'n8n-nodes-base.if', 2.2, [460, 200], ifParams([condition('={{ $json.execution !== undefined && $json.workflow !== undefined }}', 'true')]));
  w.code('Error Message', 'quiz/error-message.js', [680, 420]);
  w.add('Send Error', 'n8n-nodes-base.telegram', 1.2, [900, 420], telegramMessage('={{ $json.chatId }}', '={{ $json.text }}'), { credentials: telegramCred() });
  w.connect('Telegram', 'Config');
  w.connect('Replay', 'Config');
  w.connect('Error Trigger', 'Config');
  w.connect('Config', 'Error?');
  w.connect('Error?', 'Error Message', 0);
  w.connect('Error?', 'Route Update', 1);
  w.connect('Error Message', 'Send Error');

  // ---- input: who, what, and turn voice/photo into text/path
  w.code('Route Update', 'quiz/route-update.js', [680, 200]);
  w.add('Allowed?', 'n8n-nodes-base.if', 2.2, [900, 200], ifParams([condition('={{ $json.allowed }}', 'true')]));
  w.add('Allowlist Empty?', 'n8n-nodes-base.if', 2.2, [1120, 420], ifParams([condition('={{ $json.allowlistEmpty && !!$json.chatId }}', 'true')]));
  w.add(
    'Send Chat ID',
    'n8n-nodes-base.telegram',
    1.2,
    [1340, 420],
    telegramMessage(
      '={{ $json.chatId }}',
      '=Ahoj! Tvoje chat ID je {{ $json.chatId }}.\nVlož ho v n8n do uzla Config → ALLOWED_CHAT_IDS a workflow znova publikuj. Potom napíš /quiz.',
    ),
    { credentials: telegramCred() },
  );
  w.add('Show Typing', 'CUSTOM.telegramTypingSession', 1, [1120, 200], { chatId: '={{ $json.chatId }}', action: 'typing', maxDurationSeconds: 600 }, { credentials: telegramCred() });
  w.add('Button?', 'n8n-nodes-base.if', 2.2, [1340, 200], ifParams([condition('={{ $json.callbackId }}', 'notEmpty')]));
  w.add('Answer Button', 'n8n-nodes-base.telegram', 1.2, [1560, 40], { resource: 'callback', queryId: '={{ $json.callbackId }}', additionalFields: {} }, {
    credentials: telegramCred(),
    onError: 'continueRegularOutput',
  });
  w.add('Voice?', 'n8n-nodes-base.if', 2.2, [1560, 200], ifParams([condition('={{ $json.voiceFileId }}', 'notEmpty')]));
  w.add('Transcription On?', 'n8n-nodes-base.if', 2.2, [1780, 360], ifParams([condition(`={{ ${cfg('VOICE_TRANSCRIPTION')} }}`, 'true')]));
  w.add('Download Voice', 'n8n-nodes-base.telegram', 1.2, [2000, 360], { resource: 'file', fileId: "={{ $('Route Update').first().json.voiceFileId }}", additionalFields: {} }, { credentials: telegramCred() });
  w.code('Fix Voice Filename', 'quiz/fix-voice-filename.js', [2220, 360]);
  w.add(
    'Transcribe (Groq)',
    'n8n-nodes-base.httpRequest',
    4.2,
    [2440, 360],
    {
      method: 'POST',
      url: 'https://api.groq.com/openai/v1/audio/transcriptions',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'groqApi',
      sendBody: true,
      contentType: 'multipart-form-data',
      bodyParameters: {
        parameters: [
          { parameterType: 'formBinaryData', name: 'file', inputDataFieldName: 'data' },
          { name: 'model', value: 'whisper-large-v3' },
          { name: 'language', value: 'sk' },
        ],
      },
      options: { timeout: 60000 },
    },
    { credentials: groqCred() },
  );
  w.add(
    'Echo Transcript',
    'n8n-nodes-base.telegram',
    1.2,
    [2660, 360],
    telegramMessage("={{ $('Route Update').first().json.chatId }}", '=🎤 {{ $json.text }}', { disable_notification: true }),
    { credentials: telegramCred() },
  );
  w.code('Voice To Text', 'quiz/voice-to-text.js', [2880, 360]);
  w.add(
    'Voice Off Hint',
    'n8n-nodes-base.telegram',
    1.2,
    [2000, 520],
    telegramMessage("={{ $('Route Update').first().json.chatId }}", 'Voice messages are off (Config → VOICE_TRANSCRIPTION and a Groq credential). Write your answer as text.'),
    { credentials: telegramCred() },
  );
  w.add('Photo?', 'n8n-nodes-base.if', 2.2, [1780, 200], ifParams([condition('={{ $json.photoFileId }}', 'notEmpty')]));
  w.add('Download Photo', 'n8n-nodes-base.telegram', 1.2, [2000, 200], { resource: 'file', fileId: "={{ $('Route Update').first().json.photoFileId }}", additionalFields: {} }, { credentials: telegramCred() });
  w.code('Save Photo', 'quiz/save-photo.js', [2220, 200]);
  w.code('Input', 'quiz/merge-input.js', [3100, 200]);
  w.add('Action', 'n8n-nodes-base.switch', 3.2, [3320, 200], switchParams([
    ['start', ['start', 'dist']],
    ['reply', ['answer']],
    ['voice', ['tts_verdict']],
    ['retry', ['retry_save']],
  ]));

  w.chain('Route Update', 'Allowed?', 'Show Typing', 'Button?');
  w.connect('Allowed?', 'Allowlist Empty?', 1);
  w.connect('Allowlist Empty?', 'Send Chat ID', 0);
  w.connect('Button?', 'Answer Button', 0);
  w.connect('Button?', 'Voice?', 1);
  w.connect('Answer Button', 'Input');
  w.connect('Voice?', 'Transcription On?', 0);
  w.connect('Voice?', 'Photo?', 1);
  w.connect('Transcription On?', 'Download Voice', 0);
  w.connect('Transcription On?', 'Voice Off Hint', 1);
  w.chain('Download Voice', 'Fix Voice Filename', 'Transcribe (Groq)', 'Echo Transcript', 'Voice To Text', 'Input');
  w.connect('Photo?', 'Download Photo', 0);
  w.connect('Photo?', 'Input', 1);
  w.chain('Download Photo', 'Save Photo', 'Input');
  w.connect('Input', 'Action');

  // ---- new exam: pick a topic and build the examiner's prompt
  const sessionColumns = ['chatId', 'sessionId', 'phase', 'qid', 'subject', 'topicName', 'transcript', 'verdictText', 'busyAt', 'pending'];
  const createTable = (name, cols) => ({
    resource: 'table',
    operation: 'create',
    tableName: name,
    columns: { column: cols.map((c) => ({ name: c, type: 'string' })) },
    options: { createIfNotExists: true },
  });
  w.add('Create Session Table', 'n8n-nodes-base.dataTable', 1.1, [3540, -300], createTable('szz_sessions', sessionColumns), { executeOnce: true });
  w.add('Notes: Index', 'n8n-nodes-base.executeWorkflow', 1.2, [3760, -300], notesCall({ operation: 'index' }), { executeOnce: true, alwaysOutputData: true });
  w.add('Notes: Exam History', 'n8n-nodes-base.executeWorkflow', 1.2, [4200, -300], notesCall({ operation: 'history' }), {
    executeOnce: true,
    alwaysOutputData: true,
  });
  w.code('Pick Topic', 'quiz/pick-topic.js', [4640, -300], { executeOnce: true });
  w.add('Picked', 'n8n-nodes-base.switch', 3.2, [4860, -300], switchParams([['notice', ['notice']], ['dist', ['dist']], ['exam', ['exam']]], 'result'));
  w.add('Send Notice', 'n8n-nodes-base.telegram', 1.2, [5080, -660], telegramMessage('={{ $json.chatId }}', '={{ $json.notice }}'), { credentials: telegramCred() });
  w.code('Format Distribution', 'quiz/format-distribution.js', [5080, -480]);
  w.add(
    'Send Distribution',
    'n8n-nodes-base.telegram',
    1.2,
    [5300, -480],
    { operation: 'sendPhoto', chatId: '={{ $json.chatId }}', file: '={{ $json.chartUrl }}', additionalFields: { caption: '={{ $json.caption }}' } },
    { credentials: telegramCred() },
  );
  w.add('Notes: Topic', 'n8n-nodes-base.executeWorkflow', 1.2, [5080, -300], notesCall({ operation: 'topic', ref: '={{ $json.noteRef }}', imageDir: `={{ ${cfg('TEMP_DIR')} + '/topic/' + $json.qid }}` }), { alwaysOutputData: true });
  w.add('Notes: Questions', 'n8n-nodes-base.executeWorkflow', 1.2, [5190, -480], notesCall({ operation: 'questions' }), { executeOnce: true, alwaysOutputData: true });
  w.code('Build Exam Prompt', 'quiz/build-exam-prompt.js', [5300, -300]);
  // Above Examiner Turn on purpose: n8n runs the upper branch first, so the notice comes before the question.
  w.add('No Question Bank?', 'n8n-nodes-base.if', 2.2, [5520, -300], ifParams([condition('={{ $json.bankNotice }}', 'notEmpty')]));
  w.add('Send Bank Notice', 'n8n-nodes-base.telegram', 1.2, [5740, -300], telegramMessage('={{ $json.chatId }}', '={{ $json.bankNotice }}'), {
    credentials: telegramCred(),
    onError: 'continueRegularOutput',
  });

  w.connect('Action', 'Create Session Table', 0);
  w.chain('Create Session Table', 'Notes: Index', 'Notes: Exam History', 'Pick Topic', 'Picked');
  w.connect('Picked', 'Send Notice', 0);
  w.connect('Picked', 'Format Distribution', 1);
  w.connect('Picked', 'Notes: Topic', 2);
  w.connect('Format Distribution', 'Send Distribution');
  w.chain('Notes: Topic', 'Notes: Questions', 'Build Exam Prompt', 'No Question Bank?', 'Send Bank Notice');
  w.connect('Build Exam Prompt', 'Examiner Turn');

  // ---- answer in a running exam (one turn at a time)
  w.add('Load Session', 'n8n-nodes-base.dataTable', 1.1, [3540, 200], { operation: 'get', dataTableId: table('szz_sessions'), matchType: 'allConditions', filters: byChat, returnAll: true }, {
    alwaysOutputData: true,
    onError: 'continueRegularOutput',
  });
  w.add('Has Session?', 'n8n-nodes-base.if', 2.2, [3760, 200], ifParams([condition('={{ $json.sessionId }}', 'notEmpty')]));
  w.add(
    'No Session Hint',
    'n8n-nodes-base.telegram',
    1.2,
    [3980, 380],
    telegramMessage("={{ $('Input').first().json.chatId }}", 'No exam is running. Send /quiz (or /quiz TIN, /quiz 22) to start one.'),
    { credentials: telegramCred() },
  );
  w.add(
    'Turn Free?',
    'n8n-nodes-base.if',
    2.2,
    [3980, 200],
    ifParams([condition('={{ !$json.busyAt || Date.now() - Date.parse($json.busyAt) > 5 * 60 * 1000 }}', 'true')]),
  );
  w.add('Claim Turn', 'n8n-nodes-base.dataTable', 1.1, [4200, 200], { operation: 'update', dataTableId: table('szz_sessions'), filters: byChat, columns: columns({ busyAt: '={{ $now.toISO() }}' }), options: {} });
  w.code('Build Turn', 'quiz/build-turn.js', [4420, 200]);
  w.code('Add To Pending', 'quiz/add-to-pending.js', [4200, 380]);
  w.add('Save Pending', 'n8n-nodes-base.dataTable', 1.1, [4420, 380], { operation: 'update', dataTableId: table('szz_sessions'), filters: byChat, columns: columns({ pending: '={{ $json.pending }}' }), options: {} });

  w.connect('Action', 'Load Session', 1);
  w.connect('Load Session', 'Has Session?');
  w.connect('Has Session?', 'Turn Free?', 0);
  w.connect('Has Session?', 'No Session Hint', 1);
  w.connect('Turn Free?', 'Claim Turn', 0);
  w.connect('Turn Free?', 'Add To Pending', 1);
  w.chain('Claim Turn', 'Build Turn', 'Examiner Turn');
  w.connect('Add To Pending', 'Save Pending');

  // ---- read the verdict aloud (button)
  w.add('Load Verdict', 'n8n-nodes-base.dataTable', 1.1, [3540, 600], { operation: 'get', dataTableId: table('szz_sessions'), matchType: 'allConditions', filters: byChat, returnAll: true });
  w.add('Read Verdict Aloud', 'n8n-nodes-base.executeWorkflow', 1.2, [3760, 600], callWorkflow(IDS.voice, { chatId: '={{ $json.chatId }}', text: '={{ $json.verdictText }}', voice: `={{ ${cfg('TTS_VOICE')} }}` }, false));
  w.connect('Action', 'Load Verdict', 2);
  w.connect('Load Verdict', 'Read Verdict Aloud');

  // ---- save the exam again after a failed save (button), see Keep Exam
  w.code('Unsaved Exam', 'quiz/unsaved-exam.js', [3540, 800]);
  w.add('Still Kept?', 'n8n-nodes-base.if', 2.2, [3760, 800], ifParams([condition('={{ $json.exam }}', 'notEmpty')]));
  w.add('Send Not Kept', 'n8n-nodes-base.telegram', 1.2, [3980, 900], telegramMessage('={{ $json.chatId }}', '={{ $json.notice }}'), { credentials: telegramCred() });
  w.connect('Action', 'Unsaved Exam', 3);
  w.connect('Unsaved Exam', 'Still Kept?');
  w.connect('Still Kept?', 'Notes: Save Exam', 0);
  w.connect('Still Kept?', 'Send Not Kept', 1);

  // ---- the examiner
  w.add('Examiner Turn', 'n8n-nodes-base.noOp', 1, [5520, -40]);
  w.add(
    'Examiner',
    'CUSTOM.claudeCode',
    1,
    [5740, -40],
    {
      prompt: '={{ $json.prompt }}',
      session: '={{ $json.sessionMode }}',
      sessionId: '={{ $json.sessionId }}',
      systemPrompt: '={{ $json.systemPrompt }}',
      model: `={{ ${cfg('MODEL_EXAMINER')} }}`,
      effort: `={{ ${cfg('EFFORT_EXAMINER')} }}`,
      readableDirectories: `={{ ${cfg('TEMP_DIR')} }}`,
      streamToTelegram: true,
      chatId: '={{ $json.chatId }}',
      hideFromMarker: 'VERDICT',
      timeoutSeconds: 600,
      workingDirectory: `={{ ${cfg('CLAUDE_WORKDIR')} }}`,
    },
    { credentials: { ...claudeCred(), ...telegramCred() } },
  );
  w.code('Parse Examiner Reply', 'quiz/parse-examiner-reply.js', [5960, -40]);
  w.add('Save Session', 'n8n-nodes-base.dataTable', 1.1, [6180, -40], {
    operation: 'upsert',
    dataTableId: table('szz_sessions'),
    matchType: 'allConditions',
    filters: byChat,
    columns: columns(
      Object.fromEntries(['chatId', 'sessionId', 'phase', 'qid', 'subject', 'topicName', 'transcript'].map((c) => [c, `={{ $json.${c} }}`]).concat([['busyAt', '']])),
    ),
    options: {},
  });
  w.chain('Examiner Turn', 'Examiner', 'Parse Examiner Reply', 'Save Session');

  // after the turn: voice reply, committee, replay of messages that came in meanwhile
  w.add(
    'Voice Reply?',
    'n8n-nodes-base.if',
    2.2,
    [6400, -220],
    ifParams([condition(`={{ $('Parse Examiner Reply').first().json.wasVoice && ${cfg('VOICE_REPLIES')} }}`, 'true')]),
  );
  w.add(
    'Speak Reply',
    'n8n-nodes-base.executeWorkflow',
    1.2,
    [6620, -220],
    callWorkflow(
      IDS.voice,
      { chatId: "={{ $('Parse Examiner Reply').first().json.chatId }}", text: "={{ $('Parse Examiner Reply').first().json.reply }}", voice: `={{ ${cfg('TTS_VOICE')} }}` },
      false,
    ),
  );
  w.add('Finished?', 'n8n-nodes-base.if', 2.2, [6400, -40], ifParams([condition("={{ $('Parse Examiner Reply').first().json.finished }}", 'true')]));
  w.add('Load Pending', 'n8n-nodes-base.dataTable', 1.1, [6400, 300], {
    operation: 'get',
    dataTableId: table('szz_sessions'),
    matchType: 'allConditions',
    filters: { conditions: [{ keyName: 'chatId', keyValue: "={{ $('Parse Examiner Reply').first().json.chatId }}" }] },
    returnAll: true,
  });
  w.code('Take Pending', 'quiz/take-pending.js', [6620, 300]);
  w.add('Clear Pending', 'n8n-nodes-base.dataTable', 1.1, [6840, 300], { operation: 'update', dataTableId: table('szz_sessions'), filters: byChat, columns: columns({ pending: '={{ $json.pending }}' }), options: {} });
  w.add('Replay Update', 'n8n-nodes-base.set', 3.4, [7060, 300], { mode: 'raw', jsonOutput: "={{ JSON.stringify($('Take Pending').first().json.update) }}", options: {} });
  w.add('Replay Messages', 'n8n-nodes-base.executeWorkflow', 1.2, [7280, 300], { workflowId: { __rl: true, mode: 'id', value: IDS.quiz }, options: { waitForSubWorkflow: false } });

  w.connect('Save Session', 'Voice Reply?');
  w.connect('Save Session', 'Finished?');
  w.connect('Save Session', 'Load Pending');
  w.connect('Voice Reply?', 'Speak Reply', 0);
  w.chain('Load Pending', 'Take Pending', 'Clear Pending', 'Replay Update', 'Replay Messages');

  // ---- the committee: grades the transcript in a separate, fresh conversation
  w.code('Build Grading Prompt', 'quiz/build-grading-prompt.js', [6620, -40]);
  w.add(
    'Committee',
    'CUSTOM.claudeCode',
    1,
    [6840, -40],
    {
      prompt: '={{ $json.prompt }}',
      session: 'none',
      systemPrompt: '={{ $json.systemPrompt }}',
      model: `={{ ${cfg('MODEL_GRADER')} }}`,
      effort: `={{ ${cfg('EFFORT_GRADER')} }}`,
      jsonSchema: '={{ $json.jsonSchema }}',
      streamToTelegram: false,
      timeoutSeconds: 600,
      workingDirectory: `={{ ${cfg('CLAUDE_WORKDIR')} }}`,
    },
    { credentials: claudeCred() },
  );
  w.code('Format Verdict', 'quiz/format-verdict.js', [7060, -40]);
  w.add(
    'Send Verdict',
    'n8n-nodes-base.telegram',
    1.2,
    [7280, -40],
    {
      chatId: '={{ $json.chatId }}',
      text: '={{ $json.html }}',
      replyMarkup: 'inlineKeyboard',
      inlineKeyboard: {
        rows: [
          { row: { buttons: [{ text: 'Nová otázka', additionalFields: { callback_data: 'new_question' } }] } },
          { row: { buttons: [{ text: '🔊 Vypočuť hodnotenie', additionalFields: { callback_data: 'tts_verdict' } }] } },
        ],
      },
      additionalFields: { appendAttribution: false, parse_mode: 'HTML' },
    },
    { credentials: telegramCred() },
  );
  w.add('Save Verdict', 'n8n-nodes-base.dataTable', 1.1, [7500, -40], {
    operation: 'update',
    dataTableId: table('szz_sessions'),
    filters: { conditions: [{ keyName: 'chatId', keyValue: "={{ $('Format Verdict').first().json.chatId }}" }] },
    columns: columns({ phase: 'post', verdictText: "={{ $('Format Verdict').first().json.verdictText }}" }),
    options: {},
  });
  w.code('Exam Record', 'quiz/exam-record.js', [7720, -40]);
  w.code('Keep Exam', 'quiz/keep-exam.js', [7940, -40]);
  w.add('Notes: Save Exam', 'n8n-nodes-base.executeWorkflow', 1.2, [8160, -40], notesCall({ operation: 'save_exam', exam: '={{ $json.exam }}' }), {
    onError: 'continueErrorOutput',
  });
  w.code('Exam Saved', 'quiz/exam-saved.js', [8380, -140]);
  w.add('Retried?', 'n8n-nodes-base.if', 2.2, [8600, -140], ifParams([condition('={{ $json.retry }}', 'true')]));
  w.add('Send Saved', 'n8n-nodes-base.telegram', 1.2, [8820, -140], telegramMessage('={{ $json.chatId }}', '✅ The exam is saved in your notes.'), { credentials: telegramCred() });
  w.code('Save Failed', 'quiz/save-failed.js', [8380, 60]);
  w.add(
    'Send Save Failed',
    'n8n-nodes-base.telegram',
    1.2,
    [8600, 60],
    {
      chatId: '={{ $json.chatId }}',
      text: '={{ $json.text }}',
      replyMarkup: 'inlineKeyboard',
      inlineKeyboard: {
        rows: [{ row: { buttons: [{ text: 'Skúsiť uložiť znova', additionalFields: { callback_data: "={{ 'retry_save:' + $json.examId }}" } }] } }],
      },
      additionalFields: { appendAttribution: false, parse_mode: 'HTML' },
    },
    { credentials: telegramCred() },
  );
  w.connect('Finished?', 'Build Grading Prompt', 0);
  w.chain('Build Grading Prompt', 'Committee', 'Format Verdict', 'Send Verdict', 'Save Verdict', 'Exam Record', 'Keep Exam', 'Notes: Save Exam');
  w.connect('Notes: Save Exam', 'Exam Saved', 0);
  w.connect('Notes: Save Exam', 'Save Failed', 1);
  w.chain('Exam Saved', 'Retried?');
  w.connect('Retried?', 'Send Saved', 0);
  w.connect('Save Failed', 'Send Save Failed');

  // ---- sticky notes: what each part does
  w.note(
    '## SZZ Quiz\nTelegram → topic → Claude examiner → Claude committee → exam saved to your notes.\n\n**Setup:** fill in the **Config** node (settings are explained there), pick your credentials in the nodes marked with a warning, then **Publish**.\n\n**Your notes** (Obsidian folder, Notion, …) are reached only through the **SZZ Notes** workflow: pick and set up your notes app there.\n\nCommands: `/quiz`, `/quiz 22`, `/quiz TIN`, `/dist`.',
    [-40, -480],
    600,
    420,
    4,
  );
  w.note(
    '### Settings\n' + CONFIG.filter(([, , , c]) => c).map(([n, , , c]) => `- **${n}**: ${c}`).join('\n'),
    [200, 560],
    760,
    720,
    3,
  );
  w.note('### Input\nWho is writing (allowlist), what they want, voice → text (Groq), photo → file for Claude.', [1080, -60], 2020, 660, 7);
  w.note('### New exam\nThe session table is created on first use. Past exams come only from your notes; without exam logs set up nothing starts. Topic = weight in your notes × your grades × recency (see Pick Topic). `/dist` shows the odds.', [3500, -740], 2000, 600, 5);
  w.note('### Answer in a running exam\nOne turn at a time: messages that arrive while Claude is answering wait in `pending` and are replayed afterwards.', [3500, 80], 1100, 460, 5);
  w.note('### Examiner\nOne Claude Code conversation per exam (resumed every turn), streamed into Telegram. Text after VERDICT is the model answer for the committee.', [5480, -140], 680, 260, 6);
  w.note('### Committee\nA fresh Claude conversation that sees only the transcript and grades it (JSON: evaluation, grade, covered, weak). Then the exam is saved to your notes; if that fails, it is kept in this workflow (static data) and the chat gets a button to try again.', [6580, -240], 2480, 460, 6);
  w.note('### Save again\nThe "Skúsiť uložiť znova" button: saves the kept exam (Keep Exam) to your notes.', [3500, 740], 700, 260, 7);
  w.note('### Messages that came in during the turn\nReplayed through this workflow (Replay trigger).', [6360, 220], 1140, 240, 7);

  return w.toJSON({ errorWorkflow: IDS.quiz, callerPolicy: 'workflowsFromSameOwner' });
}

// ================================================================ notes: port and adapters
//
// SZZ Quiz only talks to "SZZ Notes" (the port). It forwards each call to the adapter picked
// in its "Notes Adapter" node. An adapter owns its settings (Settings node), its credentials
// and its storage format; any workflow with the same inputs and outputs can be one.

// Port contract: every call has these inputs (unused ones are empty).
//   operation  index | topic | history | save_exam | questions
//   ref        topic: the note reference that index returned
//   imageDir   topic: folder to put the topic's images in (SZZ Quiz lets Claude read it)
//   exam       save_exam: the exam record as JSON (see quiz/exam-record.js)
const PORT_INPUTS = ['operation', 'ref', 'imageDir', 'exam'];
const PORT_CONTRACT = [
  '- **index** → one item per topic note: `qid`, `ref`, `status` (as written; SZZ Quiz picks topics whose status is its READY_STATUS), `weight` (a number ≥ 0, empty if the note has none)',
  '- **topic** (`ref`, `imageDir`) → `markdown`, `imagePaths` (images copied into `imageDir`)',
  '- **history** → one item per past exam: `date`, `qid`, `grade`, `asked`, `covered`, `weak`. With nowhere to keep exams (not set up): one item `setupHint` saying what to set, and SZZ Quiz refuses to start',
  '- **save_exam** (`exam`: date, time, qid, subject, topicName, asked, grade, covered[], weak[], transcript[], verdictText) → stores it, or fails (SZZ Quiz then offers to try again)',
  '- **questions** → one item per committee question in your question banks: `qid`, `question`',
].join('\n');
const ADAPTERS = {
  markdown: { id: IDS.notesMarkdown, name: 'SZZ Notes · Markdown' },
  notion: { id: IDS.notesNotion, name: 'SZZ Notes · Notion' },
};

function buildNotesPort() {
  const w = new Workflow(IDS.notes, 'SZZ Notes', 'Where SZZ Quiz keeps and reads your notes: forwards every call to the notes adapter you pick here.');
  const adapter = ADAPTERS[dev?.notesAdapter ?? 'markdown'];
  w.add('Called by SZZ Quiz', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, [0, 0], { workflowInputs: { values: PORT_INPUTS.map((name) => ({ name })) } });
  const call = callWorkflow(adapter.id, Object.fromEntries(PORT_INPUTS.map((name) => [name, `={{ $json.${name} }}`])));
  call.workflowId = { __rl: true, mode: 'list', value: adapter.id, cachedResultName: adapter.name, cachedResultUrl: `/workflow/${adapter.id}` };
  w.add('Notes Adapter', 'n8n-nodes-base.executeWorkflow', 1.2, [280, 0], call);
  w.connect('Called by SZZ Quiz', 'Notes Adapter');
  w.note(
    `## SZZ Notes\nSZZ Quiz reads your notes and saves your exams only through this workflow.\n\n**To switch notes apps, pick another workflow in "Notes Adapter"** (SZZ Notes · Markdown, SZZ Notes · Notion, or your own), set it up (its Settings node and credential), then publish this workflow.\n\nAn adapter answers these calls:\n${PORT_CONTRACT}`,
    [-80, -520],
    620,
    460,
    4,
  );
  return w.toJSON({ callerPolicy: 'workflowsFromSameOwner' });
}

// The Settings node of an adapter: [name, type, default, comment]; the dev config can override.
function adapterSettings(w, key, settings, position) {
  const values = Object.fromEntries(settings.map(([name, , value]) => [name, dev?.adapters?.[key]?.[name] ?? value]));
  w.add('Settings', 'n8n-nodes-base.set', 3.4, position, {
    assignments: { assignments: settings.map(([name, type]) => ({ id: stableId(`${key}/${name}`), name, type, value: values[name] })) },
    includeOtherFields: true,
    options: {},
  });
  return '### Settings\n' + settings.map(([n, , , c]) => `- **${n}**: ${c}`).join('\n');
}

const MARKDOWN_SETTINGS = [
  ['NOTES_ROOT', 'string', '/notes', 'Your notes folder (Obsidian vault) inside the container'],
  ['TOPICS_FOLDER', 'string', 'SZZ', 'Folder in NOTES_ROOT with the topic notes (frontmatter `qid: <n>`, `status: ready` once prepared)'],
  ['WEIGHT_FIELD', 'string', 'asked', 'Frontmatter field of a topic note with its weight (default: how often committees asked it, or any number you choose): the bigger, the more often it comes up; empty = all topics weigh the same'],
  ['EXAM_LOG_FOLDER', 'string', 'SZZ/Exams/Logs', 'Where exams are saved as notes (and read back for topic picking). Required: without it /quiz does not start'],
  ['QUESTIONS_FOLDER', 'string', 'SZZ/Exams/Questions', 'Question banks: a note per topic (frontmatter `type: szz-questions`, `qid`, `questions:` list) the examiner asks from'],
];

function buildNotesMarkdown() {
  const w = new Workflow(
    IDS.notesMarkdown,
    'SZZ Notes · Markdown',
    'Notes adapter for SZZ Notes: topic notes, question banks and exam logs in a Markdown folder (Obsidian vault).',
  );
  w.add('Called by SZZ Notes', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, [0, 0], { workflowInputs: { values: PORT_INPUTS.map((name) => ({ name })) } });
  const settingsNote = adapterSettings(w, 'markdown', MARKDOWN_SETTINGS, [240, 0]);
  w.add('Operation', 'n8n-nodes-base.switch', 3.2, [480, 0], switchOn('={{ $json.operation }}', ['index', 'topic', 'history', 'save_exam', 'questions']));
  w.code('List Topic Notes', 'notes-markdown/index.js', [720, -240]);
  w.code('Read Topic Note', 'notes-markdown/topic.js', [720, -80]);
  w.code('Read Exam History', 'notes-markdown/history.js', [720, 80]);
  w.code('Save Exam Note', 'notes-markdown/save-exam.js', [720, 240]);
  w.code('Read Question Banks', 'notes-markdown/questions.js', [720, 400]);
  w.chain('Called by SZZ Notes', 'Settings', 'Operation');
  ['List Topic Notes', 'Read Topic Note', 'Read Exam History', 'Save Exam Note', 'Read Question Banks'].forEach((n, i) => w.connect('Operation', n, i));
  w.note(`## Notes adapter: Markdown folder\nPick it in **SZZ Notes** → Notes Adapter. Mount your vault into the container (\`-v /path/to/vault:/notes\`).\n\n${settingsNote}`, [-60, -560], 700, 360, 4);
  return w.toJSON({ callerPolicy: 'workflowsFromSameOwner' });
}

// An HTTP Request node calling the Notion API with the Notion credential.
function notionRequest(method, path, extra = {}) {
  const { body, options = {} } = extra;
  return {
    method,
    url: `=${NOTION_API}/v1${path}`,
    authentication: 'predefinedCredentialType',
    nodeCredentialType: 'notionApi',
    sendHeaders: true,
    headerParameters: { parameters: [{ name: 'Notion-Version', value: NOTION_VERSION }] },
    ...(body ? { sendBody: true, specifyBody: 'json', jsonBody: body } : {}),
    options,
  };
}

function switchOn(value, keys) {
  return {
    rules: {
      values: keys.map((key) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
          conditions: [{ id: stableId(), leftValue: value, rightValue: key, operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true,
        outputKey: key,
      })),
    },
    options: {},
  };
}

const NOTION_SETTINGS = [
  ['TOPICS_DATABASE', 'string', '', 'Link to the topics database (⋯ → Copy link): a page per topic with properties `qid` (number) and `status` (select, `ready` once prepared)'],
  ['WEIGHT_FIELD', 'string', 'asked', 'Number property of a topic page with its weight (default: how often committees asked it, or any number you choose): the bigger, the more often it comes up; empty = all topics weigh the same'],
  ['EXAMS_DATABASE', 'string', '', 'Link to your exams database (properties date, qid, subject, topic, grade, asked, covered, weak; missing ones are skipped). Required: without it /quiz does not start'],
  ['QUESTIONS_DATABASE', 'string', '', 'Link to the questions database: a row per committee question (title = the question, property `qid`)'],
];

function buildNotesNotion() {
  const w = new Workflow(IDS.notesNotion, 'SZZ Notes · Notion', 'Notes adapter for SZZ Notes: topic pages, question banks and exams in Notion databases.');
  const op = "$('Settings').first().json.operation";
  const notion = { credentials: notionCred() };
  w.add('Called by SZZ Notes', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, [0, 0], { workflowInputs: { values: PORT_INPUTS.map((name) => ({ name })) } });
  const settingsNote = adapterSettings(w, 'notion', NOTION_SETTINGS, [240, 0]);
  w.add('Operation', 'n8n-nodes-base.switch', 3.2, [480, 0], switchOn('={{ $json.operation }}', ['index', 'topic', 'history', 'save_exam', 'questions']));
  w.chain('Called by SZZ Notes', 'Settings', 'Operation');

  // topic page → markdown, images downloaded for Claude
  w.add('Has Page?', 'n8n-nodes-base.if', 2.2, [720, -320], ifParams([condition('={{ $json.ref }}', 'notEmpty')]));
  w.add('Get Page Markdown', 'n8n-nodes-base.httpRequest', 4.2, [960, -400], notionRequest('GET', '/pages/{{ $json.ref }}/markdown?markdown_version=v2'), notion);
  w.add('No Page', 'n8n-nodes-base.noOp', 1, [960, -220]);
  w.code('Topic Text', 'notes-notion/topic.js', [1200, -400]);
  w.add('Has Images?', 'n8n-nodes-base.if', 2.2, [1440, -400], ifParams([condition('={{ $json.images.length > 0 }}', 'true')]));
  w.add('Image List', 'n8n-nodes-base.splitOut', 1, [1680, -480], { fieldToSplitOut: 'images', options: {} });
  w.add('Download Image', 'n8n-nodes-base.httpRequest', 4.2, [1920, -480], { url: '={{ $json.url }}', options: { response: { response: { responseFormat: 'file' } } } }, {
    onError: 'continueRegularOutput',
  });
  w.code('Save Images', 'notes-notion/save-images.js', [2160, -480]);
  w.add('No Images', 'n8n-nodes-base.noOp', 1, [1680, -300]);
  w.connect('Operation', 'Has Page?', 1);
  w.connect('Has Page?', 'Get Page Markdown', 0);
  w.connect('Has Page?', 'No Page', 1);
  w.chain('Get Page Markdown', 'Topic Text', 'Has Images?');
  w.connect('Has Images?', 'Image List', 0);
  w.connect('Has Images?', 'No Images', 1);
  w.chain('Image List', 'Download Image', 'Save Images');

  // databases: topics (index), exams (history, save_exam), questions
  w.code('Database ID', 'notes-notion/database-id.js', [720, 160]);
  w.add('Has Database?', 'n8n-nodes-base.if', 2.2, [960, 160], ifParams([condition('={{ $json.databaseId }}', 'notEmpty')]));
  w.add('Not Set', 'n8n-nodes-base.noOp', 1, [1200, 340]); // history answers setupHint
  w.add('Get Database', 'n8n-nodes-base.httpRequest', 4.2, [1200, 160], notionRequest('GET', '/databases/{{ $json.databaseId }}'), notion);
  w.add('Save?', 'n8n-nodes-base.if', 2.2, [1440, 160], ifParams([condition(`={{ ${op} === 'save_exam' }}`, 'true')]));
  w.add(
    'Query Database',
    'n8n-nodes-base.httpRequest',
    4.2,
    [1680, 260],
    notionRequest('POST', '/data_sources/{{ $json.data_sources[0].id }}/query', {
      body: '={{ { page_size: 100 } }}',
      options: {
        pagination: {
          pagination: {
            parameters: { parameters: [{ type: 'body', name: 'start_cursor', value: '={{ $response.body.next_cursor }}' }] },
            paginationCompleteWhen: 'other',
            completeExpression: '={{ !$response.body.has_more }}',
            requestInterval: 350, // Notion allows about 3 requests per second
          },
        },
      },
    }),
    notion,
  );
  w.add('Read As', 'n8n-nodes-base.switch', 3.2, [1920, 260], switchOn(`={{ ${op} }}`, ['index', 'history', 'questions']));
  w.code('Topic Pages', 'notes-notion/topics.js', [2160, 120]);
  w.code('Exam Rows', 'notes-notion/history.js', [2160, 280]);
  w.code('Question Rows', 'notes-notion/questions.js', [2160, 440]);
  w.add('Get Data Source', 'n8n-nodes-base.httpRequest', 4.2, [1680, 40], notionRequest('GET', '/data_sources/{{ $json.data_sources[0].id }}'), notion);
  w.code('Exam Page', 'notes-notion/exam-page.js', [1920, 40]);
  w.add('Create Exam Page', 'n8n-nodes-base.httpRequest', 4.2, [2160, 40], notionRequest('POST', '/pages', { body: '={{ $json }}' }), notion);
  [0, 2, 3, 4].forEach((i) => w.connect('Operation', 'Database ID', i));
  w.chain('Database ID', 'Has Database?');
  w.connect('Has Database?', 'Get Database', 0);
  w.connect('Has Database?', 'Not Set', 1);
  w.chain('Get Database', 'Save?');
  w.connect('Save?', 'Get Data Source', 0);
  w.connect('Save?', 'Query Database', 1);
  w.chain('Query Database', 'Read As');
  ['Topic Pages', 'Exam Rows', 'Question Rows'].forEach((n, i) => w.connect('Read As', n, i));
  w.chain('Get Data Source', 'Exam Page', 'Create Exam Page');

  w.note(
    `## Notes adapter: Notion\nPick it in **SZZ Notes** → Notes Adapter.\n\n**Setup:** create a Notion connection (notion.so/profile/integrations → internal; read, update and insert content), put its secret in the **Notion** credential, share the page with your databases with it (⋯ → Connections), and fill in Settings.\n\n${settingsNote}`,
    [-60, -860],
    760,
    440,
    4,
  );
  return w.toJSON({ callerPolicy: 'workflowsFromSameOwner' });
}

// ================================================================ voice reply

function buildVoice() {
  const w = new Workflow(IDS.voice, 'SZZ Voice Reply', 'Reads a text aloud as a Telegram voice note (Edge TTS, no API key).');
  w.add('Called by SZZ Quiz', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, [0, 0], { workflowInputs: { values: [{ name: 'chatId' }, { name: 'text' }, { name: 'voice' }] } });
  w.code('Clean Text for Speech', 'voice/clean-text.js', [240, 0]);
  w.add('Edge TTS', 'CUSTOM.edgeTts', 1, [480, 0], { text: '={{ $json.speech }}', voice: "={{ $('Called by SZZ Quiz').first().json.voice }}", ffmpegPath: 'ffmpeg' });
  w.add('Send Voice', 'CUSTOM.telegramSendVoice', 1, [720, 0], { chatId: "={{ $('Clean Text for Speech').first().json.chatId }}" }, { credentials: telegramCred() });
  w.chain('Called by SZZ Quiz', 'Clean Text for Speech', 'Edge TTS', 'Send Voice');
  return w.toJSON({ callerPolicy: 'workflowsFromSameOwner' });
}

// ---------------------------------------------------------------- write files

mkdirSync(outDir, { recursive: true });
const files = {
  'szz-quiz.json': buildQuiz(),
  'szz-notes.json': buildNotesPort(),
  'szz-notes-markdown.json': buildNotesMarkdown(),
  'szz-notes-notion.json': buildNotesNotion(),
  'szz-voice-reply.json': buildVoice(),
};
for (const [file, workflow] of Object.entries(files)) {
  writeFileSync(join(outDir, file), JSON.stringify(workflow, null, 2) + '\n');
  console.log(`${join(outDir, file)}: ${workflow.nodes.length} nodes`);
}
