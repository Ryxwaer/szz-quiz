// Saves the exam log as a Markdown note in your notes folder.
const fs = require('fs');
const path = require('path');

const { notesRoot, logPath, content } = $input.first().json;
const file = path.join(notesRoot, logPath);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, content);
return [{ json: { written: logPath } }];
