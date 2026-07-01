const axios = require('axios');

const ROUTES_API_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const DEFAULT_BUFFER_MINUTES = 15;
const DEFAULT_ROUTE_ESTIMATE_MINUTES = 60;
const SUPPORTED_TRAVEL_MODES = new Set(['DRIVE', 'TWO_WHEELER', 'WALK', 'BICYCLE', 'TRANSIT']);

function normalizeText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function parseDurationSeconds(value) {
  const match = String(value || '').match(/^(\d+(?:\.\d+)?)s$/);
  if (!match) throw new Error('Google Routes API returned an invalid route duration.');
  return Math.ceil(Number(match[1]));
}

function sanitizeBufferMinutes(value) {
  const minutes = value === undefined ? DEFAULT_BUFFER_MINUTES : Number(value);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 180) {
    throw new Error('Travel buffer must be between 0 and 180 minutes.');
  }
  return Math.round(minutes);
}

function createGoogleRoutesService({ apiKey, httpClient = axios, now = () => new Date() } = {}) {
  async function computeTravelPlan({
    origin,
    destination,
    arrivalTime,
    travelMode = 'DRIVE',
    bufferMinutes
  } = {}) {
    const normalizedOrigin = normalizeText(origin);
    const normalizedDestination = normalizeText(destination);
    const mode = normalizeText(travelMode).toUpperCase() || 'DRIVE';
    const buffer = sanitizeBufferMinutes(bufferMinutes);
    const checkedAt = now();
    const arrival = new Date(arrivalTime);

    if (!apiKey) throw new Error('Google Maps Routes API is not configured.');
    if (!normalizedOrigin) throw new Error('Travel origin is required.');
    if (!normalizedDestination) throw new Error('Travel destination is required.');
    if (!SUPPORTED_TRAVEL_MODES.has(mode)) throw new Error(`Unsupported travel mode: ${mode}.`);
    if (Number.isNaN(arrival.getTime())) throw new Error('Arrival time must be a valid ISO 8601 date-time.');
    if (arrival <= checkedAt) throw new Error('Arrival time must be in the future.');

    const requestBody = {
      origin: { address: normalizedOrigin },
      destination: { address: normalizedDestination },
      travelMode: mode,
      languageCode: 'th',
      regionCode: 'th',
      units: 'METRIC'
    };

    let routeTimeBasis;
    if (mode === 'TRANSIT') {
      requestBody.arrivalTime = arrival.toISOString();
      routeTimeBasis = arrival;
    } else {
      const estimatedDeparture = new Date(
        arrival.getTime() - (DEFAULT_ROUTE_ESTIMATE_MINUTES + buffer) * 60 * 1000
      );
      const earliestDeparture = new Date(checkedAt.getTime() + 60 * 1000);
      routeTimeBasis = estimatedDeparture > earliestDeparture ? estimatedDeparture : earliestDeparture;
      requestBody.departureTime = routeTimeBasis.toISOString();
      if (mode === 'DRIVE' || mode === 'TWO_WHEELER') {
        requestBody.routingPreference = 'TRAFFIC_AWARE';
      }
    }

    let response;
    try {
      response = await httpClient.post(ROUTES_API_URL, requestBody, {
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters'
        }
      });
    } catch (error) {
      const status = error.response && error.response.status;
      throw new Error(`Google Routes API request failed${status ? ` (${status})` : ''}.`);
    }

    const route = response.data && response.data.routes && response.data.routes[0];
    if (!route || !route.duration) throw new Error('Google Routes API did not return a usable route.');

    const durationSeconds = parseDurationSeconds(route.duration);
    const durationMinutes = Math.max(1, Math.ceil(durationSeconds / 60));
    const leaveAt = new Date(arrival.getTime() - (durationMinutes + buffer) * 60 * 1000);

    return {
      origin: normalizedOrigin,
      destination: normalizedDestination,
      travelMode: mode,
      arrivalTime: arrival.toISOString(),
      leaveAt: leaveAt.toISOString(),
      durationMinutes,
      bufferMinutes: buffer,
      distanceMeters: Number.isFinite(route.distanceMeters) ? route.distanceMeters : null,
      checkedAt: checkedAt.toISOString(),
      routeTimeBasis: routeTimeBasis.toISOString(),
      trafficAware: mode === 'DRIVE' || mode === 'TWO_WHEELER',
      source: 'Google Maps Routes API'
    };
  }

  return { computeTravelPlan };
}

module.exports = {
  DEFAULT_BUFFER_MINUTES,
  ROUTES_API_URL,
  createGoogleRoutesService,
  parseDurationSeconds
};
