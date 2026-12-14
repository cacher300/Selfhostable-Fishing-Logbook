import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import createDemoLogbook from '../demo/logbook.js';
import { generatedTripTitle, validateState } from '../static/js/app-normalization.js';

const logbook = createDemoLogbook();

test('demo seasons are valid, dark by default and have complete setup references',()=>{
 validateState(logbook);
 assert.equal(logbook.settings.theme,'dark');
 const ids=name=>new Set(logbook[name].map(x=>x.id));
 const people=ids('people'),lures=ids('lures'),rods=ids('rods'),reels=ids('reels'),combos=ids('rodReelCombos'),locations=ids('locations');
 const years = new Set(logbook.trips.map(t => t.date.slice(0, 4)));
 assert.ok(years.size >= 3);
 for (const year of years) {
   const season = logbook.trips.filter(t => t.date.startsWith(year));
   assert.ok(season.some(t => t.title === generatedTripTitle(t, logbook.trips)));
   assert.ok(season.some(t => !t.title.includes('#')));
 }
 assert.ok(logbook.trips.some(t=>t.catches.length===0));
 assert.ok(logbook.trips.some(t=>t.lostFish.length>0));
 assert.ok(new Set(logbook.trips.map(t=>t.method)).size>=4);
 for(const trip of logbook.trips){
  assert.doesNotMatch(trip.title,/sample|demo/i);
  assert.ok(locations.has(trip.locationId));assert.ok(trip.hours>0);
  const lines=new Map(trip.gearUsed.map(x=>[x.id,x]));
  for(const line of trip.gearUsed){assert.ok(lures.has(line.lureId));assert.ok(rods.has(line.rodId));assert.ok(reels.has(line.reelId));assert.ok(combos.has(line.comboId));assert.ok(people.has(line.personId));}
  for(const fish of [...trip.catches,...trip.lostFish]){
    const line = lines.get(fish.setupLineId);
    assert.ok(line && line.startTime <= fish.time && fish.time <= line.endTime, fish.id);
    assert.ok(trip.people.some(p => p.id === fish.personId));
    assert.equal(fish.lureId, fish.setupLineTarget === 'cheater' ? line.cheaterLureId : line.lureId);
    assert.ok(lures.has(fish.lureId));
    if (trip.method === 'Drifting') assert.ok(logbook.drifts.some(d => d.id === fish.driftId), fish.id);
  }
  for(const fish of trip.lostFish){assert.ok(fish.possibleSpecies);assert.equal(fish.species,undefined);}
 }
});

test('all bundled pictures belong to the logbook and have no camera metadata', () => {
  const root = new URL('../demo/photos/', import.meta.url);
  const items = logbook.trips.flatMap(t => [...t.notePhotos, ...t.catches.flatMap(f => f.photos)]);
  for (const gear of [...logbook.lures, ...logbook.rods, ...logbook.reels, ...logbook.flashers]) items.push(...gear.media);
  const paths = items.map(item => `${item.category}/${item.filename}`);
  const files = readdirSync(root, { recursive: true }).filter(p => p.endsWith('.webp')).map(p => p.replaceAll('\\', '/'));
  assert.deepEqual(paths.sort(), files.sort());
  for (const file of files) {
    const bytes = readFileSync(new URL(file, root));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    assert.ok(!bytes.includes('EXIF') && !bytes.includes('XMP '), file);
  }
});

test('expeditions and both sides of each experiment have actual fishing time', () => {
  for (const expedition of logbook.expeditions) {
    const trips = logbook.trips.filter(t => t.expeditionId === expedition.id);
    assert.ok(trips.length >= 2);
    assert.ok(trips.every(t => t.date >= expedition.startDate && t.date <= expedition.endDate));
  }
  const experimental = logbook.trips.filter(t => t.intent === 'experimental');
  assert.ok(experimental.length <= 3);
  for (const experiment of logbook.experiments) {
    const trips = experimental.filter(t => t.experimentIds.includes(experiment.id));
    assert.ok(trips.length > 0);
    assert.ok(trips.flatMap(t => t.gearUsed).filter(line => line.experimentAssignments?.some(a => a.experimentId === experiment.id)).length >= 4);
    for (const trip of trips) {
      const variants = trip.gearUsed.filter(l => l.lureMinutes > 0).flatMap(l => l.experimentAssignments || []);
      assert.ok(experiment.variants.every(v => variants.some(a => a.experimentId === experiment.id && a.variantId === v.id)));
    }
  }
});
