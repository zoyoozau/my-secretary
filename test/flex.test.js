const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createConflictFlex,
  createDatePickerFlex,
  createFreeSlotsFlex,
  createReminderFlex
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
