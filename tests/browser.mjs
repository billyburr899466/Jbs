import { xrayFlow, xrayAppNavigation } from './xray-browser.mjs';
import { ownerXrayResponse } from '../lib/owner-xray.js';
import { scansResponse } from '../lib/xray-scans.js';
import { createConnectionManager } from '../lib/xray-connection.js';
import { fakeScanServices, testGlb } from './scan-fixtures.mjs';
import { reconstructionFlow } from './scans-browser.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { chromium as playwright } from 'playwright-core';
import chromium from '@sparticuz/chromium';
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3210'],{stdio:['ignore','pipe','pipe']});
server.stdout.on('data',s=>process.stdout.write(s));server.stderr.on('data',s=>process.stderr.write(s));
let browser,lastPage;
const watchdog=setTimeout(()=>{console.error('Browser verification exceeded 7 minutes');server.kill();process.exit(1);},420000);
const url='http://127.0.0.1:3210';
mkdirSync('test-results',{recursive:true});
// Capture review images locally when requested; deployment checks assert the UI directly.
const capture=(page,options)=>process.env.JBS_CAPTURE_SCREENSHOTS==='1'?page.screenshot({...options,animations:'disabled'}):Promise.resolve();
async function ready(){for(let i=0;i<60;i++){try{if((await fetch(url)).ok)return;}catch{}await new Promise(r=>setTimeout(r,500));}throw new Error('Test server did not start');}
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const user={id:'11111111-1111-4111-8111-111111111111',email:'billyburr89@gmail.com',role:'authenticated',aud:'authenticated',user_metadata:{full_name:'Owner Test'}};
const token=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:user.id,email:user.email,role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600})+'.'+Buffer.alloc(32).toString('base64url');
async function context(owner=false,width=390){
 if(browser)await browser.close().catch(()=>{});
 browser=await playwright.launch({args:chromium.args,executablePath:process.env.JBS_CHROMIUM_PATH || await chromium.executablePath(),headless:true});
 const actor=owner==='customer'?{...user,email:'customer-ui-test@example.com',user_metadata:{full_name:'Customer Test'}}:user;
 const actorToken=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:actor.id,email:actor.email,role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600})+'.'+Buffer.alloc(32).toString('base64url');
 const plans=[];const requests=[];const messages=[];const flags={failMessage:false};const records=owner===true?[{id:'55555555-5555-4555-8555-555555555555',record_type:'project',title:'Schedule Test Project',customer_name:'Test Customer',customer_email:'schedule-test@example.com',status:'Scheduled',scheduled_start:'2026-10-05T09:00:00Z',scheduled_end:'2026-10-07T17:00:00Z'}]:[];
 const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
 const writes=[];const errors=[];
 const scans=fakeScanServices();scans.configured=false;
 const credentials=new Map();const connection=createConnectionManager({XRAY_CONNECTION_ENCRYPTION_KEY:'ab'.repeat(32)},undefined,{base:scans,connections:{get:async id=>credentials.get(id),save:async(id,value)=>{credentials.set(id,{token_encrypted:value});scans.configured=true;},hasScans:async()=>scans.rows.size>0},factory:settings=>({provider:{check:async()=>{if(settings.XRAY_NODEODM_TOKEN!=='browser-test-private-token')throw Error('Rejected test token');}}})});
 await ctx.route('**/api/owner/scans**',async route=>{const req=route.request();const path=new URL(req.url()).pathname.replace('/api/owner/scans','').split('/').filter(Boolean);const request=new Request(req.url(),{method:req.method(),headers:req.headers(),body:['GET','HEAD'].includes(req.method())?undefined:req.postData()});const response=await scansResponse(request,path,{services:scans,connection,fetchUser:async()=>Response.json(owner===true?user:{...actor,email:'customer-ui-test@example.com'})});await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});});
 await ctx.route('https://storage.test/**',async route=>{if(route.request().method()==='PUT'){const parts=new URL(route.request().url()).pathname.split('/').filter(Boolean);const uploaded=scans.uploaded.get(parts[0])||[];if(!uploaded.includes(Number(parts[1])))uploaded.push(Number(parts[1]));scans.uploaded.set(parts[0],uploaded);return route.fulfill({status:200,body:'{}',headers:{'access-control-allow-origin':'*'}});}if(route.request().method()==='OPTIONS')return route.fulfill({status:200,headers:{'access-control-allow-origin':'*','access-control-allow-methods':'GET, PUT','access-control-allow-headers':'*'}});return route.fulfill({status:200,body:testGlb(),contentType:'model/gltf-binary',headers:{'access-control-allow-origin':'*'}});});
 await ctx.route('**/api/owner/xray',async route=>{const response=await ownerXrayResponse(new Request(route.request().url(),{headers:route.request().headers()}),async()=>Response.json(owner===true?user:{...actor,email:'customer-ui-test@example.com'}));await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});});
 await ctx.routeWebSocket('**/realtime/v1/websocket**',ws=>ws.onMessage(message=>{const value=JSON.parse(String(message));if(Array.isArray(value)){const [join,ref,topic,event]=value;if(event==='phx_join'||event==='heartbeat')ws.send(JSON.stringify([join,ref,topic,'phx_reply',{status:'ok',response:{postgres_changes:[]}}]));}}));
 await ctx.route('**/*.supabase.co/**',async route=>{const req=route.request(),u=new URL(req.url());if(req.method()==='OPTIONS')return route.fulfill({status:200,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}});
  if(!['GET','HEAD'].includes(req.method()))writes.push({path:u.pathname,method:req.method(),data:req.postData()});
  let data=[];
  if(u.pathname==='/auth/v1/user')data=actor;
  else if(u.pathname.includes('/customer_plans')){if(req.method()==='POST'){const value=JSON.parse(req.postData());const saved={...value,id:'22222222-2222-4222-8222-222222222222'};plans.push(saved);data=saved;}else if(req.method()==='PATCH'){const value=JSON.parse(req.postData());Object.assign(plans[0],value);data=plans[0];}else data=plans;}
  else if(u.pathname.includes('/quote_requests')){if(req.method()==='POST'){const value=JSON.parse(req.postData());const saved={...value,id:'33333333-3333-4333-8333-333333333333'};requests.push(saved);data=saved;}else data=requests;}

  else if(u.pathname.includes('/customer_records')){if(req.method()==='PATCH')Object.assign(records[0],JSON.parse(req.postData()));data=records;}
  else if(u.pathname.includes('/project_events')&&req.method()==='POST')data={...JSON.parse(req.postData()),id:'66666666-6666-4666-8666-666666666666'};
  else if(u.pathname.includes('/customer_messages')){if(req.method()==='POST'){if(flags.failMessage)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Simulated send failure'})});const value=JSON.parse(req.postData());data={...value,id:'44444444-4444-4444-8444-444444444444',created_at:new Date().toISOString()};messages.push(data);}else data=messages;}
  else if(u.pathname.includes('/auth/'))data={};
  else if(u.pathname.includes('/business_state'))return route.fulfill({status:406,contentType:'application/json',body:JSON.stringify({message:'No seeded business state in UI test'})});
  else if(u.pathname.includes('/customer_workspace'))data=null;
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data),headers:{'access-control-allow-origin':'*'}});
 });
 if(owner)await ctx.addInitScript(({token,user})=>localStorage.setItem('sb-bjmdtxxlzzhxskxkllvt-auth-token',JSON.stringify({access_token:token,refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user})),{token:actorToken,user:actor});
 const page=await ctx.newPage();lastPage=page;page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(30000);
 return {ctx,page,writes,errors,plans,requests,actor,flags,messages,records,scans};
}
async function visible(page,selector){await page.locator(selector).first().waitFor({state:'visible'});}
async function click(page,selector){await page.locator(selector).first().click({noWaitAfter:true});}
async function demoFlow(width){
 const {ctx,page,writes,errors}=await context(false,width);await page.goto(url);await visible(page,'.app-version');assert.match(await page.locator('.app-version').textContent(),/2\.5\.1/);await click(page,'.jbs-demo-entry');
 await visible(page,'[data-action="open-builder"]');
 assert.equal(await page.locator('.jbs-bottom-nav [data-action="nav"][data-view="messages"]').count(),1);
 await capture(page,{path:`test-results/home-${width}.png`});
 await click(page,'[data-action="open-builder"]');
 await page.locator('[data-field="builder.name"]').fill('Patio Design Test');
 await page.locator('[data-field="builder.length"]').fill('20');await page.locator('[data-field="builder.depth"]').fill('14');await page.locator('[data-field="builder.shape"]').selectOption('l_shape');
 await page.locator('[data-field="builder.notchLength"]').fill('8');await page.locator('[data-field="builder.notchDepth"]').fill('5');
 assert.match(await page.locator('[data-deck-scene]').textContent(),/240 sq ft/);
 await click(page,'[data-action="builder-next"]');assert.match(await page.locator('[data-deck-scene]').textContent(),/20 × 14 ft/);
 await page.locator('[data-field="builder.stairLocation"]').selectOption('right');
 await click(page,'[data-action="deck-view"][data-angle="top"]');assert.match(await page.locator('[data-deck-scene]').textContent(),/TOP VIEW/);
 await click(page,'[data-action="builder-next"]');await page.locator('[data-field="builder.color"]').selectOption('Charcoal');await page.locator('[data-field="builder.material"]').selectOption('composite');
 assert.match(await page.locator('[data-deck-scene]').getAttribute('aria-label'),/Charcoal, right stairs/);
 await click(page,'[data-action="builder-next"]');assert.match(await page.locator('[data-deck-scene]').textContent(),/240 sq ft/);
 await capture(page,{path:`test-results/deck-${width}.png`});
 await click(page,'[data-action="save-builder"]');await visible(page,'[data-action="edit-builder"]');
 await click(page,'[data-action="edit-builder"]');assert.equal(await page.locator('[data-field="builder.length"]').inputValue(),'20');assert.match(await page.locator('[data-deck-scene]').getAttribute('aria-label'),/Charcoal, right stairs/);
 for(let i=0;i<3;i++)await click(page,'[data-action="builder-next"]');
 await click(page,'[data-action="builder-to-quote"]');await visible(page,'[data-field="quote.description"]');assert.match(await page.locator('[data-field="quote.description"]').inputValue(),/20 ft × 14 ft/);
 await click(page,'[data-action="close-modal"]');await click(page,'[data-action="nav"][data-view="more"]');await click(page,'[data-action="open-paint"]');
 const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=500;c.height=350;const g=c.getContext('2d');g.fillStyle='#c6b998';g.fillRect(0,0,500,350);g.fillStyle='#e5d7b5';g.fillRect(0,175,500,175);return c.toDataURL('image/png').split(',')[1];});
 await page.locator('[data-paint-file]').setInputFiles({name:'test-room.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await visible(page,'canvas[data-photo-ready="true"]');const canvas=page.locator('[data-paint-canvas]');
 const pixels=()=>canvas.evaluate(c=>{const g=c.getContext('2d');return {inside:Array.from(g.getImageData(c.width*.3,c.height*.3,1,1).data),outside:Array.from(g.getImageData(c.width*.9,c.height*.9,1,1).data)};});
 await capture(page,{path:`test-results/paint-${width}.png`});
 const before=await pixels();await page.locator('[data-paint="color"]').fill('#293d56');
 const box=await canvas.boundingBox();for(const [x,y] of [[.1,.1],[.7,.1],[.7,.7],[.1,.7]])await canvas.click({position:{x:box.width*x,y:box.height*y}});
 await click(page,'[data-paint-action="apply"]');const after=await pixels();assert.notDeepEqual(after.inside,before.inside);assert.deepEqual(after.outside,before.outside);
 await click(page,'[data-paint-action="save"]');await visible(page,'[data-action="edit-paint"]');await click(page,'[data-action="edit-paint"]');await visible(page,'canvas[data-photo-ready="true"]');assert.equal(await page.locator('[data-paint="active"] option').count(),2);
 await click(page,'[data-paint-action="quote"]');await visible(page,'[data-field="quote.description"]');assert.match(await page.locator('[data-field="quote.description"]').inputValue(),/painting/);
 await click(page,'[data-action="close-modal"]');await click(page,'[data-action="nav"][data-view="messages"]');await visible(page,'.jbs-thread');
 await page.locator('[data-field="messageDraft"]').fill('Keep this draft while I check the plan.');
 await click(page,'[data-action="nav"][data-view="projects"]');
 await page.locator('[data-field="projectSearch"]').pressSequentially('Patio');
 assert.equal(await page.locator('[data-field="projectSearch"]').inputValue(),'Patio');
 assert.equal(await page.locator('[data-action="edit-builder"]').count(),1);
 assert.equal(await page.locator('[data-action="edit-paint"]').count(),0);
 await click(page,'[data-action="project-tab"][data-tab="plans"]');
 assert.equal(await page.locator('#quote-list').count(),0);
 await capture(page,{path:`test-results/projects-${width}.png`});
 await click(page,'[data-action="nav"][data-view="messages"]');
 assert.equal(await page.locator('[data-field="messageDraft"]').inputValue(),'Keep this draft while I check the plan.');
 await capture(page,{path:`test-results/messages-${width}.png`});
 await click(page,'[data-action="send-message"]');
 assert.equal(await page.locator('[data-field="messageDraft"]').inputValue(),'');
 await visible(page,'.jbs-thread .jbs-message.mine:last-child');
 const overflow=await page.evaluate(()=>({width:window.innerWidth,scrollWidth:document.documentElement.scrollWidth,items:[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>window.innerWidth+2).slice(0,15).map(el=>({tag:el.tagName,class:el.className,right:el.getBoundingClientRect().right}))}));
 assert.ok(overflow.scrollWidth<=overflow.width+2,'Page overflows horizontally: '+JSON.stringify(overflow));
 assert.equal(writes.length,0,'Guest demo attempted a live write');assert.deepEqual(errors,[],'Browser page errors');
 console.log(`PASS browser ${width}px: demo, navigation, deck state across steps, geometry, saved deck, quote handoff, real-photo color mask, saved paint, messages, no live writes`);await ctx.close();
}
async function customerFlow(){
 const {ctx,page,writes,errors,plans,requests,actor,flags,messages}=await context('customer',390);await page.goto(url);await visible(page,'#jbs-customer-upgrade-root');assert.equal(await page.locator('#jbs-customer-upgrade-root').count(),1);assert.equal(await page.locator('#jbs-owner-upgrade-root').count(),0);
 await click(page,'[data-action="open-builder"]');await page.locator('[data-field="builder.name"]').fill('Customer Private Deck');for(let i=0;i<3;i++)await click(page,'[data-action="builder-next"]');await click(page,'[data-action="builder-to-quote"]');await visible(page,'[data-field="quote.phone"]');
 assert.equal(plans.length,1);assert.equal(plans[0].user_id,actor.id);assert.equal(plans[0].customer_email,actor.email);assert.ok(plans[0].analyzer_result.preview.startsWith('data:image/png'));
 await page.locator('[data-field="quote.phone"]').fill('5550100199');await page.locator('[data-field="quote.location"]').fill('UI test address');for(let i=0;i<3;i++)await click(page,'[data-action="quote-next"]');await click(page,'[data-action="submit-quote-request"]');await page.waitForFunction(()=>!document.querySelector('[data-action="submit-quote-request"]'));
 assert.equal(requests.length,1);assert.equal(requests[0].plan_id,plans[0].id);assert.equal(requests[0].customer_email,actor.email);assert.ok(requests[0].photos[0].startsWith('data:image/png'));assert.deepEqual(errors,[]);
 await click(page,'[data-action="nav"][data-view="messages"]');
 await page.locator('[data-field="messageDraft"]').fill('Please keep this after a failed send.');
 flags.failMessage=true;await click(page,'[data-action="send-message"]');await visible(page,'.jbs-message-error');
 assert.equal(await page.locator('[data-field="messageDraft"]').inputValue(),'Please keep this after a failed send.');
 assert.equal(messages.length,0);
 flags.failMessage=false;await click(page,'[data-action="send-message"]');await visible(page,'.jbs-message.mine');
 assert.equal(messages.length,1);assert.equal(messages[0].customer_email,actor.email);
 assert.equal(await page.locator('[data-field="messageDraft"]').inputValue(),'');
 assert.deepEqual(errors,[]);
 console.log('PASS customer: authenticated private design save, quote identity and preview, message failure/retry, owner tools hidden');await ctx.close();
}
async function ownerFlow(){const {ctx,page,writes,errors,records}=await context(true,1280);await page.goto(url);await visible(page,'[data-owner-action="toggle"]');await capture(page,{path:'test-results/owner-dashboard.png'});await click(page,'[data-owner-action="toggle"]');await capture(page,{path:'test-results/owner-workspace.png'});await click(page,'[data-owner-action="preview-builder"]');await visible(page,'[data-deck-scene]');await click(page,'[data-action="close-modal"]');await page.getByRole('button',{name:'Back to Owner',exact:true}).click();await visible(page,'[data-owner-action="toggle"]');assert.equal(await page.locator('#jbs-customer-upgrade-root').count(),0);assert.ok(await page.evaluate(()=>localStorage.getItem('sb-bjmdtxxlzzhxskxkllvt-auth-token')));assert.equal(writes.length,0,'Owner preview mutated data');assert.deepEqual(errors,[]);
await click(page,'[data-owner-action="toggle"]');
await click(page,'[data-owner-action="section"][data-section="schedule"]');
await page.locator('[data-owner-field="scheduleNote"]').fill('The same dates are still planned.');
await click(page,'[data-owner-action="section"][data-section="timeline"]');
await click(page,'[data-owner-action="section"][data-section="schedule"]');
assert.equal(await page.locator('[data-owner-field="scheduleNote"]').inputValue(),'The same dates are still planned.');
await click(page,'[data-owner-action="save-schedule"]');
await page.waitForFunction(()=>document.querySelector('[data-owner-field="scheduleNote"]')?.value==='');
assert.equal(records[0].scheduled_start,'2026-10-05T09:00:00.000Z');assert.equal(records[0].scheduled_end,'2026-10-07T17:00:00.000Z');
await capture(page,{path:'test-results/owner-schedule.png'});
assert.deepEqual(errors,[]);console.log('PASS owner: preview preserves session with no writes; schedule tabs keep drafts and note saves keep existing dates');await ctx.close();}
async function emailedSetupFlow() {
 const { ctx,page,errors }=await context(false,390);
 const hash='stable-opaque-email-token-for-crew-setup';
 const password='crew-chosen-password';
 let redemptions=0, changes=0;
 await ctx.route('**/auth/v1/verify',async route=>{
  const sent=route.request().postDataJSON(); assert.equal(sent.token_hash,hash); assert.equal(sent.type,'recovery');
  redemptions++;
  return route.fulfill({json:{user,access_token:token,refresh_token:'mock-recovery',token_type:'bearer',expires_in:3600},headers:{'access-control-allow-origin':'*'}});
 });
 await ctx.route('**/auth/v1/user',async route=>{
  assert.equal(route.request().method(),'PUT');
  assert.equal(route.request().postDataJSON().password,password);
  changes++;
  return route.fulfill({json:user,headers:{'access-control-allow-origin':'*'}});
 });
 await page.goto(url+'/crew/setup#setup='+hash);
 await page.getByRole('heading',{name:'Choose your password'}).waitFor();
 assert.equal(redemptions,0);
 assert.equal(await page.evaluate(()=>location.hash),'');
 await page.getByLabel('New password',{exact:true}).fill(password);
 await page.getByLabel('Confirm new password').fill(password);
 await page.getByRole('button',{name:'Save password'}).click();
 await page.getByRole('heading',{name:'Your password is saved'}).waitFor();
 assert.equal(redemptions,1);
 assert.equal(changes,1);
 assert.equal(await page.getByRole('link',{name:'Sign in to Time Clock'}).getAttribute('href'),'/crew/time-clock');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(errors,[]);
 await ctx.close();
 console.log('PASS emailed crew setup: no token redemption before submit, password saved, mobile sign-in link');
}

async function firstPasswordFlow() {
 const worker = await context(false, 390);
 const { ctx, page } = worker;
 const email = 'crew-first-sign-in@example.com';
 const actor = { ...user, email, email_confirmed_at: '2026-01-01' };
 const temp = 'only-in-the-browser-test';
 const next = 'new-worker-passphrase';
 let pending = true, signIns = 0;
 const tokenExpiry = Math.floor(Date.now()/1000)+3600;
 const jwt = setup => b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:actor.id,email,role:'authenticated',aud:'authenticated',
  exp:tokenExpiry, ...(setup?{app_metadata:{jbs_password_setup:{}}}:{})})+'.'+Buffer.alloc(32).toString('base64url');
 await ctx.route('**/auth/v1/token?grant_type=password', async route => {
  const sent = route.request().postDataJSON();
  assert.equal(sent.email, email);
  assert.equal(sent.password, pending ? temp : next);
  signIns++;
  await route.fulfill({json:{user:{...actor,app_metadata:pending?{jbs_password_setup:{}}:{}},access_token:jwt(pending),
   refresh_token:'test-first-refresh',token_type:'bearer',expires_in:3600},headers:{'access-control-allow-origin':'*'}});
 });
 await ctx.route('**/api/time-clock',async route=>{
  assert.equal(route.request().headers().authorization,'Bearer '+jwt(pending));
  if(route.request().method()==='GET')return route.fulfill({json:pending?{passwordSetupRequired:true}:{name:'Test Crew',owner:false,open:null,history:[]}});
  assert.deepEqual(route.request().postDataJSON(),{action:'set-first-password',password:next});
  pending=false;
  return route.fulfill({json:{passwordSaved:true}});
 });
 await page.goto(url+'/crew/time-clock');
 await page.getByLabel('Email').fill(email);
 await page.getByLabel('Password',{exact:true}).fill(temp);
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByRole('heading',{name:'Choose your new password'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Clock in',exact:true}).count(),0);
 await page.getByLabel('New password',{exact:true}).fill(next);
 await page.getByLabel('Confirm new password').fill('different-passphrase');
 await page.getByRole('button',{name:'Save password'}).click();
 await page.getByText('The passwords do not match.').waitFor();
 await page.getByLabel('Confirm new password').fill(next);
 await page.getByRole('button',{name:'Save password'}).click();
 await page.getByRole('button',{name:'Clock in',exact:true}).waitFor();
 assert.equal(signIns,2);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(worker.errors,[]);
 await ctx.close();
 console.log('PASS first sign-in: temporary password, required change, fresh session, mobile time clock');
}

async function clockFlow(){
 await emailedSetupFlow();
 await firstPasswordFlow();
 const worker=await context('customer',390);
 let shift=null;
 await worker.ctx.route('**/api/time-clock*',async route=>{
  assert.match(route.request().headers().authorization,/^Bearer /);
  if(new URL(route.request().url()).searchParams.get('view')==='access')return route.fulfill({json:{allowed:true}});
  if(route.request().method()==='GET')return route.fulfill({json:{name:'Sample Crew',owner:false,open:shift?.clock_out?null:shift,history:shift?[shift]:[]}});
  const body=route.request().postDataJSON();
  if(body.action==='clock-in')shift={id:'5cd77d32-2d9a-45af-b7bf-4dffb7048466',clock_in:new Date().toISOString(),clock_out:null};
  else {assert.equal(body.shiftId,shift.id);shift={...shift,clock_out:new Date().toISOString()};}
  return route.fulfill({json:{shift}});
 });
 await worker.page.goto(url);
 await worker.page.getByRole('navigation',{name:'Customer navigation'}).getByRole('button',{name:'Time Clock',exact:true}).click();
 await worker.page.getByRole('navigation',{name:'Crew navigation'}).getByRole('link',{name:'Time Clock',exact:true}).waitFor();
 await worker.page.getByRole('button',{name:'Clock in',exact:true}).click();
 await worker.page.getByText('Clock-in recorded.',{exact:true}).waitFor();
 await worker.page.reload();
 await worker.page.getByRole('button',{name:'Clock out',exact:true}).click();
 await worker.page.getByText('Clock-out recorded.',{exact:true}).waitFor();
 assert.equal(await worker.page.getByRole('heading',{name:'Crew timesheets'}).count(),0);
 assert.ok(await worker.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(worker.errors,[]);
 await worker.ctx.close();
 const customer=await context('customer',390);
 await customer.ctx.route('**/api/time-clock*',route=>new URL(route.request().url()).searchParams.has('view')?route.fulfill({json:{allowed:false}}):route.fulfill({status:403,json:{error:'An owner needs to enable time clock access for this email.'}}));
 await customer.page.goto(url);
 await visible(customer.page,'#jbs-customer-upgrade-root');
 assert.equal(await customer.page.getByRole('button',{name:'Time Clock',exact:true}).count(),0);
 await customer.page.goto(url+'/crew/time-clock');
 await customer.page.getByText('An owner needs to enable time clock access for this email.').waitFor();
 assert.equal(await customer.page.getByRole('button',{name:'Clock in',exact:true}).count(),0);
 await customer.ctx.close();
 const boss=await context(true,390);
 const calls=[];
 await boss.ctx.route('**/api/time-clock*',route=>{
  const p=new URL(route.request().url()).searchParams;
  if(p.get('view')==='day'){
   calls.push({date:p.get('date'),email:p.get('email')});
   return route.fulfill({json:{minutes:p.get('date')==='2026-03-08'&&p.get('email')==='jeremiahgrider24@gmail.com'?135:0,shifts:[]}});
  }
  return route.fulfill({json:{name:'Billy',owner:true,open:null,history:[],company:[],
   roster:[{name:'Sample Crew',email:'sample@example.test',active:true}],
   owners:[{name:'Billy',email:'billyburr89@gmail.com'},{name:'Jeremiah',email:'jeremiahgrider24@gmail.com'}]}});
 });
 await boss.page.goto(url);
 await boss.page.getByRole('navigation',{name:'Business navigation'}).getByRole('button',{name:'Time Clock',exact:true}).click();
 await boss.page.getByRole('heading',{name:'Crew timesheets'}).waitFor();
 await boss.page.getByRole('heading',{name:'Crew access'}).waitFor();
 await boss.page.getByRole('button',{name:'Jeremiah',exact:true}).click();
 await boss.page.getByLabel('Work date').fill('2026-03-08');
 await boss.page.getByText('2h 15m',{exact:true}).waitFor();
 assert.ok(calls.some(call=>call.date==='2026-03-08' && call.email==='jeremiahgrider24@gmail.com'));
 assert.equal(await boss.page.getByRole('button',{name:'Jeremiah',exact:true}).getAttribute('aria-pressed'),'true');
 assert.ok(await boss.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(boss.errors,[]);
 await boss.ctx.close();
 console.log('PASS crew time clock: mobile punches, reload persistence, owner person/date totals, customers excluded');
}
try{await ready();if(process.env.JBS_ONLY_CLOCK){await clockFlow();}else{if(!process.env.JBS_ONLY_SCANS){await demoFlow(390);await demoFlow(1365);await customerFlow();await ownerFlow();await xrayFlow(context,url,390,capture);await xrayFlow(context,url,1365,capture);await xrayAppNavigation(context,url);}await reconstructionFlow(context,url,390,capture);await reconstructionFlow(context,url,1365,capture);const denied=await fetch(url+'/api/quote-response',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(denied.status,401);assert.equal((await fetch(url+'/api/owner/xray')).status,401);for(const path of ['/scan-my-project.js','/xray-project.js','/private/xray/workspace.html'])assert.equal((await fetch(url+path)).status,404);const trace=JSON.parse(readFileSync('.next/server/app/api/owner/xray/route.js.nft.json','utf8'));for(const name of ['workspace.html','workspace.js','project.js'])assert.ok(trace.files.some(file=>file.endsWith('/private/xray/'+name)),name+' missing from deployment');console.log('PASS API: unauthenticated quote/lab access rejected; private assets unavailable; owner bundle traced');await clockFlow();console.log('JBs 2.5.1 verification complete');}}catch(e){console.error(e);if(lastPage)try{console.error('Current view:',(await lastPage.locator('body').innerText({timeout:2000})).slice(-3500));}catch{}process.exitCode=1;}finally{clearTimeout(watchdog);await browser?.close().catch(()=>{});server.kill();}
