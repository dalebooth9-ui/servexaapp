import { describe, expect, it } from 'vitest';
import { linkedBookingAssets, bookingTimeRange, findClashes, findBookingHints, clashForNew, type ClashJob, type ClashEntry } from '@/lib/plannerClash';
import { customerEmailOptionActive } from '@/lib/customerEmailOptions';
const name = (id: string) => id === 'e1' ? 'Dale B' : 'Engineer Two';
const jobs: ClashJob[] = [
  { id: 'a', site_id: 'x', site_name: 'Site X', job_type: 'Hydrant service', asset_id: 'hydrant-1', time_window: '09:00-11:00' },
  { id: 'b', site_id: 'x', site_name: 'Site X', job_type: 'Dry riser pressure test', asset_id: 'riser-1', time_window: '10:00-12:00' },
];
const entries: ClashEntry[] = [
  { id: 'one', job_id: 'a', engineer_id: 'e1', schedule_date: '2026-12-01' },
  { id: 'two', job_id: 'b', engineer_id: 'e1', schedule_date: '2026-12-01' },
];
const warnings = (js = jobs, es = entries) => findClashes(es, js, name);
describe('real booking conflicts', () => {
  it('resolves explicit riser, hydrant unit and sprinkler system links only', () => {
    expect(linkedBookingAssets({ asset_id: 'a', job_risers: [{ asset_id: 'b' }, { asset_id: 'not-selected', selected: false }], job_sheet_responses: [{ responses: { riser_asset_id: 'a', _site_unit_id: 'h' } }, { responses: { location: 'not-an-identity' } }], sprinkler_reports: [{ system_id: 's' }] })).toEqual(['a', 'b', 'unit:h', 'system:s']);
  });
  it('same engineer, same day, overlapping times gives a specific warning', () => {
    expect(warnings().get('two')).toBe('Dale B is already booked 09:00-11:00 at Site X on 01/12');
  });
  it('overlapping times at different sites still warns', () => {
    expect(warnings([jobs[0], { ...jobs[1], site_id: 'y', site_name: 'Site Y' }]).size).toBe(2);
  });
  it('same team sharing an engineer on two overlapping jobs warns', () => {
    const team = [...entries, { ...entries[0], id: 'three', engineer_id: 'e2' }, { ...entries[1], id: 'four', engineer_id: 'e2' }];
    expect(warnings(jobs, team).size).toBe(4);
  });
  it('non-overlapping times at different sites are normal', () => {
    expect(warnings([jobs[0], { ...jobs[1], time_window: '11:00-12:00', site_id: 'y' }]).size).toBe(0);
  });
  it('different days do not clash for the same engineer', () => {
    expect(warnings(jobs, [entries[0], { ...entries[1], schedule_date: '2026-12-02' }]).size).toBe(0);
  });
  it('different assets and services at one site in a week do not clash', () => {
    expect(warnings(jobs, [entries[0], { ...entries[1], engineer_id: 'e2' }]).size).toBe(0);
  });
  it('same service on different assets does not clash', () => {
    expect(warnings([jobs[0], { ...jobs[1], job_type: jobs[0].job_type }], [entries[0], { ...entries[1], engineer_id: 'e2' }]).size).toBe(0);
  });
  it('same asset with different services does not clash', () => {
    expect(warnings([jobs[0], { ...jobs[1], asset_id: jobs[0].asset_id }], [entries[0], { ...entries[1], engineer_id: 'e2' }]).size).toBe(0);
  });
  it('same asset and service twice in one week is a duplicate', () => {
    const js = [jobs[0], { ...jobs[1], asset_ids: ['hydrant-1'], job_type: 'HYDRANT SERVICE' }];
    expect(warnings(js, [entries[0], { ...entries[1], engineer_id: 'e2', schedule_date: '2026-12-03' }]).get('two')).toContain('same asset/system');
  });
  it('next week is a different duplicate period', () => {
    expect(warnings([jobs[0], { ...jobs[1], asset_id: 'hydrant-1', job_type: jobs[0].job_type }], [entries[0], { ...entries[1], schedule_date: '2026-12-08' }]).size).toBe(0);
  });
  it('no asset identity never infers duplicates from the site alone', () => {
    expect(warnings(jobs.map(j => ({ ...j, asset_id: null, job_type: 'Service' })), [entries[0], { ...entries[1], engineer_id: 'e2' }]).size).toBe(0);
  });
  it('two engineers on one job are not two conflicting jobs', () => {
    expect(warnings(jobs, [entries[0], { ...entries[0], id: 'two', engineer_id: 'e2' }]).size).toBe(0);
  });
  it('deliberate two-engineer override silences asset duplicate warnings', () => {
    expect(warnings([jobs[0], { ...jobs[1], asset_id: 'hydrant-1', job_type: jobs[0].job_type, two_engineer_ok: true }], [entries[0], { ...entries[1], engineer_id: 'e2' }]).size).toBe(0);
  });
  it('override does not conceal overlapping separate jobs for an engineer', () => {
    expect(warnings(jobs.map(j => ({ ...j, two_engineer_ok: true }))).size).toBe(2);
  });
  it.each(['x', 'y'])('untimed same engineer/day at site %s is only a hint', site => {
    const js = [jobs[0], { ...jobs[1], site_id: site, time_window: null }];
    expect(warnings(js).size).toBe(0);
    expect(findBookingHints(entries, js, name).get('two')).toContain('also booked that day');
  });
  it('untimed bookings for different engineers are silent', () => {
    expect(findBookingHints([entries[0], { ...entries[1], engineer_id: 'e2' }], jobs.map(j => ({ ...j, time_window: null })), name).size).toBe(0);
  });
  it('real duplicate takes precedence over quiet hint even without times', () => {
    const js = jobs.map(j => ({ ...j, asset_id: 'shared', job_type: 'Service', time_window: null }));
    expect(warnings(js).size).toBe(2);
    expect(findBookingHints(entries, js, name).size).toBe(0);
  });
  it('Add Entry uses the same conflict rules', () => {
    expect(clashForNew(entries[1], [entries[0]], jobs, name)).toContain('09:00-11:00');
  });
  it('explicit 12-hour ranges work; vague or invalid times do not invent conflicts', () => {
    expect(bookingTimeRange('9am to 11am')).toEqual([540, 660]);
    expect(bookingTimeRange('1:30pm–3pm')).toEqual([810, 900]);
    expect(bookingTimeRange('9-11am')).toEqual([540, 660]);
    for (const s of ['early start 7am', 'morning', '25:00-26:00', '09:00-09:00', '11-1pm']) expect(bookingTimeRange(s)).toBeNull();
  });
});
describe('automatic email availability', () => {
  it('engineer dispatched is not active regardless of saved value', () => expect(customerEmailOptionActive('engineer_dispatched')).toBe(false));
  it('certificate issued is not active regardless of saved value', () => expect(customerEmailOptionActive('certificate_issued')).toBe(false));
  it('completion and booked options retain availability', () => {
    expect(customerEmailOptionActive('job_completed')).toBe(true);
    expect(customerEmailOptionActive('job_booked')).toBe(true);
  });
});
