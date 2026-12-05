// ============================================================
// Built-in scheduler for single-server installs (local, VPS, Docker).
//
// Automations' Wait steps, flow timeouts, the broadcast queue and the
// coexistence sync are drained by cron endpoints. Without an external
// pinger they never run, so a Wait step would pause forever. When the
// matching *_CRON_SECRET is set, this calls those endpoints every
// minute from inside the Node server.
//
// Turn it off with INTERNAL_CRON=off when an external scheduler (Vercel
// Cron, crontab, uptime pinger) already calls them, or when several app
// instances run at once — the endpoints are safe to call twice, but
// one caller is enough.
// ============================================================

const JOBS: { path: string; secretEnv: string }[] = [
  { path: '/api/automations/cron', secretEnv: 'AUTOMATION_CRON_SECRET' },
  { path: '/api/flows/cron', secretEnv: 'AUTOMATION_CRON_SECRET' },
  { path: '/api/whatsapp/broadcast/cron', secretEnv: 'BROADCAST_CRON_SECRET' },
];

const INTERVAL_MS = 60_000;

declare global {
  var __sendlyCronStarted: boolean | undefined;
}

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.INTERNAL_CRON === 'off' || process.env.VERCEL) return;
  if (globalThis.__sendlyCronStarted) return;
  const jobs = JOBS.filter((j) => {
    const v = process.env[j.secretEnv];
    return v && v !== 'generate-a-long-random-string';
  });
  if (jobs.length === 0) return;
  globalThis.__sendlyCronStarted = true;

  const base = `http://127.0.0.1:${process.env.PORT || 3000}`;
  const tick = async () => {
    await Promise.allSettled(
      jobs.map((j) =>
        fetch(`${base}${j.path}`, {
          headers: { 'x-cron-secret': process.env[j.secretEnv] as string },
          signal: AbortSignal.timeout(50_000),
        }).catch(() => undefined),
      ),
    );
  };
  setInterval(() => void tick(), INTERVAL_MS).unref?.();
  console.log(`[cron] built-in scheduler on: ${jobs.map((j) => j.path).join(', ')} every 60s`);
}
