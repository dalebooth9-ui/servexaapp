/** Advisory only: timed engineer conflicts and explicitly linked asset/service duplicates. */
export interface ClashEntry { id: string; job_id: string; engineer_id: string; schedule_date: string }
export interface ClashJob {
  id: string; site_id: string | null; site_name: string; job_type: string; two_engineer_ok?: boolean;
  time_window?: string | null; asset_ids?: string[]; asset_id?: string | null;
}
/** Explicit links only, never infer an asset from the site or description. */
export function linkedBookingAssets(job: { asset_id?: string | null; job_risers?: { asset_id: string; selected?: boolean }[]; job_sheet_responses?: { responses: unknown }[]; sprinkler_reports?: { system_id: string }[] }): string[] {
  const ids = new Set<string>(job.asset_id ? [job.asset_id] : []);
  for (const r of job.job_risers || []) if (r.selected !== false) ids.add(r.asset_id);
  for (const row of job.job_sheet_responses || []) {
    const a = row.responses;
    if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
    const fields = a as Record<string, unknown>;
    if (typeof fields.riser_asset_id === 'string' && fields.riser_asset_id) ids.add(fields.riser_asset_id);
    if (typeof fields._site_unit_id === 'string' && fields._site_unit_id) ids.add(`unit:${fields._site_unit_id}`);
  }
  for (const r of job.sprinkler_reports || []) if (r.system_id) ids.add(`system:${r.system_id}`);
  return [...ids];
}
const uk = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const weekKey = (d: string) => { const dt = new Date(`${d}T12:00:00Z`); const day = (dt.getUTCDay() + 6) % 7; dt.setUTCDate(dt.getUTCDate() - day); return dt.toISOString().slice(0, 10); };

/** Only an explicit start/end range establishes overlap; vague arrival notes do not. */
export function bookingTimeRange(value?: string | null): [number, number] | null {
  const m = value?.trim().toLowerCase().match(/^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?$/);
  if (!m) return null;
  const minutes = (h: string, mm: string | undefined, ap: string | undefined) => {
    const hour = Number(h);
    if (ap ? hour < 1 || hour > 12 : hour > 23) return null;
    return (ap ? hour % 12 + (ap === 'pm' ? 12 : 0) : hour) * 60 + Number(mm || 0);
  };
  // "9-11am" is unambiguous; "11-1pm" is not, so do not infer it.
  const startSuffix = m[3] || (m[6] && Number(m[1]) <= Number(m[4]) ? m[6] : undefined);
  if (!m[3] && m[6] && !startSuffix) return null;
  const start = minutes(m[1], m[2], startSuffix), end = minutes(m[4], m[5], m[6]);
  return start !== null && end !== null && end > start ? [start, end] : null;
}
const hhmm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const assets = (j: ClashJob) => new Set([...(j.asset_ids || []), ...(j.asset_id ? [j.asset_id] : [])]);
const service = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

function notices(entries: ClashEntry[], jobs: ClashJob[], engName: (id: string) => string) {
  const job = new Map(jobs.map((j) => [j.id, j]));
  const warnings = new Map<string, string>(), hints = new Map<string, string>();
  for (const a of entries) {
    const ja = job.get(a.job_id); if (!ja) continue;
    for (const b of entries) {
      if (a.id === b.id || a.job_id === b.job_id) continue; // one job with several engineers is one booking
      const jb = job.get(b.job_id); if (!jb) continue;
      const ta = bookingTimeRange(ja.time_window), tb = bookingTimeRange(jb.time_window);
      if (a.schedule_date === b.schedule_date && a.engineer_id === b.engineer_id) {
        if (ta && tb && ta[0] < tb[1] && tb[0] < ta[1]) {
          warnings.set(a.id, `${engName(b.engineer_id)} is already booked ${hhmm(tb[0])}-${hhmm(tb[1])} at ${jb.site_name} on ${uk(b.schedule_date)}`);
          break;
        }
        if (!ta || !tb) hints.set(a.id, `${engName(b.engineer_id)} is also booked that day at ${jb.site_name}; check times if needed`);
      }
      const ids = assets(ja);
      if (!ja.two_engineer_ok && !jb.two_engineer_ok && service(ja.job_type) && service(ja.job_type) === service(jb.job_type)
        && weekKey(a.schedule_date) === weekKey(b.schedule_date) && [...assets(jb)].some((id) => ids.has(id))) {
        warnings.set(a.id, `The same asset/system already has ${jb.job_type} booked at ${jb.site_name} on ${uk(b.schedule_date)}`);
        break;
      }
    }
    if (warnings.has(a.id)) hints.delete(a.id);
  }
  return { warnings, hints };
}
export function findClashes(entries: ClashEntry[], jobs: ClashJob[], engName: (id: string) => string): Map<string, string> {
  return notices(entries, jobs, engName).warnings;
}
export function findBookingHints(entries: ClashEntry[], jobs: ClashJob[], engName: (id: string) => string): Map<string, string> {
  return notices(entries, jobs, engName).hints;
}
export function clashForNew(entry: Omit<ClashEntry, 'id'>, entries: ClashEntry[], jobs: ClashJob[], engName: (id: string) => string): string | null {
  return findClashes([{ ...entry, id: '__new__' }, ...entries], jobs, engName).get('__new__') || null;
}
export function hintForNew(entry: Omit<ClashEntry, 'id'>, entries: ClashEntry[], jobs: ClashJob[], engName: (id: string) => string): string | null {
  return findBookingHints([{ ...entry, id: '__new__' }, ...entries], jobs, engName).get('__new__') || null;
}
