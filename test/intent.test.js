const assert = require('node:assert/strict');
const test = require('node:test');

const { tryStaticParseAddEvent } = require('../lib/intent');

const NOW = new Date('2026-06-30T05:00:00.000Z'); // 12:00 in Bangkok

test('parses an explicit event command and rolls an omitted month forward', () => {
  const result = tryStaticParseAddEvent(
    'ช่วยเพิ่มนัด วันที่ 15 ประชุมทีมชุมชน เวลา 10.00-11.30 หน่อย',
    NOW
  );

  assert.deepEqual(result, {
    summary: 'ประชุมทีมชุมชน',
    startTime: '2026-07-15T10:00:00+07:00',
    endTime: '2026-07-15T11:30:00+07:00'
  });
});

test('does not create an event from a question that lacks add intent', () => {
  const result = tryStaticParseAddEvent('วันที่ 15 มีประชุมเวลา 10.00-11.30 ไหม', NOW);
  assert.equal(result, null);
});

test('rejects an invalid or reversed time range', () => {
  const result = tryStaticParseAddEvent('เพิ่มนัด วันที่ 15 ประชุม เวลา 11.30-10.00', NOW);
  assert.equal(result, null);
});
