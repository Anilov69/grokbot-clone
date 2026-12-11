import { Cron } from 'croner';
import { db, now } from './db.js';
import { appendRow } from './store.js';
import type { Routine } from './types.js';
import { isEventSchedule, setEventRoutineEnabled } from './triggers.js';

const jobs = new Map<string, Cron>();
/** Routines whose turn is queued or running, so a slow turn never stacks duplicates. */
const inFlight = new Set<string>();
let enqueueFn: ((botId: string, t: any) => Promise<void> | void) | null = null;

type SchedRoutine = Pick<Routine, 'id' | 'botId' | 'name' | 'prompt' | 'schedule' | 'timezone'>;

/** Let routines run on demand even when the scheduler is disabled (dev/test servers). */
export function setRoutineEnqueue(fn: typeof enqueueFn) {
  enqueueFn = fn;
}

/** A cron job is only ever created after its schedule validates. */
function makeJob(r: SchedRoutine, onFire: () => void): Cron {
  const fields = r.schedule.trim().split(/\s+/).length;
  if (fields !== 5) throw new Error(`schedule needs 5 fields (minute hour day month weekday), got ${fields}`);
  return new Cron(r.schedule, { timezone: r.timezone || 'UTC' }, onFire);
}

export function initRoutines(enqueue: (botId: string, t: any) => Promise<void> | void) {
  enqueueFn = enqueue;
  const all = db.prepare('SELECT * FROM routines WHERE enabled=1').all() as any[];
  for (const r of all) {
    const rr = { id: r.id, botId: r.bot_id, name: r.name, prompt: r.prompt, schedule: r.schedule, timezone: r.timezone } as SchedRoutine;
    if (!isEventSchedule(r.schedule)) catchUp(rr);
    scheduleRoutine(rr);
  }
  console.log(`[routines] scheduled ${jobs.size}`);
}

/** One catch-up run if the server was down when the routine should have fired. */
function catchUp(r: SchedRoutine) {
  const row = db.prepare('SELECT last_run_at, created_at FROM routines WHERE id=?').get(r.id) as any;
  const since = Math.max(Number(row?.last_run_at ?? 0), Number(row?.created_at ?? 0));
  try {
    const prev = new Cron(r.schedule, { timezone: r.timezone || 'UTC', paused: true }).previousRuns(1)[0];
    if (prev && prev.getTime() > since) {
      console.log(`[routines] catching up ${r.name}, missed ${prev.toISOString()}`);
      runRoutine(r.id);
    }
  } catch (e) {
    console.warn('[routines] cannot catch up', r.id, (e as Error).message);
  }
}

export function scheduleRoutine(r: SchedRoutine) {
  // Tear down whatever was running before, so switching schedule types never leaves both active.
  jobs.get(r.id)?.stop();
  jobs.delete(r.id);
  if (isEventSchedule(r.schedule)) { void setEventRoutineEnabled(r.id, true); return; }
  void setEventRoutineEnabled(r.id, false);
  try {
    jobs.set(r.id, makeJob(r, () => runRoutine(r.id)));
    db.prepare('UPDATE routines SET last_error=NULL WHERE id=?').run(r.id);
  } catch (e) {
    const msg = (e as Error).message;
    console.warn('[routines] bad schedule', r.id, r.schedule, msg);
    db.prepare('UPDATE routines SET last_error=? WHERE id=?').run(msg, r.id);
  }
}

export function unscheduleRoutine(id: string) {
  jobs.get(id)?.stop();
  jobs.delete(id);
  void setEventRoutineEnabled(id, false);
}

/**
 * Fire one routine turn. Returns false when it was skipped: an overlapping run is still in
 * flight, the queue is not ready, or another server process already claimed this occurrence.
 */
export function runRoutine(id: string, opts: { force?: boolean } = {}): boolean {
  const r = db.prepare('SELECT * FROM routines WHERE id=?').get(id) as any;
  if (!r) return false;
  if (inFlight.has(id)) { console.log('[routines] skipping overlapping run of', r.name); return false; }
  if (!enqueueFn) { console.warn('[routines] scheduler not ready, cannot run', r.name); return false; }
  const ts = now();
  if (opts.force) {
    db.prepare('UPDATE routines SET last_run_at=? WHERE id=?').run(ts, id);
  } else {
    // Claim this occurrence so two server processes sharing the database cannot both run it.
    const claim = db.prepare('UPDATE routines SET last_run_at=? WHERE id=? AND (last_run_at IS NULL OR last_run_at < ?)').run(ts, id, ts - 30_000);
    if (!claim.changes) return false;
  }
  inFlight.add(id);
  appendRow(r.bot_id, 'event', { type: 'event', event: 'routine-run', text: `Running routine: ${r.name}`, ref: id });
  Promise.resolve(enqueueFn(r.bot_id, { type: 'routine', routineId: id, name: r.name, prompt: r.prompt }))
    .catch((e) => console.error('[routines] run failed', id, e))
    .finally(() => {
      inFlight.delete(id);
      // last_run_at is written when the run starts; this records that the turn actually finished.
      db.prepare('UPDATE routines SET last_completed_at=? WHERE id=?').run(now(), id);
    });
  return true;
}
