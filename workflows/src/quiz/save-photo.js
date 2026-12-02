// Saves the student's photo to a file, so Claude can read it by path.
const fs = require('fs');
const path = require('path');

const config = $('Config').first().json;
const fileId = $('Route Update').first().json.photoFileId;
const dir = path.join(config.TEMP_DIR, 'photos');
fs.mkdirSync(dir, { recursive: true });

const photoPath = path.join(dir, `${fileId}.jpg`);
fs.writeFileSync(photoPath, await this.helpers.getBinaryDataBuffer(0, 'data'));
return [{ json: { photoPath } }];
