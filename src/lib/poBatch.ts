export interface PoRead {
  po_number: string; customer_name: string; site_name: string; address: string;
  description: string; job_type: string; due_date: string; value: number | null;
  currency: string; notes: string; confidence: number; warnings: string[];
  start_page: number; end_page: number; customer_aliases?: string[];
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
  const warnings = row.warnings.filter(w => {
    if (/delivery|due|required.*date/i.test(w) && /blank|not (?:written|stated|specified)|absent|no required/i.test(w)) return false;
    if (/job\s*(?:no\.?|number)/i.test(w) && /truncat|overlap/i.test(w) && row.po_number && row.site_id && row.description.trim()) return false;
    if (/customer.*(?:not matched|not found)/i.test(w) && row.customer_id) return false;
    if (/site.*(?:not matched|not found|blank|not specified)/i.test(w) && row.site_id) return false;
    return true;
  });
  return [...warnings, ...(row.confidence<0.8?['Uncertain reading']:[]), ...(!row.po_number?['PO number not found']:[]),
    ...(!row.customer_id?['Customer not matched']:[]), ...(!row.site_id?['Site not matched']:[]), ...(!row.category?['Choose a job type']:[])];
}

export interface PoCustomer { id:string; name:string; archived_at?:string|null; aliases?:string[] }
export const poCustomerKey=(name:string)=>name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  .replace(/\b(?:ltd|limited|plc|inc|incorporated|llc)\b/g,'').replace(/[^a-z0-9]/g,'');
function nameSimilarity(a:string,b:string):number {
  if(!a||!b)return 0;
  if(a===b)return 1;
  const distances=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    let diagonal=distances[0];distances[0]=i;
    for(let j=1;j<=b.length;j++){
      const old=distances[j];distances[j]=Math.min(distances[j]+1,distances[j-1]+1,diagonal+(a[i-1]===b[j-1]?0:1));diagonal=old;
    }
  }
  // A short letterhead/trading brand may omit the legal name's descriptive words.
  const prefix=(Math.min(a.length,b.length)>=5&&(a.startsWith(b)||b.startsWith(a)))?0.9:0;
  return Math.max(prefix,1-distances[b.length]/Math.max(a.length,b.length));
}
export function poCustomerSuggestions(name:string,customers:PoCustomer[],aliases:string[]=[]){
  const keys=[name,...aliases].map(poCustomerKey).filter(Boolean);
  return customers.filter(c=>!c.archived_at).map(c=>{
    const names=[c.name,...(c.aliases||[]),...c.name.split(/\s+(?:t\/?a|trading as)\s+/i)].map(poCustomerKey);
    return {...c,score:Math.max(0,...keys.flatMap(a=>names.map(b=>nameSimilarity(a,b))))};
  }).filter(c=>c.score>0).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)).slice(0,3);
}
export function matchPoCustomer(name:string,customers:PoCustomer[],aliases:string[]=[]):PoCustomer|undefined {
  const [first,second]=poCustomerSuggestions(name,customers,aliases);
  // Never choose between near-identical legal/trading records without site evidence.
  return first&&first.score>=0.86&&(!second||first.score-second.score>=0.08)?first:undefined;
}
export function poSiteCustomer(siteId:string,customers:PoCustomer[],links:{site_id:string;customer_id:string}[]):PoCustomer|undefined {
  const ids=new Set(links.filter(l=>l.site_id===siteId).map(l=>l.customer_id));
  const matches=customers.filter(c=>!c.archived_at&&ids.has(c.id));
  return matches.length===1?matches[0]:undefined;
}
export function applyPoCustomer(rows:PoDraft[],row:PoDraft,customerId:string,links:{site_id:string;customer_id:string}[],all=false):PoDraft[]{
  const key=poCustomerKey(row.customer_name);
  return rows.map(r=>r.id===row.id||all||(key&&poCustomerKey(r.customer_name)===key)?{
    ...r,customer_id:customerId,
    site_id:links.some(l=>l.site_id===r.site_id&&l.customer_id===customerId)?r.site_id:'',review_checked:false
  }:r);
}
/** Remove paperwork-return boilerplate only, keeping all actual service scope. */
export function cleanPoDescription(description:string):string {
  return description.replace(/(?:please\s+ensure\s+)?all\s+service\s+sheets\s+are\s+completed[,\s]+signed\s+and\s+returned\s+to\s+the\s+office\s+for\s+processing[.\s]*/gi,'')
    .replace(/(?:please\s+)?signed\s+and\s+returned\s+to\s+the\s+office\s+for\s+processing[.\s]*/gi,'').trim();
}
