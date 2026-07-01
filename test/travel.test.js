const assert = require('node:assert/strict');
const test = require('node:test');

const { ROUTES_API_URL, createGoogleRoutesService, parseDurationSeconds } = require('../lib/travel');

test('computes a traffic-aware driving plan with an explicit source and checked time', async () => {
  const requests = [];
  const service = createGoogleRoutesService({
    apiKey: 'maps-test-key',
    now: () => new Date('2026-07-01T00:00:00.000Z'),
    httpClient: {
      post: async (url, body, options) => {
        requests.push({ url, body, options });
        return {
          data: {
            routes: [{ duration: '2701s', staticDuration: '2400s', distanceMeters: 12345 }]
          }
        };
      }
    }
  });

  const plan = await service.computeTravelPlan({
    origin: 'สำนักงาน สงขลา',
    destination: 'ศาลากลางจังหวัดสงขลา',
    arrivalTime: '2026-07-01T12:00:00+07:00'
  });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, ROUTES_API_URL);
  assert.deepEqual(requests[0].body.origin, { address: 'สำนักงาน สงขลา' });
  assert.equal(requests[0].body.routingPreference, 'TRAFFIC_AWARE');
  assert.equal(requests[0].body.departureTime, '2026-07-01T03:45:00.000Z');
  assert.equal(requests[0].options.headers['X-Goog-Api-Key'], 'maps-test-key');
  assert.equal(
    requests[0].options.headers['X-Goog-FieldMask'],
    'routes.duration,routes.distanceMeters'
  );
  assert.equal(plan.durationMinutes, 46);
  assert.equal(plan.bufferMinutes, 15);
  assert.equal(plan.leaveAt, '2026-07-01T03:59:00.000Z');
  assert.equal(plan.checkedAt, '2026-07-01T00:00:00.000Z');
  assert.equal(plan.source, 'Google Maps Routes API');
  assert.equal(plan.trafficAware, true);
});

test('uses arrival time for public transit routes', async () => {
  let requestBody;
  const service = createGoogleRoutesService({
    apiKey: 'maps-test-key',
    now: () => new Date('2026-07-01T00:00:00.000Z'),
    httpClient: {
      post: async (_url, body) => {
        requestBody = body;
        return { data: { routes: [{ duration: '1800s', distanceMeters: 7000 }] } };
      }
    }
  });

  const plan = await service.computeTravelPlan({
    origin: 'สถานีรถไฟ A',
    destination: 'สถานีรถไฟ B',
    arrivalTime: '2026-07-01T12:00:00+07:00',
    travelMode: 'TRANSIT',
    bufferMinutes: 10
  });

  assert.equal(requestBody.arrivalTime, '2026-07-01T05:00:00.000Z');
  assert.equal(requestBody.departureTime, undefined);
  assert.equal(requestBody.routingPreference, undefined);
  assert.equal(plan.leaveAt, '2026-07-01T04:20:00.000Z');
  assert.equal(plan.trafficAware, false);
});

test('rejects unusable route input without leaking the API key', async () => {
  const service = createGoogleRoutesService({
    apiKey: 'maps-secret-value',
    now: () => new Date('2026-07-01T00:00:00.000Z'),
    httpClient: {
      post: async () => {
        const error = new Error('request with maps-secret-value failed');
        error.response = { status: 403 };
        throw error;
      }
    }
  });

  await assert.rejects(
    service.computeTravelPlan({
      origin: 'A',
      destination: 'B',
      arrivalTime: '2026-07-01T12:00:00+07:00'
    }),
    error => error.message === 'Google Routes API request failed (403).' && !error.message.includes('maps-secret-value')
  );
  assert.throws(() => parseDurationSeconds('not-a-duration'), /invalid route duration/);
});
