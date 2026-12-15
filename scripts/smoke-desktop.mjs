import {mkdtemp,readFile,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const app=resolve(process.argv[2]??'dist/macos/Scraper.app'),resources=join(app,'Contents/Resources'),directory=await mkdtemp(join(tmpdir(),'scraper-desktop-smoke-'));
const node=join(resources,'runtime/node');assert.match(execFileSync(node,['--version'],{encoding:'utf8'}),/^v24\./);
execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',app]);
for(const path of ['.env','data','node_modules/@data-platform'])await assert.rejects(access(join(resources,path)));
const child=spawn(node,[join(resources,'dist/settings/server.mjs')],{cwd:resources,env:{PATH:'/usr/bin:/bin',HOME:process.env.HOME,SCRAPER_DATA_DIRECTORY:directory,SETTINGS_PORT:'0'},stdio:['ignore','pipe','pipe']});
let diagnostic='';child.stdout.on('data',b=>diagnostic+=b);child.stderr.on('data',b=>diagnostic+=b);
try{
 let link;
 for(let n=0;n<150;n++){if(child.exitCode!==null)throw Error('Packaged service exited: '+diagnostic);try{const html=await readFile(join(directory,'open-settings.html'),'utf8');link=html.match(/url=([^" ]+)/)?.[1];if(link)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 assert.ok(link,'Packaged service did not become ready');const origin=new URL(link).origin;
 assert.equal((await fetch(origin+'/api/workspace/state')).status,401);
 const connected=await fetch(link,{redirect:'manual'});assert.equal(connected.status,303);const cookie=connected.headers.get('set-cookie').split(';')[0];
 const state=await (await fetch(origin+'/api/workspace/state',{headers:{cookie}})).json();
 assert.equal(state.defaults.automaticCatalog,true);assert.equal(state.defaults.automaticQuality,true);assert.equal(state.defaults.rulesVersion,1);assert.equal(state.defaults.skills.length,5);assert.equal(state.providers.length,0);
 const domain=await (await fetch(origin+'/api/workspace/domain',{headers:{cookie}})).json();assert.ok(domain.baseline.rules.some(r=>r.id==='domain.unknowns'));
 assert.equal((await fetch(origin+'/catalog-overview.js')).status,200);
 console.log(JSON.stringify({node24Bundled:true,signedBundleVerified:true,startsWithoutNpm:true,builtInRules:true,automaticQuality:true,skills:5,privateDataNotBundled:true,localSessionRequired:true,cleanWorkspace:true}));
}finally{child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,5000))]);if(child.exitCode===null){child.kill('SIGKILL');await once(child,'exit');}await rm(directory,{recursive:true,force:true});}
