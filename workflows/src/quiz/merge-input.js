// One request item for the rest of the workflow, whichever input path ran:
// text as typed, a voice note as its transcript, a photo as a file path.
const request = { ...$('Route Update').first().json };

if ($('Voice To Text').isExecuted) {
  request.text = $('Voice To Text').first().json.text;
  request.wasVoice = true;
}
if ($('Save Photo').isExecuted) {
  request.photoPath = $('Save Photo').first().json.photoPath;
}
return [{ json: request }];
