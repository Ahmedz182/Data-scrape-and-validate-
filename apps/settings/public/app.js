const $ = selector => document.querySelector(selector);
const form = $('#profile-form');
const names = { openai: 'OpenAI', anthropic: 'Claude', gemini: 'Gemini' };
const cliNames = { openai: 'Codex CLI', anthropic: 'Claude Code', gemini: 'Gemini CLI' };
const variables = { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY' };
const messages = {
  authenticated: 'Sign-in was confirmed by the provider.', credential_missing: 'Add an API key or configure its environment variable.',
  executable_missing: 'The CLI was not found at this location.', authentication_failed: 'Sign-in could not be confirmed. Sign in through the CLI, or check your API key.',
  model_unavailable: 'This model could not be found for the account.', request_blocked: 'The check could not complete. Check your connection and try again.',
  auth_check_unavailable: 'This CLI has no separate sign-in check. Use a live test after signing in through Gemini CLI.',
  live_passed: 'The model returned the expected price with valid source evidence.', live_failed: 'The live extraction did not pass. Check the model, CLI compatibility and account access.',
  disabled: 'Enable and save this connection before running a live test.', cancelled: 'The running check was cancelled.',
  cli_incompatible: 'This CLI version or model cannot run with the required restrictions. Update the CLI or choose a compatible model.',
  network_unavailable: 'The provider could not be reached. Check network access before retrying.',
  sandbox_blocked: 'A local security restriction blocked the CLI. Its protections were left enabled.'
};
const errors = { offering_expired:'This camp or offering has only past dates. No new record was created.', past_start_unconfirmed:'This start date is in the past. Confirm a current or future end date before creating the record.', session_expired:'This published session has ended. It is excluded from current offers; existing history is retained.', model_list_unavailable:'Could not load account models. Check the API key, account access and connection.', credential_missing:'Add your API key before loading account models.', draft_source_unavailable: 'The saved source could not be read or verified. Choose another capture or collect the page again.', draft_source_mismatch: 'The saved page text does not match this draft. Re-run extraction from a verified capture before relying on this evidence.', draft_quote_missing: 'This quotation is missing from the saved page text. Re-run extraction and check the source.', renderer_not_configured: 'Provision the isolated browser runtime before enabling JavaScript rendering.', renderer_changed: 'The browser runtime changed or is unavailable. Start a new crawl with the current runtime.', not_found: 'This action needs the updated local server. Restart the app and reconnect using the private launch file.', request_too_large: 'This request is too large. Use a smaller file.', crawl_busy: 'A crawl is already running for this provider, or the app is busy. Wait or cancel it first.', provider_archived: 'Restore this provider in Catalog before starting a crawl.', website_url_invalid: 'Enter a public HTTPS website URL without embedded credentials.', profile_changed: 'This connection changed elsewhere. Select it again to reload before saving.', verification_busy: 'A check is already running. Wait or cancel it first.',
  live_consent_required: 'Confirm the live test before continuing.', profile_disabled: 'Enable and save this connection first.', session_live_limit: 'This app session has reached its live-test limit. Restart the app to run more tests.',
  catalog_busy: 'Catalog extraction is running for this provider. Try again when it finishes.', document_runtime_changed: 'The document reader changed since this scan started. Start a new scan.', json_required: 'The request was not sent as JSON. Refresh and try again.', local_access_required: 'Open Scraper from this computer’s local address.', verification_missing: 'This check is no longer available. Run it again.', api_profile_required: 'Keys can only be added to API connections.', invalid_credential: 'This key contains invalid characters.', firecrawl_response_too_large: 'Firecrawl returned a page that is too large to save.', workspace_changed: 'This record changed elsewhere. Refresh before trying again.', invalid_request: 'Check the fields and try again.', session_required: 'Reconnect using the private launch file.', origin_rejected: 'Open the settings screen from the local app address.' };
let state = { profiles: [], discovery: [] };
let modelsLoading=false;
const accountModelChoices=new Map();
// Models shown as soon as a provider is chosen, before the account list loads.
// Only names that stay valid are listed: Claude's published model IDs and Google's
// "-latest" aliases. OpenAI's list always comes from the account.
const builtInModels={
  anthropic:[{id:'claude-sonnet-5-6',label:'Claude Sonnet 5.6 · fast and accurate'},{id:'claude-opus-5-6',label:'Claude Opus 5.6 · most capable'},{id:'claude-fable-5-2',label:'Claude Fable 5.2'},{id:'claude-haiku-5-5',label:'Claude Haiku 5.5 · fastest, lowest cost'}],
  gemini:[{id:'gemini-flash-latest',label:'Gemini Flash (latest) · fast and accurate'},{id:'gemini-pro-latest',label:'Gemini Pro (latest) · most capable'},{id:'gemini-flash-lite-latest',label:'Gemini Flash-Lite (latest) · lowest cost'}],
  openai:[]
};
const versionOf=id=>(id.match(/\d+(?:[.-]\d+)*/)?.[0]??'0').split(/[.-]/).map(Number);
const newer=(a,b)=>{const x=versionOf(a.id),y=versionOf(b.id);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(y[i]??0)-(x[i]??0);if(d)return d;}return a.id.length-b.id.length;};
const specialised=/audio|realtime|search|image|transcribe|tts|whisper|embed|moderation|vision|instruct|preview|exp|codex|computer|deep-research|live|thinking|-\d{4}-\d{2}-\d{2}$|\d{8}$/i;
// The model picked automatically: a balanced, current general-purpose model.
function recommendedModel(name,models){
  if(!models.length)return null;
  const plain=models.filter(m=>!specialised.test(m.id));
  const pick=(test)=>plain.filter(m=>test.test(m.id)).sort(newer)[0];
  if(name==='anthropic')return pick(/sonnet/)??pick(/opus/)??plain[0]??models[0];
  if(name==='gemini')return plain.find(m=>m.id==='gemini-flash-latest')??pick(/flash(?!-lite)/)??pick(/pro/)??plain[0]??models[0];
  return pick(/^gpt-\d(?!.*(?:mini|nano|oss))/i)??pick(/^gpt-/)??pick(/^o\d/)??plain[0]??models[0];
}
let selected = null;
let dirty = false;
let feedbackTimer;
const watching = new Set();

function notify(message, error = false) {
  const area = $('#feedback'); area.textContent = message; area.className = 'feedback' + (error ? ' error' : ''); area.hidden = false;
  clearTimeout(feedbackTimer); feedbackTimer = setTimeout(() => { area.hidden = true; }, 6500);
}
async function request(path, method = 'GET', body) {
  const response = await fetch(path, { method, credentials: 'same-origin', ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  // Proxies, crashes and size limits can answer with non-JSON; never surface a parser error.
  let data = {};
  try { data = await response.json(); } catch { if (response.ok) throw new Error('The app sent an unreadable response. Refresh and try again.'); }
  if (!response.ok) {
    if (response.status === 401) { $('#key-summary').hidden=true; $('#workbench').hidden = true; $('#connections-heading').hidden = true; $('#workspace').hidden = true; $('#session-gate').hidden = false; }
    throw new Error(errors[data.error] && !(data.error === 'invalid_request' && data.message) ? errors[data.error] : data.message ?? errors[data.error] ?? 'The app could not complete this request.');
  }
  return data;
}
const provider = () => form.elements.provider.value;
const kind = () => form.elements.kind.value;
const connectionName = entry => entry.profile.kind === 'cli' ? cliNames[entry.profile.provider] : names[entry.profile.provider] + ' API';
function markDirty() { dirty = true; $('#dirty-label').hidden = false; $('#save-status').textContent = 'Save changes before checking this connection.'; renderChecks(); }
function setBadge(element, text, status = 'neutral') { element.textContent = text; element.className = 'badge ' + status; }

$('#key-summary').addEventListener('click',event=>{
  const target=event.target.closest('button')?.dataset.target;
  if(!target)return;
  const heading=document.getElementById(target);
  heading.tabIndex=-1;
  heading.focus({preventScroll:true});
  heading.scrollIntoView({block:'start'});
});
// Show a fixed mask for configured credentials. Actual secrets never return to the browser.
function keyIndicator(input,status,source,emptyHint){
  const pending=!!input.value.trim();
  const stored=source==='session'||source==='environment';
  status.setAttribute('role','status');
  status.className='key-indicator '+(pending?'pending':stored?'present':'missing');
  status.textContent=pending?'Entered · save to apply':source==='session'?'Added for this session':
    source==='environment'?'Available from local settings':source==='unknown'?'Save to check this key':'Not added';
  input.placeholder=stored?'••••••••  Key added · paste to replace':emptyHint;
  input.setAttribute('aria-describedby',status.id);
  const summary=$({'api-key':'#ai-summary','geocoding-key':'#place-summary','firecrawl-key':'#fire-summary'}[input.id]);
  const cli=input.id==='api-key' && kind()==='cli';
  summary.textContent=cli?'CLI subscription':status.textContent;
  summary.className=cli?'key-indicator':status.className;
  if(input.id==='geocoding-key')$('#place-service').textContent=$('#geocoding-provider').selectedOptions[0].textContent;
}
function apiKeySource(){
  if(kind()!=='api')return 'missing';
  const name=form.elements.credentialEnv.value;
  if(selected?.profile.kind==='api'&&name===selected.profile.credentialEnv && selected.profile.provider===provider())
    return selected.credentialSource??'unknown';
  return name===variables[provider()]?state.apiKeySources?.[provider()]??'missing':'unknown';
}
function renderList() {
  $('#profile-count').textContent = String(state.profiles.length);
  const list = $('#profile-list'); list.replaceChildren();
  if (!state.profiles.length) { const p = document.createElement('p'); p.className = 'empty-list'; p.textContent = 'No connections yet. Add an API key or connect a CLI subscription.'; list.append(p); }
  for (const entry of state.profiles) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'profile-button' + (selected?.profile.id === entry.profile.id ? ' selected' : '');
    const mark = document.createElement('span'); mark.className = 'provider-letter ' + (entry.profile.provider === 'anthropic' ? 'claude' : entry.profile.provider); mark.textContent = names[entry.profile.provider][0];
    const text = document.createElement('span'); const title = document.createElement('strong'); title.textContent = entry.profile.id;
    const detail = document.createElement('small'); detail.textContent = connectionName(entry) + ' · ' + (entry.activeOperation ? 'Checking…' : entry.profile.enabled ? 'Enabled' : 'Off');
    if(entry.profile.kind==='api')detail.textContent+=' · '+(entry.credentialSource==='session'?'Session key':entry.credentialSource==='environment'?'Key configured':'Key needed');
    text.append(title, detail); button.append(mark, text);
    button.addEventListener('click', () => {
      if (dirty && !window.confirm('Discard unsaved connection changes?')) return;
      selectProfile(entry);
    }); list.append(button);
  }
}
function updateModelChoices(){
  const picker=$('#model'),stamp=provider()+':'+kind(),discovered=state.discovery.find(item=>item.provider===provider());
  const saved=selected?.profile.provider===provider()&&selected?.profile.kind===kind()?selected.profile.model:'';
  // Keep only a model the person picked themselves; otherwise follow the recommendation.
  if(picker.dataset.connection!==stamp)delete picker.dataset.picked;
  const current=picker.dataset.picked||saved;
  const loaded=accountModelChoices.get(provider());
  const listed=kind()==='api'?[...(loaded??discovered?.apiModels??[]),...builtInModels[provider()]]:(discovered?.models??[{id:'default',label:'CLI default · use your signed-in account'}]);
  const models=[...new Map(listed.map(m=>[m.id,m])).values()];
  const best=kind()==='api'?recommendedModel(provider(),models):null;
  if(best){models.splice(models.indexOf(best),1);models.unshift({...best,label:(best.label??best.id)+' · Recommended'});}
  if(saved&&!models.some(m=>m.id===saved))models.unshift({id:saved,label:saved+' · saved connection'});
  if(current&&!models.some(m=>m.id===current))models.unshift({id:current,label:current+' · your choice'});
  picker.replaceChildren();
  if(!models.length){const option=document.createElement('option');option.value='';option.textContent=modelsLoading?'Loading your account’s models…':'Add your API key to see models';picker.append(option);}
  for(const model of models){const option=document.createElement('option');option.value=model.id;option.textContent=model.label??model.id;picker.append(option);}
  picker.dataset.connection=stamp;picker.value=models.some(m=>m.id===current)?current:models[0]?.id??'';
  $('#load-models').textContent=kind()==='api'?'Refresh models':'Refresh CLI models';
  $('#model-hint').textContent=kind()!=='api'?(discovered?.modelSource??'CLI default')+'. Sign-in and model compatibility are checked separately.'
    :modelsLoading?'Loading the models on your account…'
    :loaded?'Showing '+loaded.length+' models from your account. The recommended one is chosen for you; pick another any time.'
    :models.length?'Recommended model chosen for you. Your account’s full list loads automatically once a key is added.'
    :'Paste your API key above. Your account’s models load automatically; listing them doesn’t use credits.';
}
function updateMode() {
  const isApi = kind() === 'api';
  $('#api-fields').hidden = !isApi; $('#cli-fields').hidden = isApi; $('#credential-env-label').hidden = !isApi;
  $('#executable').required = !isApi; form.elements.credentialEnv.required = isApi;
  form.elements.maxOutputTokens.disabled = !isApi;
  updateModelChoices();
  const found = state.discovery.find(item => item.provider === provider())?.executable;
  $('#use-detected').disabled = false;
  $('#use-detected').textContent = 'Rescan installed CLIs';
  const executable=$('#executable'),changed=executable.dataset.provider!==provider();
  if(!isApi&&(!executable.value||(changed&&!(selected?.profile.kind==='cli'&&selected.profile.provider===provider())))&&found){executable.value=found;delete executable.dataset.manual;}
  else if(!isApi&&changed&&!found&&(!selected||selected.profile.provider!==provider()))executable.value='';
  executable.dataset.provider=provider();
  $('#cli-hint').textContent=found?'Detected automatically. The CLI uses its own saved sign-in; no subscription token is needed.':'CLI not found in standard installation folders. Install it and rescan, or choose an existing executable location.';
  $('#executable').placeholder = '/absolute/path/to/' + ({ openai: 'codex', anthropic: 'claude', gemini: 'gemini' }[provider()]);
  if (!selected) {
    if(form.elements.credentialEnv.dataset.provider!==provider())form.elements.credentialEnv.value = variables[provider()];
    if (!$('#profile-id').dataset.touched) {
      const base = ({ openai: 'openai', anthropic: 'claude', gemini: 'gemini' }[provider()]) + '-' + kind();
      let name = base, n = 2; while (state.profiles.some(entry => entry.profile.id === name)) name = base + '-' + n++;
      $('#profile-id').value = name;
    }
  }
}
function selectProfile(entry) {
  selected = entry; dirty = false; form.reset(); delete form.elements.credentialEnv.dataset.provider; $('#api-key').value = ''; delete $('#profile-id').dataset.touched; delete $('#model').dataset.picked;
  if (entry) {
    const p = entry.profile;
    for (const name of ['id', 'model', 'provider', 'kind', 'maxCalls', 'maxOutputTokens']) form.elements[name].value = p[name];
    form.elements.enabled.checked = p.enabled; form.elements.timeoutSeconds.value = p.timeoutMs / 1000;
    form.elements.inputKB.value = p.maxInputBytes / 1000; form.elements.responseKB.value = p.maxResponseBytes / 1000;
    if (p.kind === 'api') form.elements.credentialEnv.value = p.credentialEnv; else form.elements.executable.value = p.executable;
  }
  $('#profile-id').readOnly = !!entry; $('#dirty-label').hidden = true;
  $('#editor-kicker').textContent = entry ? connectionName(entry) : 'New connection';
  $('#editor-title').textContent = entry ? entry.profile.id : 'Add an AI account';
  $('#save-status').textContent = entry ? 'Changes stay on this computer.' : 'Sign-in checks don’t run automatically.';
  updateMode(); form.elements.credentialEnv.dataset.provider=provider(); renderList(); renderChecks(); autoLoadModels();
}
function renderChecks() {
  const current = selected?.currentVerifications ?? [];
  const active = selected?.activeOperation;
  const ready = selected?.readiness.ready;
  $('#check-auth').disabled = !selected || dirty || !!active || !ready;
  $('#check-live').disabled = !selected || dirty || !!active || !ready || !selected.profile.enabled;
  $('#cancel-check').hidden = !active; $('#cancel-check').dataset.operation = active ?? '';
  const source=apiKeySource();
  $('#forget-key').hidden = !selected || selected.profile.kind!=='api' || source!=='session' || dirty;
  keyIndicator($('#api-key'),$('#key-status'),source,'Paste your API key');
  for (const mode of ['authentication', 'live']) {
    const key = mode === 'authentication' ? 'auth' : 'live';
    const result = current.find(item => item.kind === mode);
    setBadge($('#' + key + '-badge'), result ? result.status === 'passed' ? 'Last check passed' : 'Not confirmed' : key === 'auth' ? 'Not checked' : 'Not run', result?.status ?? 'neutral');
    $('#' + key + '-status').textContent = !selected ? 'Save a connection to check ' + (key === 'auth' ? 'sign-in.' : 'live extraction.')
      : dirty ? 'Save your changes before checking.' : !ready ? (kind() === 'api' ? 'Add a key, then save this connection.' : 'The CLI location is unavailable. Update it before checking.')
      : result ? messages[result.code] : key === 'live' && !selected.profile.enabled ? 'Enable and save this connection to run a live test.'
      : key === 'auth' ? 'Check the selected account without generating a response.' : 'Test a made-up camp price with your selected model.';
  }
  if (active) { setBadge($('#auth-badge'), 'Check running', 'running'); $('#check-auth').textContent = 'Checking…'; watchOperation(active); }
  else $('#check-auth').textContent = 'Check sign-in';
  const history = $('#history-list'); history.replaceChildren();
  for (const result of selected?.verifications ?? []) {
    const li = document.createElement('li'); li.textContent = (result.kind === 'live' ? 'Live test' : 'Sign-in') + ' · ' + (result.status === 'passed' ? 'Passed' : 'Not confirmed');
    const time = document.createElement('time'); time.textContent = new Date(result.checkedAt).toLocaleString(); li.append(time); history.append(li);
  }
  if (!history.children.length) { const li = document.createElement('li'); li.textContent = 'No checks recorded for these settings.'; history.append(li); }
}
async function refresh(selectId) {
  state = await request('/api/state'); $('#workspace').hidden = !(location.hash === '#connections' || (!location.hash && location.pathname === '/settings')); $('#session-gate').hidden = true;
  if (selectId) selectProfile(state.profiles.find(entry => entry.profile.id === selectId) ?? null);
  else if (selected) {
    const actual = state.profiles.find(entry => entry.profile.id === selected.profile.id);
    if (actual?.configurationHash === selected.configurationHash) selected = actual;
    else if (!dirty) { markDirty(); notify(errors.profile_changed, true); }
  }
  renderList(); updateMode(); renderChecks();
  return state;
}
async function watchOperation(id) {
  if (watching.has(id)) return; watching.add(id);
  try {
    let operation;
    do {
      await new Promise(resolve => setTimeout(resolve, 700));
      operation = await request('/api/verifications/' + id);
      await refresh();
    } while (operation.state === 'running');
    notify(operation.result?.status === 'passed' ? (operation.kind === 'live' ? 'Live extraction verified.' : 'Sign-in verified.') : messages[operation.result?.code] ?? 'The check could not be completed.', operation.result?.status === 'failed');
  } catch (error) { notify(error.message, true); }
  finally { watching.delete(id); }
}
async function startCheck(kind, consent = false) {
  if (!selected || dirty) return;
  try {
    const result = await request('/api/verifications', 'POST', { profileId: selected.profile.id, configurationHash: selected.configurationHash, kind, consent });
    selected.activeOperation = result.id; renderChecks(); watchOperation(result.id);
  } catch (error) { notify(error.message, true); }
}
form.addEventListener('input', event => { if (event.target.id === 'profile-id') event.target.dataset.touched = '1'; markDirty(); });
form.addEventListener('change', event => { if (['provider', 'kind'].includes(event.target.name)) { $('#api-key').value = '';
  form.elements.credentialEnv.value=selected?.profile.kind==='api'&&selected.profile.provider===provider()?selected.profile.credentialEnv:variables[provider()];
  form.elements.credentialEnv.dataset.provider=provider();
  updateMode();renderChecks(); } });
form.addEventListener('submit', async event => {
  event.preventDefault(); if (!form.reportValidity()) return;
  const button = $('#save-profile'); button.disabled = true; button.textContent = 'Saving…';
  const secret = $('#api-key').value.trim();
  const profile = { id: form.elements.id.value, provider: provider(), kind: kind(), model: form.elements.model.value.trim(), enabled: form.elements.enabled.checked,
    timeoutMs: Number(form.elements.timeoutSeconds.value) * 1000, maxCalls: Number(form.elements.maxCalls.value), maxInputBytes: Number(form.elements.inputKB.value) * 1000,
    maxResponseBytes: Number(form.elements.responseKB.value) * 1000, maxOutputTokens: Number(form.elements.maxOutputTokens.value),
    ...(kind() === 'api' ? { credentialEnv: form.elements.credentialEnv.value } : { executable: form.elements.executable.value.trim() }) };
  try {
    const saved = await request('/api/profiles', 'PUT', { profile, expectedConfigurationHash: selected?.configurationHash ?? null });
    selected = { profile, ...saved, verifications: [], currentVerifications: [], readiness: { ready: false }, activeOperation: null }; $('#profile-id').readOnly = true;
    if (secret && profile.kind === 'api') await request('/api/credentials', 'POST', { profileId: profile.id, configurationHash: saved.configurationHash, secret });
    $('#api-key').value='';
    dirty = false; await refresh(profile.id);
    const message=profile.kind==='api'?(apiKeySource()==='session'?'Saved. Key added for this session.':apiKeySource()==='environment'?'Saved. Using the key from local settings.':'Saved. Add an API key to use this connection.'):'Saved. You can check this connection now.';
    $('#save-status').textContent=message;notify(message);
  } catch (error) { $('#save-status').textContent='Save failed. '+error.message;notify(error.message, true); }
  finally { button.disabled = false; button.textContent = 'Save connection'; }
});
$('#add-profile').addEventListener('click', () => { if (!dirty || window.confirm('Discard unsaved connection changes?')) { selectProfile(null); $('#profile-id').focus(); } });
$('#use-detected').addEventListener('click',async()=>{try{state.discovery=await request('/api/discovery');const found=state.discovery.find(item=>item.provider===provider())?.executable;if(found){$('#executable').value=found;markDirty();}updateMode();notify(found?'Installed CLI detected.':'CLI not found. Install it, then rescan.');}catch(e){notify(e.message,true);}});
async function loadModels(automatic=false){
 const requestedProvider=provider(),requestedKind=kind(),requestedKey=$('#api-key').value;
 const button=$('#load-models'),before=$('#model').value;button.disabled=true;button.textContent='Loading models…';
 modelsLoading=requestedKind==='api';if(modelsLoading)updateModelChoices();
 try{if(requestedKind==='cli')state.discovery=await request('/api/discovery');else{const result=await request('/api/models','POST',{provider:requestedProvider,credentialEnv:form.elements.credentialEnv.value,secret:requestedKey});if(provider()!==requestedProvider||kind()!==requestedKind||$('#api-key').value!==requestedKey)return;accountModelChoices.set(requestedProvider,result.models);if(!automatic&&!result.models.length)notify('No compatible models were returned for this account.',true);else if(!automatic&&result.truncated)notify('Showing the first returned models. Additional account models may exist.');}}
 catch(e){if(!automatic)notify(e.message,true);}
 finally{modelsLoading=false;button.disabled=false;updateMode();if(!automatic&&before!==$('#model').value)markDirty();}
}
// Load the account's models on its own whenever a key is available for the chosen provider.
$('#model').addEventListener('change',()=>{$('#model').dataset.picked=$('#model').value;});
function autoLoadModels(){
 clearTimeout(autoLoadModels.timer);
 if(kind()!=='api'||accountModelChoices.has(provider()))return;
 const key=$('#api-key').value.trim(),source=apiKeySource();
 if(key.length<20&&source!=='environment'&&source!=='session')return;
 autoLoadModels.timer=setTimeout(()=>loadModels(true),key?600:0);
}
$('#load-models').addEventListener('click',()=>{if(kind()==='api')accountModelChoices.delete(provider());loadModels(false);});
$('#api-key').addEventListener('input',()=>{accountModelChoices.delete(provider());autoLoadModels();});
for(const input of form.querySelectorAll('input[name=provider],input[name=kind]'))input.addEventListener('change',autoLoadModels);
$('#forget-key').addEventListener('click', async () => {
  if (!selected || dirty) return;
  try { await request('/api/credentials', 'POST', { profileId: selected.profile.id, configurationHash: selected.configurationHash, secret: '' }); await refresh(); notify('The session key was forgotten.'); }
  catch (error) { notify(error.message, true); }
});
$('#check-auth').addEventListener('click', () => startCheck('authentication'));
$('#check-live').addEventListener('click', () => {
  if (!selected) return;
  $('#live-provider-name').textContent = connectionName(selected) + ' (' + selected.profile.model + ')';
  $('#live-consent').checked = false; $('#confirm-live').disabled = true; $('#live-dialog').showModal();
});
$('#live-consent').addEventListener('change', event => { $('#confirm-live').disabled = !event.target.checked; });
$('#live-dialog').addEventListener('close', () => { if ($('#live-dialog').returnValue === 'run' && $('#live-consent').checked) startCheck('live', true); });
$('#cancel-check').addEventListener('click', async event => { try { await request('/api/verifications/' + event.target.dataset.operation + '/cancel', 'POST', {}); notify('Cancelling the running check…'); } catch (error) { notify(error.message, true); } });
$('#retry-session').addEventListener('click', () => initialize());
async function initialize() {
  try {
    await refresh();
    if(!dirty)selectProfile(state.profiles.find(p=>p.profile.id===selected?.profile.id)??state.profiles[0]??null);
    $('#key-summary').hidden=false;
    await Promise.all([loadGeocoding(),loadFirecrawl()]);
  }
  catch (error) { if (!$('#session-gate').hidden) return; notify('Could not reach the local app. Start it and reload this page.', true); }
}
export { request, notify, initialize as initializeConnections };

let geocodingState=null,geocodingDirty=false,geocodingRunning=false;
const geoForm=$('#geocoding-form');
function geoReadiness(){
 const ready=geocodingState?.config.enabled&&geocodingState?.credentialReady&&!geocodingDirty;
 $('#run-geocoding').disabled=!ready||!$('#geocoding-catalog-provider').value||geocodingRunning;
 $('#forget-geocoding').hidden=geocodingState?.credentialSource!=='session';
 $('#forget-geocoding').disabled=geocodingDirty||geocodingRunning;
 $('#save-geocoding').disabled=geocodingRunning;
 setBadge($('#geocoding-badge'),geocodingDirty?'Unsaved':!geocodingState?.config.enabled?'Off':geocodingState?.credentialReady?'Ready':'Key needed',ready?'success':'neutral');
}
function geocodingProviderFields(){
 const google=$('#geocoding-provider').value==='google_places',input=$('#geocoding-key');
 $('#geocoding-key-label').textContent=google?'Google Places API key':'OpenCage API key';
 $('#geocoding-env-name').textContent=google?'GOOGLE_PLACES_API_KEY':'OPENCAGE_API_KEY';
 input.pattern=google?'[A-Za-z0-9_\\-]{20,256}':'[A-Za-z0-9]{32}';input.placeholder=google?'Paste your Google Maps Platform API key':'Paste your 32-character OpenCage key';
 $('#geocoding-account-link').href=google?'https://console.cloud.google.com/google/maps-apis/credentials':'https://opencagedata.com/users/sign_up';
 $('#google-geocoding-note').hidden=!google;$('#opencage-geocoding-note').hidden=google;
}
$('#geocoding-provider').addEventListener('change',()=>{$('#geocoding-key').value='';geocodingProviderFields();geoKeyIndicator();});
function geoKeyIndicator(){
 const input=$('#geocoding-key'),choice=$('#geocoding-provider').value;
 keyIndicator(input,$('#geocoding-key-status'),choice===geocodingState?.config.provider?geocodingState.credentialSource:'unknown',
   choice==='google_places'?'Paste your Google Maps Platform API key':'Paste your 32-character OpenCage key');
}
function renderGeocoding(saved){
 geocodingState=saved;geocodingDirty=false;$('#geocoding-provider').value=saved.config.provider;geocodingProviderFields();
 $('#geocoding-key').value='';$('#geocoding-enabled').checked=saved.config.enabled;$('#geocoding-limit').value=saved.config.maxCallsPerRun;
 geoKeyIndicator();
 $('#geocoding-save-status').textContent=!saved.config.enabled?'Off. Enable and save to use automatic address lookups.':saved.credentialReady?'Saved. Missing coordinates will be looked up before quality checks.':'Saved. Add an API key to start looking up coordinates.';
 geoReadiness();
}
async function loadGeocoding(){
 if(geocodingDirty||geocodingRunning)return;
 const [saved,workspace]=await Promise.all([request('/api/workspace/geocoding'),request('/api/workspace/state')]);
 if(geocodingDirty||geocodingRunning)return;
 renderGeocoding(saved);const picker=$('#geocoding-catalog-provider'),selected=picker.value;picker.replaceChildren(new Option('Choose a saved provider',''));
 for(const p of workspace.records.filter(r=>r.kind==='provider'&&!r.effectiveDiscarded))picker.add(new Option(String(p.fields.name),p.id));
 picker.value=selected;geoReadiness();
}
geoForm.addEventListener('input',()=>{geocodingDirty=true;geoKeyIndicator();$('#geocoding-save-status').textContent='Save changes before updating locations.';geoReadiness();});
geoForm.addEventListener('submit',async event=>{
 event.preventDefault();if(!geoForm.reportValidity())return;
 const secret=$('#geocoding-key').value.trim();$('#save-geocoding').disabled=true;
 try{const saved=await request('/api/workspace/geocoding','PUT',{config:{provider:$('#geocoding-provider').value,enabled:$('#geocoding-enabled').checked,maxCallsPerRun:Number($('#geocoding-limit').value)},expectedConfigurationHash:geocodingState?.configurationHash??null,...(secret?{secret}:{})});renderGeocoding(saved);notify('Geocoding connection saved on this computer.');}
 catch(e){$('#geocoding-save-status').textContent=e.message;notify(e.message,true);}
 finally{geoReadiness();}
});
$('#reload-geocoding').addEventListener('click',async()=>{if(geocodingRunning)return;geocodingDirty=false;$('#geocoding-key').value='';try{await loadGeocoding();}catch(e){notify(e.message,true);}});
$('#forget-geocoding').addEventListener('click',async()=>{try{renderGeocoding(await request('/api/workspace/geocoding/forget','POST',{expectedConfigurationHash:geocodingState.configurationHash}));notify('The geocoding session key was forgotten.');}catch(e){notify(e.message,true);}});
$('#geocoding-catalog-provider').addEventListener('change',geoReadiness);
$('#run-geocoding').addEventListener('click',async()=>{
 if($('#run-geocoding').disabled)return;geocodingRunning=true;geoReadiness();$('#geocoding-run-status').textContent='Updating saved data and checking quality…';
 try{const result=await request('/api/workspace/catalog/extract','POST',{providerId:$('#geocoding-catalog-provider').value,consent:true});const g=result.geocoding;$('#geocoding-run-status').textContent=(g?'Coordinate lookup: '+g.state+' · '+g.updated+' updated · '+g.preserved+' preserved · '+g.review+' need review · '+g.calls+' API requests. ':'')+'Quality: '+result.quality.state+'. '+(g?.warnings??[]).join(' ');}
 catch(e){$('#geocoding-run-status').textContent=e.message;notify(e.message,true);}
 finally{geocodingRunning=false;geoReadiness();}
});
let firecrawlSource='missing';
function firecrawlKeyIndicator(){
 keyIndicator($('#firecrawl-key'),$('#firecrawl-key-status'),firecrawlSource,'Paste your Firecrawl API key');
}
$('#firecrawl-key').addEventListener('input',firecrawlKeyIndicator);
function renderFirecrawl(saved){
 firecrawlSource=saved.credentialSource;
 setBadge($('#firecrawl-badge'),saved.credentialReady?'Ready':'Off',saved.credentialReady?'success':'neutral');
 $('#firecrawl-key').value='';$('#forget-firecrawl').hidden=saved.credentialSource!=='session';
 firecrawlKeyIndicator();
 $('#firecrawl-save-status').textContent=saved.credentialReady?'On. Blocked pages will be retried through Firecrawl.':'Off. Add a key to retry blocked pages through Firecrawl.';
}
async function loadFirecrawl(){
 try{
  const saved=await request('/api/workspace/firecrawl');
  if(!$('#firecrawl-key').value)renderFirecrawl(saved);
 }catch(e){$('#fire-summary').textContent='Unavailable';notify(e.message,true);}
}
$('#firecrawl-form').addEventListener('submit',async event=>{
 event.preventDefault();const secret=$('#firecrawl-key').value.trim();if(!secret){notify('Paste a Firecrawl API key first.',true);return;}
 $('#save-firecrawl').disabled=true;
 try{renderFirecrawl(await request('/api/workspace/firecrawl','PUT',{secret}));notify('Firecrawl key added for this session.');}
 catch(e){$('#firecrawl-save-status').textContent=e.message;notify(e.message,true);}
 finally{$('#save-firecrawl').disabled=false;}
});
$('#forget-firecrawl').addEventListener('click',async()=>{try{renderFirecrawl(await request('/api/workspace/firecrawl/forget','POST',{}));notify('The session key was removed.');}catch(e){notify(e.message,true);}});
