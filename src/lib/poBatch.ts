export interface PoRead {
  po_number: string; customer_name: string; site_name: string; address: string;
  description: string; job_type: string; due_date: string; value: number | null;
  currency: string; notes: string; confidence: number; warnings: string[];
  start_page: number; end_page: number;
}
export interface PoPageRef { sourceId: string; page: number }
export interface PoDraft extends PoRead {
  id: string; included: boolean; customer_id: string; site_id: string; category: string;
  pages: PoPageRef[]; review_checked: boolean; allow_duplicate: boolean;
}
export interface PoExistingJob { id: string; reference_number: string; customer_po: string | null; customer_id: string | null; site_id: string | null; address: string | null; created_at: string; status: string }
export const poKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
export const blankPoRead = (): PoRead => ({ po_number: '', customer_name: '', site_name: '', address: '', description: '', job_type: '', due_date: '', value: null, currency: '', notes: '', confidence: 0, warnings: [], start_page: 1, end_page: 1 });

/** Split only a complete partition backed by clear, different printed PO numbers. */
export function safePoGroups(reads: PoRead[], pageCount: number): PoRead[] {
  if (!reads.length) throw new Error('No purchase order could be read. Retry or enter its details manually.');
  if (reads.length === 1) return [{ ...reads[0], start_page: 1, end_page: pageCount }];
  const sorted = [...reads].sort((a,b) => a.start_page-b.start_page);
  let next = 1;
  const complete = sorted.every(r => {
    const valid = Number.isInteger(r.start_page) && Number.isInteger(r.end_page) && r.start_page === next && r.end_page >= next && r.end_page <= pageCount;
    next = r.end_page+1; return valid;
  }) && next === pageCount+1;
  const keys = sorted.map(r=>poKey(r.po_number));
  if (complete && keys.every(Boolean) && new Set(keys).size === keys.length && sorted.every(r=>r.confidence>=0.8)) return sorted;
  // Do not lose another reading or silently combine conflicting identity/value fields.
  return [{ ...blankPoRead(), start_page: 1, end_page: pageCount,
    description: reads.map(r=>r.description).filter(Boolean).join('\n\n'),
    notes: reads.map(r=>[r.po_number,r.customer_name,r.site_name,r.address,r.notes].filter(Boolean).join(' — ')).join('\n'),
    warnings: ['Uncertain PO boundaries. Check the pages and split this row manually.'], confidence: 0 }];
}

export function splitPoDraft(row: PoDraft, selected: PoPageRef[], newId: string): [PoDraft, PoDraft] {
  const keys = new Set(selected.map(p=>`${p.sourceId}:${p.page}`));
  const first = row.pages.filter(p=>keys.has(`${p.sourceId}:${p.page}`));
  const rest = row.pages.filter(p=>!keys.has(`${p.sourceId}:${p.page}`));
  if (!first.length || !rest.length) throw new Error('Choose some, but not all, pages to split.');
  const reset = { review_checked: false, allow_duplicate: false, confidence: 0, warnings: ['Manually split: check the details against these pages.'] };
  return [{ ...row, ...reset, pages: first }, { ...row, ...reset, id:newId, pages:rest, po_number:'', description:'', value:null, due_date:'' }];
}

export function mergePoDrafts(rows: PoDraft[], id: string): PoDraft {
  if (rows.length<2) throw new Error('Choose at least two rows to combine.');
  const pages = [...new Map(rows.flatMap(r=>r.pages).map(p=>[`${p.sourceId}:${p.page}`,p])).values()];
  return { ...rows[0], id, pages, included:true, review_checked:false, allow_duplicate:false,
    po_number:[...new Set(rows.map(r=>r.po_number).filter(Boolean))].join(' / '),
    description:rows.map(r=>r.description).filter(Boolean).join('\n\n'),
    notes:rows.map(r=>r.notes).filter(Boolean).join('\n'),
    value:rows.every(r=>r.value===rows[0].value)?rows[0].value:null,
    warnings:['Combined pages: check customer, site, type, date and value.'], confidence:0 };
}

export function poDuplicates(row: PoDraft, jobs: PoExistingJob[], peers: PoDraft[], now = new Date()): { id:string; label:string }[] {
  const key=poKey(row.po_number), address=poKey(row.address);
  const recent=now.getTime()-90*86400000;
  const existing=jobs.filter(j=>!['archived','rejected'].includes(j.status) &&
    ((key && poKey(j.customer_po||'')===key) || (row.customer_id && j.customer_id===row.customer_id && Date.parse(j.created_at)>=recent &&
      ((row.site_id && j.site_id===row.site_id) || (address && poKey(j.address||'')===address)))));
  const batch=peers.filter(r=>r.id!==row.id && r.included && ((key && poKey(r.po_number)===key) ||
    (row.customer_id && r.customer_id===row.customer_id && ((row.site_id && r.site_id===row.site_id) || (address && poKey(r.address)===address)))));
  return [...existing.map(j=>({id:j.id,label:j.reference_number})), ...batch.map(r=>({id:r.id,label:`Another row: ${r.po_number}`}))];
}

/** Stable source-page identity, independent of retries, edited fields or file names. */
export function sourcePageIdentity(pages: PoPageRef[], hashes: Record<string,string>): string {
  return [...new Set(pages.map(p=>`${hashes[p.sourceId]}:${p.page}`))].sort().join('|');
}
export function retryPoRows<T extends {status:string}>(rows:T[]):T[] { return rows.filter(r=>r.status==='failed'); }

export function poReviewWarnings(row:PoDraft):string[] {
  return [...row.warnings, ...(row.confidence<0.8?['Uncertain reading']:[]), ...(!row.po_number?['PO number not found']:[]),
    ...(!row.customer_id?['Customer not matched']:[]), ...(!row.site_id?['Site not matched']:[]), ...(!row.category?['Choose a job type']:[])];
}