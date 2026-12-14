import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const root = path.resolve('dist/demo');
const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{try{let p=new URL(req.url,'http://localhost').pathname;if(!path.extname(p))p='/index.html';const file=path.resolve(root,'.'+p);if(!file.startsWith(root+path.sep))throw Error();res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=process.env.DEMO_TEST_URL || `http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage();const errors=[];const writes=[];
 page.on('console',m=>{if(['error','warning','warn'].includes(m.type()))console.log('BROWSER',m.text());});
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.url());});
 page.on('response',r=>{
   if (r.status() >= 400 && r.url().startsWith(url + '/') && r.request().resourceType() === 'image') errors.push(r.url());
 });
 await page.goto(url,{waitUntil:"domcontentloaded"});
 await page.waitForTimeout(1500);
 
 assert.equal(await page.evaluate(()=>localStorage.length),0);
 assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 assert.equal(/sample/i.test(await page.locator('body').innerText()),false);
 const trips = await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fishing-logbook-v2')).trips);
 assert.ok(new Set(trips.map(t=>t.date.slice(0,4))).size >= 3);
 for(const view of ['stats','bests','gear','checklists','expeditions','experiments','leaderboard','settings','map','trips']){await page.goto(url+'/'+view,{waitUntil:'domcontentloaded'});await page.waitForTimeout(300);assert.equal(await page.locator('body').getAttribute('data-active-view'),view);}
 const pictured = trips.filter(t=>t.method==='Trolling' && t.notePhotos.length).at(-1);
 await page.locator(`.table-row[data-view-trip="${pictured.id}"]`).first().click();
 await page.locator('#tripSummaryDialog[open]').waitFor();
 await page.locator('#tripSummaryDialog img[src*="/trip-photos/"]').first().evaluate(img=>img.decode());
 await page.locator('#tripSummaryDialog .spread-boat-image').first().evaluate(img=>img.decode());
 await page.goto(url+'/gallery',{waitUntil:'domcontentloaded'});
 await page.locator('[data-gallery-quick-filter="catch-photos"]').click();
 const photos = trips.flatMap(t=>t.catches.flatMap(f=>f.photos));
 assert.equal(await page.locator('.gallery-card').count(),photos.length);
 await page.locator('.gallery-thumb-button').first().click();
 await page.locator('.gallery-lightbox img').first().evaluate(img=>img.decode());
 const broken = await page.evaluate(async()=>{
   const {media}=await (await fetch('/api/gallery?category=all')).json();
   return (await Promise.all(media.map(async item=>{
     const img=new Image();
     img.src=`/uploads/${item.category}/${item.filename}`;
     try { await img.decode(); return null; } catch { return img.src; }
   }))).filter(Boolean);
 });
 assert.deepEqual(broken,[]);
 await page.goto(url+'/checklists',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.body.dataset.activeView==='checklists');await page.waitForTimeout(500);await page.locator('.checklist-item-done').first().check();await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('fishing-logbook-v2')).settings.checklists[0].items[0].done,{},{timeout:15000});
 assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fishing-logbook-v2')).settings.checklists[0].items[0].done),true);
 await page.reload({waitUntil:"domcontentloaded"});await page.waitForTimeout(500);assert.equal(await page.locator('.checklist-item-done').first().isChecked(),true);
 const fresh=await browser.newPage();await fresh.goto(url,{waitUntil:'domcontentloaded'});await fresh.waitForTimeout(500);assert.equal(await fresh.evaluate(()=>JSON.parse(sessionStorage.getItem('fishing-logbook-v2')).settings.checklists[0].items[0].done),false);await fresh.close();
 await page.goto(url+'/trips',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.body.dataset.activeView==='trips');
 await page.locator('#newTripButton').click();await page.locator('#tripTitle').fill('My session-only demo trip');
 await page.locator('[data-trip-draft-save]').first().click();
 await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('fishing-logbook-v2')).trips.some(t=>t.title==='My session-only demo trip'));
 await page.goto(url+'/settings',{waitUntil:'domcontentloaded'});assert.equal(await page.locator('#exportDatabaseButton').isDisabled(),true);assert.equal(await page.locator('#logbookSyncCreateButton').isDisabled(),true);
 await page.locator('#resetDemo').click();await page.waitForTimeout(500);assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fishing-logbook-v2')).settings.checklists[0].items[0].done),false);
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:'dist/demo-mobile.png',fullPage:false});
 assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.equal(await page.evaluate(()=>localStorage.length),0);
 console.log('PASS: screens, trip photos, spread, gallery, edits, refresh, tab isolation, reset, disabled exports/sync, no writes, no localStorage');
}finally{await browser.close();server.close();}
