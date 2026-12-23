import { request, notify } from './app.js';

// Settings → Storage: free disk space by deleting saved page files nothing needs,
// and download the whole database as one file to share or back up.
const $ = (selector) => document.querySelector(selector);
const size = (bytes) => bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + ' MB' : bytes >= 1e3 ? Math.round(bytes / 1e3) + ' KB' : bytes + ' bytes';
const files = (n) => n + (n === 1 ? ' file' : ' files');
let loading = false;

async function preview() {
  const box = $('#storage-editor');
  if (!box || box.offsetParent === null || loading) return;
  loading = true;
  const status = $('#storage-status'), clean = $('#storage-clean');
  try {
    const plan = await request('/api/workspace/storage');
    $('#storage-older').textContent = plan.olderCopies.count ? files(plan.olderCopies.count) + ' · ' + size(plan.olderCopies.bytes) : 'None';
    $('#storage-unused').textContent = plan.unused.count ? files(plan.unused.count) + ' · ' + size(plan.unused.bytes) : 'None';
    $('#storage-temp').textContent = plan.temporary.count ? files(plan.temporary.count) + ' · ' + size(plan.temporary.bytes) : 'None';
    $('#storage-kept').textContent = files(plan.kept.count) + ' · ' + size(plan.kept.bytes);
    clean.disabled = !plan.total.count;
    clean.textContent = plan.total.count ? 'Free up ' + size(plan.total.bytes) : 'Nothing to free up';
    clean.dataset.bytes = String(plan.total.bytes);
    status.textContent = plan.total.count ? '' : 'Storage is already tidy.';
  } catch (error) { status.textContent = error.message; }
  finally { loading = false; }
}

$('#storage-clean')?.addEventListener('click', async () => {
  const button = $('#storage-clean');
  const amount = size(Number(button.dataset.bytes ?? 0));
  if (!confirm('Free up ' + amount + '? Older copies of pages and unused files are deleted. The newest copy of every page, your catalog, history and approvals are kept.')) return;
  button.disabled = true; button.textContent = 'Freeing up space…';
  try {
    const result = await request('/api/workspace/storage/clean', 'POST', { consent: true });
    const message = result.removed ? 'Freed ' + size(result.total.bytes) + ' (' + files(result.removed) + ').' : 'Nothing needed deleting.';
    $('#storage-status').textContent = message; notify(message);
  } catch (error) { $('#storage-status').textContent = error.message; notify(error.message, true); }
  finally { await preview(); }
});

$('#storage-download')?.addEventListener('click', async () => {
  const button = $('#storage-download'), label = button.textContent;
  button.disabled = true; button.textContent = 'Preparing…';
  try {
    const response = await fetch('/api/workspace/database', { credentials: 'same-origin' });
    if (response.status === 401) throw Error('Reconnect using the private launch file.');
    if (!response.ok || !String(response.headers.get('content-type')).includes('sqlite')) throw Error('Could not prepare the database file. Try again.');
    const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'scraper-database.sqlite';
    const url = URL.createObjectURL(await response.blob());
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    notify('Database downloaded.');
  } catch (error) { notify(error.message, true); }
  finally { button.disabled = false; button.textContent = label; }
});

$('#storage-refresh')?.addEventListener('click', preview);
addEventListener('hashchange', () => setTimeout(preview, 50));
setTimeout(preview, 300);

// ---------- Database: this computer or a cloud Postgres ----------
const kind = () => document.querySelector('input[name="database-kind"]:checked')?.value ?? 'local';
let databaseStatus = null;
function showDatabaseFields() {
  const cloud = kind() === 'cloud';
  $('#database-cloud').hidden = !cloud;
  $('#database-test').hidden = !cloud;
  const same = databaseStatus && kind() === databaseStatus.chosen && (kind() === 'local' || !$('#database-url').value.trim());
  $('#database-save').disabled = !databaseStatus?.canChange || !!same || (cloud && !$('#database-url').value.trim());
  $('#database-save').textContent = cloud ? ($('#database-copy').checked ? 'Copy my data and use the cloud' : 'Use the cloud database') : 'Use this computer';
}
async function loadDatabase() {
  try {
    databaseStatus = await request('/api/workspace/database/status');
    const where = databaseStatus.active === 'cloud' ? 'in the cloud (' + databaseStatus.host + ')' : 'on this computer';
    let text = 'Your data is saved ' + where + '.';
    if (databaseStatus.restartNeeded) text += ' Restart Scraper to switch to ' + (databaseStatus.chosen === 'cloud' ? 'the cloud database' : 'this computer') + '.';
    if (databaseStatus.fromEnvironment) text += ' Chosen by SCRAPER_DATABASE_URL in your settings file.';
    if (databaseStatus.error) text += ' ' + databaseStatus.error;
    $('#database-status').textContent = text;
    $('#database-summary').textContent = databaseStatus.active === 'cloud' ? 'Cloud' : 'This computer';
    if (databaseStatus.active === 'cloud') $('#database-where').textContent = 'Data saved in the cloud';
    const radio = document.querySelector('input[name="database-kind"][value="' + databaseStatus.chosen + '"]');
    if (radio) radio.checked = true;
    if (!databaseStatus.canChange) for (const input of document.querySelectorAll('#database-editor input')) input.disabled = true;
  } catch (error) { $('#database-status').textContent = error.message; }
  showDatabaseFields();
}
for (const input of document.querySelectorAll('input[name="database-kind"], #database-copy')) input.addEventListener('change', showDatabaseFields);
$('#database-url')?.addEventListener('input', showDatabaseFields);
$('#database-test')?.addEventListener('click', async () => {
  const button = $('#database-test'), result = $('#database-result');
  button.disabled = true; result.textContent = 'Connecting…';
  try {
    const check = await request('/api/workspace/database/test', 'POST', { url: $('#database-url').value.trim() });
    result.textContent = 'Connected to ' + check.host + ' (Postgres ' + check.version.split(' ')[0] + '). ' +
      (check.state === 'empty' ? 'It is empty and ready.' : check.state === 'scraper' ? 'It already has Scraper data (' + check.records + ' records). Turn off copying to use it as it is.' : 'It has other tables. Choose an empty database.');
  } catch (error) { result.textContent = error.message; }
  finally { button.disabled = false; }
});
$('#database-save')?.addEventListener('click', async () => {
  const cloud = kind() === 'cloud', copy = $('#database-copy').checked, result = $('#database-result'), button = $('#database-save');
  const question = cloud ? (copy ? 'Copy all your data to the cloud database and use it from the next start? Your data on this computer is kept.' : 'Use the cloud database from the next start? Data on this computer is kept but not used.') : 'Use the database on this computer from the next start? Data in the cloud is kept but not used.';
  if (!confirm(question)) return;
  button.disabled = true; result.textContent = cloud && copy ? 'Copying your data… this can take a few minutes.' : 'Saving…';
  try {
    const done = await request('/api/workspace/database/use', 'POST', cloud ? { kind: 'cloud', url: $('#database-url').value.trim(), copy, consent: true } : { kind: 'local', consent: true });
    const message = (done.copied ? 'Copied ' + done.copied.rows.toLocaleString() + ' rows. ' : '') + (done.restartNeeded ? 'Restart Scraper to finish switching.' : 'Saved.');
    result.textContent = message; notify(message);
    $('#database-url').value = '';
  } catch (error) { result.textContent = error.message; notify(error.message, true); }
  finally { await loadDatabase(); }
});
setTimeout(loadDatabase, 300);
