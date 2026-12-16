import {mkdtemp,readFile,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const app=resolve(process.argv[2]??'dist/macos/Scraper.app'),resources=join(app,'Contents/Resources'),directory=await mkdtemp(join(tmpdir(),'scraper-desktop-smoke-'));
const node=join(resources,'runtime/node');assert.match(execFileSync(node,['--version'],{encoding:'utf8'}),/^v24\./);
execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',app]);
const expectedArchitecture=process.arch==='arm64'?'arm64':'x86_64';
for(const executable of [join(app,'Contents/MacOS/Scraper'),node])assert.equal(execFileSync('/usr/bin/lipo',['-archs',executable],{encoding:'utf8'}).trim(),expectedArchitecture);
const expectedRules=JSON.parse(await readFile('fixtures/domain/gaggle-rules.json','utf8'));
assert.deepEqual(JSON.parse(await readFile(join(resources,'fixtures/domain/gaggle-rules.json'),'utf8')),expectedRules);
const expectedVersion=JSON.parse(await readFile('package.json','utf8')).version;
assert.equal(execFileSync('/usr/libexec/PlistBuddy',['-c','Print:CFBundleShortVersionString',join(app,'Contents/Info.plist')],{encoding:'utf8'}).trim(),expectedVersion);
assert.equal(JSON.parse(await readFile(join(resources,'package.json'),'utf8')).version,expectedVersion);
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
 assert.equal(state.defaults.automaticCatalog,true);assert.equal(state.defaults.automaticQuality,true);assert.equal(state.defaults.rulesVersion,expectedRules.version);assert.equal(state.defaults.skills.length,5);assert.equal(state.providers.length,0);
 const geocoding=await (await fetch(origin+'/api/workspace/geocoding',{headers:{cookie}})).json();assert.equal(geocoding.config.provider,'google_places');assert.equal(geocoding.config.enabled,false);assert.equal(geocoding.credentialReady,false);
 const domain=await (await fetch(origin+'/api/workspace/domain',{headers:{cookie}})).json();assert.deepEqual(domain.baseline,expectedRules);assert.ok(domain.baseline.rules.some(r=>r.id==='domain.unknowns'));
 assert.equal((await fetch(origin+'/catalog-overview.js')).status,200);assert.equal((await fetch(origin+'/google-maps-logo.svg')).status,200);
 console.log(JSON.stringify({architectureVerified:process.arch,versionVerified:expectedVersion,node24Bundled:true,signedBundleVerified:true,startsWithoutNpm:true,builtInRules:true,automaticQuality:true,geocodingSettings:true,skills:5,privateDataNotBundled:true,localSessionRequired:true,cleanWorkspace:true}));
}finally{child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,5000))]);if(child.exitCode===null){child.kill('SIGKILL');await once(child,'exit');}await rm(directory,{recursive:true,force:true});}
