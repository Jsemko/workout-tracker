/**
 * Headless Apps Script JSON API client using CORS-simple text/plain POST.
 */

export async function callApi(creds, action, extraBody = {}) {
  if (!creds || !creds.apiUrl || !creds.apiToken) {
    throw new Error('Missing Apps Script URL or API Token');
  }
  const res = await fetch(creds.apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ token: creds.apiToken, action }, extraBody)),
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error('HTTP ' + res.status);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Unexpected response — verify Web App is deployed with "Who has access: Anyone"');
  }
  if (!json.ok) {
    throw new Error(json.error || 'API error');
  }
  return json;
}
