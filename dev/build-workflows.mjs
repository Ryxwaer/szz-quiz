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
  notesMarkdown: 'SzzNotesMarkdown',
  notesNotion: 'SzzNotesNotion01',
  voice: 'SzzVoiceReply001',
};

// ---------------------------------------------------------------- settings (Config node)

const CONFIG = [
  // [name, type, image default, comment shown in the sticky note]
  ['ALLOWED_CHAT_IDS', 'string', '', 'Your Telegram chat ID (the bot tells you on first message). Comma-separated.'],
  ['SCHOOL_LABEL', 'string', 'VUT FIT, špecializácia NISD', 'Used in the prompts'],
  ['CATALOG_FILE', 'string', '/opt/szz/catalog/vut-fit-nisd-2026.json', 'Topics, official wording and committee questions'],
  ['NOTES_BACKEND', 'string', 'markdown', 'markdown (Obsidian vault or any folder) or notion'],
  ['NOTES_ROOT', 'string', '/notes', 'markdown: your notes folder inside the container'],
  ['TOPICS', 'string', 'SZZ', 'Topic notes. markdown: folder in NOTES_ROOT (frontmatter qid: <n>). notion: link to the topics database (properties qid, status)'],
  ['ONLY_READY_TOPICS', 'boolean', true, 'Pick only notes with status: ready (if any note has a status)'],
  ['COMMITTEE_RECORDS', 'string', 'Resources/komise-all.csv', 'komise-all.csv. markdown: path in NOTES_ROOT. notion: link to the database imported from it. Empty = ignore frequency'],
  ['COMMITTEE_MEMBERS', 'string', '', 'Surnames of your committee, comma-separated; empty = all committees'],
  ['COMMITTEE_SINCE_YEAR', 'number', 2019, 'Count records from this year on'],
  ['FREQUENCY_INFLUENCE', 'number', 0.5, '0 = ignore how often a topic is asked, 1 = proportional'],
  ['GRADE_WINDOW', 'number', 3, 'How many of your last grades on a topic affect its weight'],
  ['RECENCY_DAYS', 'number', 3, 'A topic you just did comes back to full weight after this many days'],
  ['MODEL_EXAMINER', 'string', 'sonnet', 'sonnet / opus / haiku'],
  ['EFFORT_EXAMINER', 'string', 'medium', 'low / medium / high / xhigh / max'],
  ['MODEL_GRADER', 'string', 'opus', ''],
  ['EFFORT_GRADER', 'string', 'high', ''],
  ['EXAM_LOGS', 'string', 'SZZ/Exams/Logs', 'Your exam logs. markdown: folder in NOTES_ROOT. notion: link to the exams database. Empty = do not write'],
  ['VOICE_TRANSCRIPTION', 'boolean', false, 'Voice notes → text (needs a Groq credential, free tier is enough)'],
  ['VOICE_REPLIES', 'boolean', true, 'Answer voice notes with a voice note (Edge TTS, no key)'],
  ['TTS_VOICE', 'string', 'sk-SK-LukasNeural', 'Edge TTS voice'],
  ['TEMP_DIR', 'string', '/tmp/szz', 'Photos you send (and Notion images) are saved here for Claude'],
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

function switchParams(rules) {
  return {
    rules: {
      values: rules.map(([outputKey, actions]) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
          conditions: actions.map((action) => ({
            id: stableId(),
            leftValue: '={{ $json.action }}',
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

// Every notes adapter takes the same inputs (unused ones are empty for that operation).
const NOTES_INPUTS = ['operation', 'notesRoot', 'topics', 'committee', 'examLogs', 'tempDir', 'file', 'logName', 'content'];
const NOTES_WORKFLOW = `={{ { markdown: '${IDS.notesMarkdown}', notion: '${IDS.notesNotion}' }[${cfg('NOTES_BACKEND')}] }}`;
const notesCall = (inputs) =>
  callWorkflow(NOTES_WORKFLOW, {
    operation: '',
    notesRoot: `={{ ${cfg('NOTES_ROOT')} }}`,
    topics: `={{ ${cfg('TOPICS')} }}`,
    committee: `={{ ${cfg('COMMITTEE_RECORDS')} }}`,
    examLogs: `={{ ${cfg('EXAM_LOGS')} }}`,
    tempDir: `={{ ${cfg('TEMP_DIR')} }}`,
    file: '',
    logName: '',
    content: '',
    ...inputs,
  });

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
    telegramMessage("={{ $('Route Update').first().json.chatId }}", 'Hlasové správy sú vypnuté (Config → VOICE_TRANSCRIPTION a Groq credential). Napíš odpoveď textom.'),
    { credentials: telegramCred() },
  );
  w.add('Photo?', 'n8n-nodes-base.if', 2.2, [1780, 200], ifParams([condition('={{ $json.photoFileId }}', 'notEmpty')]));
  w.add('Download Photo', 'n8n-nodes-base.telegram', 1.2, [2000, 200], { resource: 'file', fileId: "={{ $('Route Update').first().json.photoFileId }}", additionalFields: {} }, { credentials: telegramCred() });
  w.code('Save Photo', 'quiz/save-photo.js', [2220, 200]);
  w.code('Input', 'quiz/merge-input.js', [3100, 200]);
  w.add('Action', 'n8n-nodes-base.switch', 3.2, [3320, 200], switchParams([
    ['start', ['start', 'dist']],
    ['reply', ['answer', 'continue']],
    ['voice', ['tts_verdict']],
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
  const examColumns = ['date', 'qid', 'subject', 'topic', 'asked', 'grade', 'covered', 'weak', 'transcript'];
  const createTable = (name, cols) => ({
    resource: 'table',
    operation: 'create',
    tableName: name,
    columns: { column: cols.map((c) => ({ name: c, type: 'string' })) },
    options: { createIfNotExists: true },
  });
  w.add('Create Session Table', 'n8n-nodes-base.dataTable', 1.1, [3540, -300], createTable('szz_sessions', sessionColumns), { executeOnce: true });
  w.add('Create Exam Table', 'n8n-nodes-base.dataTable', 1.1, [3760, -300], createTable('szz_exams', examColumns), { executeOnce: true });
  w.add('Notes: Index', 'n8n-nodes-base.executeWorkflow', 1.2, [3980, -300], notesCall({ operation: 'index' }), { executeOnce: true, alwaysOutputData: true });
  w.add('Notes: Committee Records', 'n8n-nodes-base.executeWorkflow', 1.2, [4200, -300], notesCall({ operation: 'committee' }), {
    executeOnce: true,
    alwaysOutputData: true,
  });
  w.add('Notes: Exam History', 'n8n-nodes-base.executeWorkflow', 1.2, [4420, -460], notesCall({ operation: 'history' }), {
    executeOnce: true,
    alwaysOutputData: true,
  });
  w.add('Load Exam History', 'n8n-nodes-base.dataTable', 1.1, [4420, -300], { operation: 'get', dataTableId: table('szz_exams'), returnAll: true }, {
    executeOnce: true,
    alwaysOutputData: true,
  });
  w.code('Pick Topic', 'quiz/pick-topic.js', [4640, -300], { executeOnce: true });
  w.add('Distribution?', 'n8n-nodes-base.if', 2.2, [4860, -300], ifParams([condition('={{ $json.simulate }}', 'true')]));
  w.code('Format Distribution', 'quiz/format-distribution.js', [5080, -480]);
  w.add('Send Distribution', 'n8n-nodes-base.telegram', 1.2, [5300, -480], telegramMessage('={{ $json.chatId }}', '={{ $json.html }}', { parse_mode: 'HTML' }), {
    credentials: telegramCred(),
  });
  w.add('Notes: Topic', 'n8n-nodes-base.executeWorkflow', 1.2, [5080, -300], notesCall({ operation: 'topic', file: '={{ $json.noteFile }}' }), { alwaysOutputData: true });
  w.code('Build Exam Prompt', 'quiz/build-exam-prompt.js', [5300, -300]);

  w.connect('Action', 'Create Session Table', 0);
  w.chain('Create Session Table', 'Create Exam Table', 'Notes: Index', 'Notes: Committee Records', 'Notes: Exam History', 'Load Exam History', 'Pick Topic', 'Distribution?');
  w.connect('Distribution?', 'Format Distribution', 0);
  w.connect('Distribution?', 'Notes: Topic', 1);
  w.connect('Format Distribution', 'Send Distribution');
  w.chain('Notes: Topic', 'Build Exam Prompt', 'Examiner Turn');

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
    telegramMessage("={{ $('Input').first().json.chatId }}", 'Nie je spustená žiadna skúška. Napíš /quiz (alebo /quiz TIN, /quiz 22) a začneme.'),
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
      readableDirectories: `={{ ${cfg('NOTES_ROOT')} + ',' + ${cfg('TEMP_DIR')} }}`,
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
          { row: { buttons: [{ text: '💬 Pokračovať v diskusii', additionalFields: { callback_data: 'continue' } }] } },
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
  w.code('Build Exam Log', 'quiz/build-exam-log.js', [7720, -40]);
  w.add('Save Exam', 'n8n-nodes-base.dataTable', 1.1, [7940, -40], {
    operation: 'insert',
    dataTableId: table('szz_exams'),
    columns: columns({
      date: '={{ $json.date }}',
      qid: "={{ $('Parse Examiner Reply').first().json.qid }}",
      subject: "={{ $('Parse Examiner Reply').first().json.subject }}",
      topic: "={{ $('Parse Examiner Reply').first().json.topicName }}",
      asked: '={{ $json.asked }}',
      grade: "={{ $('Format Verdict').first().json.grade }}",
      covered: "={{ $('Format Verdict').first().json.covered }}",
      weak: "={{ $('Format Verdict').first().json.weak }}",
      transcript: "={{ $('Parse Examiner Reply').first().json.transcript }}",
    }),
    options: {},
  });
  w.add('Write Log?', 'n8n-nodes-base.if', 2.2, [8160, -40], ifParams([condition(`={{ ${cfg('EXAM_LOGS')} }}`, 'notEmpty')]));
  w.add(
    'Notes: Write Log',
    'n8n-nodes-base.executeWorkflow',
    1.2,
    [8380, -40],
    notesCall({ operation: 'write_log', logName: "={{ $('Build Exam Log').first().json.logName }}", content: "={{ $('Build Exam Log').first().json.content }}" }),
  );
  w.connect('Finished?', 'Build Grading Prompt', 0);
  w.chain('Build Grading Prompt', 'Committee', 'Format Verdict', 'Send Verdict', 'Save Verdict', 'Build Exam Log', 'Save Exam', 'Write Log?');
  w.connect('Write Log?', 'Notes: Write Log', 0);

  // ---- sticky notes: what each part does
  w.note(
    '## SZZ Quiz\nTelegram → topic → Claude examiner → Claude committee → exam log.\n\n**Setup:** fill in the **Config** node (settings are explained there), pick your credentials in the nodes marked with a warning, then **Publish**.\n\nCommands: `/quiz`, `/quiz 22`, `/quiz TIN`, `/dist`.',
    [-40, -420],
    600,
    360,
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
  w.note('### New exam\nTables are created on first use. Topic = committee frequency × your grades × recency (see Pick Topic). `/dist` shows the odds.', [3500, -560], 2000, 420, 5);
  w.note('### Answer in a running exam\nOne turn at a time: messages that arrive while Claude is answering wait in `pending` and are replayed afterwards.', [3500, 80], 1100, 460, 5);
  w.note('### Examiner\nOne Claude Code conversation per exam (resumed every turn), streamed into Telegram. Text after VERDICT is the model answer for the committee.', [5480, -140], 680, 260, 6);
  w.note('### Committee\nA fresh Claude conversation that sees only the transcript and grades it (JSON: evaluation, grade, covered, weak). Then the exam is logged.', [6580, -140], 2040, 260, 6);
  w.note('### Messages that came in during the turn\nReplayed through this workflow (Replay trigger).', [6360, 220], 1140, 240, 7);

  return w.toJSON({ errorWorkflow: IDS.quiz, callerPolicy: 'workflowsFromSameOwner' });
}

// ================================================================ notes adapter: markdown folder

function buildNotesMarkdown() {
  const w = new Workflow(
    IDS.notesMarkdown,
    'SZZ Notes · Markdown',
    'Notes adapter for SZZ Quiz: reads topic notes, committee records and writes exam logs in a Markdown folder (Obsidian vault).',
  );
  const inputs = NOTES_INPUTS;
  w.add('Called by SZZ Quiz', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, [0, 0], { workflowInputs: { values: inputs.map((name) => ({ name })) } });
  w.add('Operation', 'n8n-nodes-base.switch', 3.2, [240, 0], {
    rules: {
      values: ['index', 'topic', 'committee', 'history', 'write_log'].map((op) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
          conditions: [{ id: stableId(), leftValue: '={{ $json.operation }}', rightValue: op, operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true,
        outputKey: op,
      })),
    },
    options: {},
  });
  w.code('List Topic Notes', 'notes-markdown/index.js', [480, -240]);
  w.code('Read Topic Note', 'notes-markdown/topic.js', [480, -80]);
  w.code('Read Committee Records', 'notes-markdown/committee.js', [480, 80]);
  w.code('Read Exam History', 'notes-markdown/history.js', [480, 240]);
  w.code('Write Exam Log', 'notes-markdown/write-log.js', [480, 400]);
  w.connect('Called by SZZ Quiz', 'Operation');
  ['List Topic Notes', 'Read Topic Note', 'Read Committee Records', 'Read Exam History', 'Write Exam Log'].forEach((n, i) => w.connect('Operation', n, i));
  w.note(
    '## Notes adapter: Markdown folder\nEvery notes backend (Markdown, Notion) answers the same five operations:\n- **index** → one item per topic note: qid, file, status\n- **topic** → markdown + imagePaths\n- **committee** → one item per committee record: examiner, qid, year\n- **history** → one item per past exam (from the exam log notes): date, qid, grade, asked, covered, weak\n- **write_log** → saves an exam log',
    [-60, -460],
    520,
    300,
    4,
  );
  return w.toJSON({ callerPolicy: 'workflowsFromSameOwner' });
}

// ================================================================ notes adapter: Notion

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

function buildNotesNotion() {
  const w = new Workflow(
    IDS.notesNotion,
    'SZZ Notes · Notion',
    'Notes adapter for SZZ Quiz: reads topic pages, committee records and exam logs from Notion databases and writes exam logs there.',
  );
  const op = "$('Called by SZZ Quiz').first().json.operation";
  const notion = { credentials: notionCred() };
  w.add('Called by SZZ Quiz', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, [0, 0], { workflowInputs: { values: NOTES_INPUTS.map((name) => ({ name })) } });
  w.add('Operation', 'n8n-nodes-base.switch', 3.2, [240, 0], switchOn('={{ $json.operation }}', ['index', 'topic', 'committee', 'history', 'write_log']));

  // topic page → markdown, images downloaded for Claude
  w.add('Has Page?', 'n8n-nodes-base.if', 2.2, [480, -320], ifParams([condition('={{ $json.file }}', 'notEmpty')]));
  w.add('Get Page Markdown', 'n8n-nodes-base.httpRequest', 4.2, [720, -400], notionRequest('GET', '/pages/{{ $json.file }}/markdown?markdown_version=v2'), notion);
  w.add('No Page', 'n8n-nodes-base.noOp', 1, [720, -220]);
  w.code('Topic Text', 'notes-notion/topic.js', [960, -400]);
  w.add('Has Images?', 'n8n-nodes-base.if', 2.2, [1200, -400], ifParams([condition('={{ $json.images.length > 0 }}', 'true')]));
  w.add('Image List', 'n8n-nodes-base.splitOut', 1, [1440, -480], { fieldToSplitOut: 'images', options: {} });
  w.add('Download Image', 'n8n-nodes-base.httpRequest', 4.2, [1680, -480], { url: '={{ $json.url }}', options: { response: { response: { responseFormat: 'file' } } } }, {
    onError: 'continueRegularOutput',
  });
  w.code('Save Images', 'notes-notion/save-images.js', [1920, -480]);
  w.add('No Images', 'n8n-nodes-base.noOp', 1, [1440, -300]);
  w.connect('Called by SZZ Quiz', 'Operation');
  w.connect('Operation', 'Has Page?', 1);
  w.connect('Has Page?', 'Get Page Markdown', 0);
  w.connect('Has Page?', 'No Page', 1);
  w.chain('Get Page Markdown', 'Topic Text', 'Has Images?');
  w.connect('Has Images?', 'Image List', 0);
  w.connect('Has Images?', 'No Images', 1);
  w.chain('Image List', 'Download Image', 'Save Images');

  // databases: topics (index), committee records, exam logs (history, write_log)
  w.code('Database ID', 'notes-notion/database-id.js', [480, 160]);
  w.add('Get Database', 'n8n-nodes-base.httpRequest', 4.2, [720, 160], notionRequest('GET', '/databases/{{ $json.databaseId }}'), notion);
  w.add('Write?', 'n8n-nodes-base.if', 2.2, [960, 160], ifParams([condition(`={{ ${op} === 'write_log' }}`, 'true')]));
  w.add(
    'Query Database',
    'n8n-nodes-base.httpRequest',
    4.2,
    [1200, 260],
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
  w.add('Read As', 'n8n-nodes-base.switch', 3.2, [1440, 260], switchOn(`={{ ${op} }}`, ['index', 'committee', 'history']));
  w.code('Topic Pages', 'notes-notion/topics.js', [1680, 120]);
  w.code('Committee Rows', 'notes-notion/committee.js', [1680, 280]);
  w.code('Exam Rows', 'notes-notion/history.js', [1680, 440]);
  w.add('Get Data Source', 'n8n-nodes-base.httpRequest', 4.2, [1200, 40], notionRequest('GET', '/data_sources/{{ $json.data_sources[0].id }}'), notion);
  w.code('Exam Page', 'notes-notion/exam-page.js', [1440, 40]);
  w.add('Create Exam Page', 'n8n-nodes-base.httpRequest', 4.2, [1680, -60], notionRequest('POST', '/pages', { body: '={{ $json }}' }), notion);
  [0, 2, 3, 4].forEach((i) => w.connect('Operation', 'Database ID', i));
  w.chain('Database ID', 'Get Database', 'Write?');
  w.connect('Write?', 'Get Data Source', 0);
  w.connect('Write?', 'Query Database', 1);
  w.chain('Query Database', 'Read As');
  ['Topic Pages', 'Committee Rows', 'Exam Rows'].forEach((n, i) => w.connect('Read As', n, i));
  w.chain('Get Data Source', 'Exam Page', 'Create Exam Page');

  w.note(
    '## Notes adapter: Notion\nSame five operations as the Markdown adapter, on Notion databases (Config: TOPICS, COMMITTEE_RECORDS, EXAM_LOGS are their links).\n\n**Setup:** create a Notion connection (notion.so/profile/integrations → internal), put its secret in the **Notion** credential, and share the three databases with it (••• → Connections).\n\n- Topics: one page per topic with properties **qid** (number) and **status** (select, `ready`)\n- Committee: komise-all.csv imported into Notion (columns Komisař, Číslo okruhu, Rok)\n- Exams: properties date, qid, subject, grade, asked, covered, weak (written by the quiz; any you leave out are skipped)',
    [-60, -760],
    700,
    360,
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
  'szz-notes-markdown.json': buildNotesMarkdown(),
  'szz-notes-notion.json': buildNotesNotion(),
  'szz-voice-reply.json': buildVoice(),
};
for (const [file, workflow] of Object.entries(files)) {
  writeFileSync(join(outDir, file), JSON.stringify(workflow, null, 2) + '\n');
  console.log(`${join(outDir, file)}: ${workflow.nodes.length} nodes`);
}
