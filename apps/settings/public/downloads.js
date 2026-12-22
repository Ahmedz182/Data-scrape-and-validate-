// Download buttons (review ZIP, Excel, JSON) and the provider summary dialog.
import { request } from './app.js';
import { el, button } from './ui-kit.js';

const api = (path, method = 'GET', body) => request('/api/workspace/' + path, method, body);

export function reviewButton(id,name){
  const b=button('Download review ZIP',async()=>{
    b.disabled=true;
    b.textContent='Preparing files…';
    try{
      const response=await fetch('/api/workspace/export?kind=review&providerId='+encodeURIComponent(id),{credentials:'same-origin'});
      if(response.status===409)throw Error('The scan is still running. Download the results when it finishes.');
      if(response.status===401)throw Error('Reconnect using the private launch file.');
      if(!response.ok||response.headers.get('content-type')!=='application/zip')throw Error('Could not prepare the review files. Refresh and try again.');
      const url=URL.createObjectURL(await response.blob());
      const a=el('a');
      a.href=url;
      a.download=(String(name??'').replace(/[^a-z0-9]+/gi,'-').slice(0,80)||'Provider')+'-review.zip';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }finally{b.disabled=false;b.textContent='Download review ZIP';}
  });
  return b;
}
export function excelButton(id,name){
  const label='Download Excel';
  const b=button(label,async()=>{
    b.disabled=true;
    b.textContent='Preparing…';
    try{
      const response=await fetch('/api/workspace/export?kind=xlsx&providerId='+encodeURIComponent(id),{credentials:'same-origin'});
      if(response.status===409)throw Error('The scan is still running. Download the results when it finishes.');
      if(response.status===401)throw Error('Reconnect using the private launch file.');
      if(!response.ok||!String(response.headers.get('content-type')).includes('spreadsheetml'))throw Error('Could not prepare the Excel file. Refresh and try again.');
      const url=URL.createObjectURL(await response.blob());
      const a=el('a');
      a.href=url;
      a.download=(String(name??'').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').slice(0,80)||'Provider')+'-catalog.xlsx';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }finally{b.disabled=false;b.textContent=label;}
  });
  return b;
}
// Plain-text overview in a dialog: copy it into an email, or print it.
export function summaryButton(id){
  const b=button('Summary',async()=>{
    const {text}=await api('summary?providerId='+encodeURIComponent(id));
    const dialog=el('dialog',undefined,'summary-dialog');
    dialog.setAttribute('aria-labelledby','summary-title');
    const title=el('h2','Provider summary');
    title.id='summary-title';
    const body=el('pre',text,'summary-text');
    body.tabIndex=0;
    const actions=el('div',undefined,'actions');
    const copy=button('Copy',async()=>{
      try{await navigator.clipboard.writeText(text);}
      catch{const range=document.createRange();range.selectNodeContents(body);getSelection().removeAllRanges();getSelection().addRange(range);document.execCommand('copy');}
      copy.textContent='Copied';
      setTimeout(()=>{copy.textContent='Copy';},2000);
    },'primary');
    const print=button('Print',()=>{document.body.classList.add('printing-summary');window.print();});
    const close=button('Close',()=>dialog.close(),'text-button');
    actions.append(copy,print,close);
    dialog.append(title,body,actions);
    dialog.addEventListener('close',()=>{document.body.classList.remove('printing-summary');dialog.remove();});
    addEventListener('afterprint',()=>document.body.classList.remove('printing-summary'),{once:true});
    document.body.append(dialog);
    dialog.showModal();
    copy.focus();
  },'secondary');
  return b;
}
export function download(snapshot, name) {
  const blob = new Blob([snapshot.json ?? JSON.stringify(snapshot, null, 2)], {
      type: 'application/json'
    }),
    url = URL.createObjectURL(blob),
    a = el('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
