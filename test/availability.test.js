const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAvailability, requestWindowOpen } = require('../lib/availability');
function exp(mode,availability,manualOpen=true){return {availabilityMode:mode,availability,manualOpen};}
test('always mode is always open',()=>assert.equal(requestWindowOpen(exp('always',{}),new Date('2026-12-18T12:00:00Z')),true));
test('manual mode obeys owner switch',()=>{assert.equal(requestWindowOpen(exp('manual',{},false),new Date()),false);assert.equal(requestWindowOpen(exp('manual',{},true),new Date()),true);});
test('scheduled weekly windows use configured timezone',()=>{
 const a=normalizeAvailability({timezone:'America/Chicago',weekly:{fri:[{start:'16:45',end:'22:00'}]}});
 assert.equal(requestWindowOpen(exp('scheduled',a),'2026-12-19T00:00:00Z' instanceof Date?new Date('2026-12-19T00:00:00Z'):new Date('2026-12-19T00:00:00Z')),true);
 assert.equal(requestWindowOpen(exp('scheduled',a),new Date('2026-12-19T05:00:00Z')),false);
});
test('overnight schedule carries into the following local day',()=>{
 const a=normalizeAvailability({timezone:'America/Chicago',weekly:{fri:[{start:'22:00',end:'02:00'}]}});
 assert.equal(requestWindowOpen(exp('scheduled',a),new Date('2026-12-19T07:00:00Z')),true);
 assert.equal(requestWindowOpen(exp('scheduled',a),new Date('2026-12-19T09:00:00Z')),false);
});
test('date bounds close a schedule outside its active dates',()=>{
 const a=normalizeAvailability({timezone:'UTC',startDate:'2026-12-20',endDate:'2026-12-20',weekly:{sun:[{start:'00:00',end:'23:59'}]}});
 assert.equal(requestWindowOpen(exp('scheduled',a),new Date('2026-12-20T12:00:00Z')),true);
 assert.equal(requestWindowOpen(exp('scheduled',a),new Date('2026-12-21T12:00:00Z')),false);
});
test('invalid time zones and time windows are rejected',()=>{
 assert.throws(()=>normalizeAvailability({timezone:'Not/AZone'}));
 assert.throws(()=>normalizeAvailability({weekly:{mon:[{start:'24:00',end:'01:00'}]}}));
});
test('DST transition follows local wall clock',()=>{
 const a=normalizeAvailability({timezone:'America/Chicago',weekly:{sun:[{start:'03:00',end:'04:00'}]}});
 assert.equal(requestWindowOpen(exp('scheduled',a),new Date('2026-03-08T08:30:00Z')),true);
});
