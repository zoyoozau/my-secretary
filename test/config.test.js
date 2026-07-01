const assert = require('node:assert/strict');
const test = require('node:test');

const { parseLineNotionUserMap } = require('../lib/config');

test('parses and trims the LINE to Notion Author map', () => {
  assert.deepEqual(
    parseLineNotionUserMap('{" user-a ":" เอ ","user-b":"บี"}'),
    { 'user-a': 'เอ', 'user-b': 'บี' }
  );
});

test('rejects invalid LINE to Notion Author maps without echoing their value', () => {
  assert.throws(
    () => parseLineNotionUserMap('{invalid-secret-value'),
    error => {
      assert.match(error.message, /valid JSON object/);
      assert.doesNotMatch(error.message, /invalid-secret-value/);
      return true;
    }
  );
  assert.throws(() => parseLineNotionUserMap('{"user-a":""}'), /non-empty/);
});
