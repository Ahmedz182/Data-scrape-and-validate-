import { request, notify } from './app.js';
import { el, panel, run } from './ui-kit.js';

const api = (path, method = 'GET', body) => request('/api/workspace/' + path, method, body);

// Use AI templates (including rules imported from a file) as extra checks.
export function templateRuleSettings(root){
  const section=panel('Your template rules',root);
  section.id='template-rules';
  section.append(el('p','Turn on a template to check every scan against its required details. Anything missing shows on Quality and stays on hold.'));
  const list=el('div',undefined,'template-rule-list');
  section.append(list);
  const show=(templates)=>{
    if(!list.isConnected)return;
    list.replaceChildren();
    if(!templates.length){
      const empty=el('p','No templates yet. ');
      const link=el('a','Make rules from a file');link.href='#recipes';
      empty.append(link,document.createTextNode(' on AI templates, then turn them on here.'));
      list.append(empty);return;
    }
    for(const t of templates){
      const row=el('div',undefined,'template-rule');
      const label=el('label',undefined,'check-row');
      const box=el('input');box.type='checkbox';box.checked=t.enabled;
      box.disabled=!t.checks.length;
      label.append(box,el('span','Check scans against “'+t.name+'”'));
      row.append(label);
      const notes=[];
      if(t.checks.length)notes.push('Checks '+t.checks.map(c=>c.label.toLowerCase()).join(', ')+'.');
      if(t.unchecked.length)notes.push((t.checks.length?'Not checked automatically: ':'None of its required details match catalog fields, so it cannot check scans: ')+t.unchecked.map(f=>f.replace(/_/g,' ')).join(', ')+'.');
      if(!t.checks.length&&!t.unchecked.length)notes.push('This template has no required details to check.');
      row.append(el('p',notes.join(' '),'field-note'));
      box.addEventListener('change',()=>run(async()=>{
        box.disabled=true;
        try{show((await api('rule-checks','PUT',{recipeId:t.id,enabled:box.checked})).templates);notify(box.checked?'Scans are now checked against “'+t.name+'”.':'Stopped checking against “'+t.name+'”.');}
        catch(e){box.checked=!box.checked;box.disabled=false;throw e;}
      }));
      list.append(row);
    }
  };
  list.append(el('p','Loading templates…','muted'));
  run(async()=>show((await api('rule-checks')).templates));
}
