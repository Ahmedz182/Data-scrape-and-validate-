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
