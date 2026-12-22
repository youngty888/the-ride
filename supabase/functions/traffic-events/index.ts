// Edge function: live Arizona traffic events for Plan a Ride.
// Runs in the shop server's supabase-edge-functions container at
//   https://api.ride.siccycles.com/functions/v1/traffic-events
// The rider app calls it with the public anon key (GET only). It asks AZ511
// (ADOT's free traveler data feed) for current events: road closures, crashes
// and incidents, and roadwork. The AZ511 developer key stays on the server.
// Answers are kept for 2 minutes so many riders share one AZ511 call.
// Settings it reads (server only, never in this repo):
//   AZ511_KEY   free developer key from https://az511.com/developers (sign in, then "My Profile")
// Without AZ511_KEY it answers { configured: false } and the app says live traffic is off.
const env = (k: string) => (Deno.env.get(k) ?? '').trim();

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
};
const CACHE_MS = 120_000;
let cache: { at: number; body: string } | null = null;

const reply = (body: string, status = 200) =>
  new Response(body, { status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'public, max-age=60' } });

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.slice(0, max) : '');

// Only the fields the app shows. Times stay as unix seconds.
function trim(e: Record<string, unknown>) {
  return {
    id: str(e.ID, 80),
    type: str(e.EventType, 40),
    subType: str(e.EventSubType, 80),
    road: str(e.RoadwayName, 120),
    direction: str(e.DirectionOfTravel, 40),
    description: str(e.Description, 600),
    lanes: str(e.LanesAffected, 120),
    detour: str(e.DetourInstructions, 300),
    fullClosure: e.IsFullClosure === true,
    severity: str(e.Severity, 40),
    lat: num(e.Latitude), lon: num(e.Longitude),
    lat2: num(e.LatitudeSecondary), lon2: num(e.LongitudeSecondary),
    polyline: str(e.EncodedPolyline, 4000),
    reported: num(e.Reported), updated: num(e.LastUpdated),
    start: num(e.StartDate), plannedEnd: num(e.PlannedEndDate),
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'GET') return reply(JSON.stringify({ error: 'GET only' }), 405);
  const key = env('AZ511_KEY');
  if (!key) return reply(JSON.stringify({ configured: false, events: [] }));
  if (cache && Date.now() - cache.at < CACHE_MS) return reply(cache.body);
  try {
    const res = await fetch(`https://az511.com/api/v2/get/event?key=${encodeURIComponent(key)}&format=json`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`az511 ${res.status}`);
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : [];
    const events = list.map(trim).filter((e) => e.lat !== null && e.lon !== null);
    const body = JSON.stringify({ configured: true, source: 'AZ511', fetchedAt: Math.floor(Date.now() / 1000), events });
    cache = { at: Date.now(), body };
    return reply(body);
  } catch (err) {
    console.error('traffic-events failed', String(err));
    // An older answer is better than none while AZ511 is down.
    if (cache) return reply(cache.body);
    return reply(JSON.stringify({ error: 'AZ511 unavailable' }), 502);
  }
});
