const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createConflictFlex,
  createDatePickerFlex,
  createFreeSlotsFlex,
  createReminderFlex,
  createTravelPlanFlex
} = require('../lib/flex');

test('conflict confirmation carries an opaque pending-action id', () => {
  const flex = createConflictFlex(
    'ประชุมชุมชน',
    [{ summary: 'นัดเดิม', start: '2026-07-15T10:00:00+07:00' }],
    'pending-123'
  );
  const data = flex.contents.footer.contents[0].action.data;
  assert.equal(data, 'action=confirm_create_event&confirmationId=pending-123');
});

test('reschedule postbacks do not carry or truncate the event summary', () => {
  const picker = createDatePickerFlex('event-123', 'ชื่อประชุมที่ยาวมากและต้องเก็บไว้ครบ');
  assert.doesNotMatch(JSON.stringify(picker), /summary=/);

  const slots = createFreeSlotsFlex(
    '2026-07-15',
    [{ start: '10:00', end: '11:00' }],
    'event-123',
    'ชื่อประชุมที่ยาวมากและต้องเก็บไว้ครบ'
  );
  assert.doesNotMatch(JSON.stringify(slots), /summary=/);
});

test('Notion reminder offers an explicit done action', () => {
  const flex = createReminderFlex('ส่งเอกสาร', '09:00', 'notion', {
    taskId: 'page-123',
    due: true
  });
  assert.match(JSON.stringify(flex), /action=done_task&id=page-123/);
});

test('travel plan shows the computed leave time, provenance and directions link', () => {
  const flex = createTravelPlanFlex({
    origin: 'สำนักงาน สงขลา',
    destination: 'ศาลากลางจังหวัดสงขลา',
    travelMode: 'DRIVE',
    arrivalTime: '2026-07-01T05:00:00.000Z',
    leaveAt: '2026-07-01T03:59:00.000Z',
    durationMinutes: 46,
    bufferMinutes: 15,
    distanceMeters: 12345,
    checkedAt: '2026-07-01T00:00:00.000Z',
    routeTimeBasis: '2026-07-01T03:45:00.000Z',
    source: 'Google Maps Routes API'
  });
  const serialized = JSON.stringify(flex);

  assert.match(flex.altText, /ควรออก 10:59 น\./);
  assert.match(serialized, /Google Maps Routes API/);
  assert.match(serialized, /maps\/dir/);
  assert.match(serialized, /46 นาที/);
});
