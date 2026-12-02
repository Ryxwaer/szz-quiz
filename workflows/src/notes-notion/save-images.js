// Saves the downloaded images into imageDir and points the note's image links at the files.
const fs = require('fs');
const path = require('path');

const topic = $('Topic Text').first().json;
const { imageDir } = $('Settings').first().json;
fs.rmSync(imageDir, { recursive: true, force: true });
let markdown = topic.markdown;
const imagePaths = [];

for (const [i, item] of $input.all().entries()) {
  const image = topic.images[i];
  if (!item.binary?.data) continue; // download failed: Claude just won't see this one
  fs.mkdirSync(path.dirname(image.path), { recursive: true });
  fs.writeFileSync(image.path, await this.helpers.getBinaryDataBuffer(i, 'data'));
  markdown = markdown.split(image.url).join(image.path).split(image.url.replace(/&/g, '&amp;')).join(image.path);
  imagePaths.push(image.path);
}

return [{ json: { markdown, imagePaths } }];
