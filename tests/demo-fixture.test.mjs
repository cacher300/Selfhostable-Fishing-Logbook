import test from 'node:test';
import assert from 'node:assert/strict';
import logbook from '../demo/logbook.js';
import validateSchema from '../static/js/generated/logbook-validator.js';

test('demo season is valid, dark by default and has complete setup references',()=>{
 assert.equal(validateSchema(logbook),true,JSON.stringify(validateSchema.errors));
 assert.equal(logbook.settings.theme,'dark');
 const ids=name=>new Set(logbook[name].map(x=>x.id));
 const people=ids('people'),lures=ids('lures'),rods=ids('rods'),reels=ids('reels'),combos=ids('rodReelCombos'),locations=ids('locations');
 assert.ok(logbook.trips.length>=25);
 assert.ok(logbook.trips.some(t=>t.catches.length===0));
 assert.ok(logbook.trips.some(t=>t.lostFish.length>0));
 assert.ok(new Set(logbook.trips.map(t=>t.method)).size>=4);
 for(const trip of logbook.trips){
  assert.doesNotMatch(trip.title,/sample|demo/i);
  assert.ok(locations.has(trip.locationId));assert.ok(trip.hours>0);
  const lines=new Set(trip.gearUsed.map(x=>x.id));
  for(const line of trip.gearUsed){assert.ok(lures.has(line.lureId));assert.ok(rods.has(line.rodId));assert.ok(reels.has(line.reelId));assert.ok(combos.has(line.comboId));assert.ok(people.has(line.personId));}
  for(const fish of [...trip.catches,...trip.lostFish]){assert.ok(lines.has(fish.setupLineId));assert.ok(people.has(fish.personId));assert.ok(lures.has(fish.lureId));}
  for(const fish of trip.lostFish){assert.ok(fish.possibleSpecies);assert.equal(fish.species,undefined);}
 }
});
