import { describe,it,expect } from 'vitest';
import { blankPoRead,safePoGroups,mergePoDrafts,splitPoDraft,poDuplicates,sourcePageIdentity,retryPoRows,poReviewWarnings,type PoDraft,type PoExistingJob } from '@/lib/poBatch';
const draft=(id='one',po='PO-123'):PoDraft=>({...blankPoRead(),id,po_number:po,included:true,customer_id:'customer',site_id:'site',category:'service',review_checked:false,allow_duplicate:false,confidence:0.95,description:'Service',pages:[{sourceId:'file',page:1},{sourceId:'file',page:2}]});
const job=(values:Partial<PoExistingJob>={}):PoExistingJob=>({id:'existing',reference_number:'JOB-1',customer_po:'po 123',customer_id:'other',site_id:'other',address:'',created_at:'2026-11-30T08:00:00Z',status:'active',...values});
describe('PO page boundaries',()=>{
 it('keeps a multi-page PDF for one PO together',()=>{expect(safePoGroups([{...blankPoRead(),po_number:'PO-1',start_page:1,end_page:1}],5)[0].end_page).toBe(5);});
 it('splits clearly different PO numbers by complete page ranges',()=>{const groups=safePoGroups([{...blankPoRead(),po_number:'PO-1',start_page:1,end_page:2,confidence:.95},{...blankPoRead(),po_number:'PO-2',start_page:3,end_page:4,confidence:.9}],4);expect(groups.map(g=>[g.po_number,g.start_page,g.end_page])).toEqual([['PO-1',1,2],['PO-2',3,4]]);});
 it('does not auto-split continuation pages carrying the same number',()=>{expect(safePoGroups([{...blankPoRead(),po_number:'PO-1',start_page:1,end_page:1,confidence:.9},{...blankPoRead(),po_number:'po 1',start_page:2,end_page:2,confidence:.9}],2)).toHaveLength(1);});
 it.each([[1,2,2,3],[1,1,3,3]])('never drops or duplicates pages in an uncertain partition', (a,b,c,d)=>{const groups=safePoGroups([{...blankPoRead(),po_number:'A',start_page:a,end_page:b,confidence:.9},{...blankPoRead(),po_number:'B',start_page:c,end_page:d,confidence:.9}],3);expect(groups).toHaveLength(1);expect(groups[0].end_page).toBe(3);expect(groups[0].po_number).toBe('');});
 it('manual split partitions pages exactly once and clears the new PO reading',()=>{const [a,b]=splitPoDraft(draft(),[{sourceId:'file',page:2}],'two');expect(a.pages).toEqual([{sourceId:'file',page:2}]);expect(b.pages).toEqual([{sourceId:'file',page:1}]);expect(b.po_number).toBe('');expect(b.review_checked).toBe(false);});
 it('rejects an empty or all-page manual split',()=>{expect(()=>splitPoDraft(draft(),draft().pages,'two')).toThrow();expect(()=>splitPoDraft(draft(),[],'two')).toThrow();});
 it('combines rows without duplicating shared source pages',()=>{const merged=mergePoDrafts([draft(),draft('two','PO-456')],'merged');expect(merged.pages).toHaveLength(2);expect(merged.po_number).toBe('PO-123 / PO-456');expect(merged.review_checked).toBe(false);});
});
describe('PO duplicate warnings',()=>{
 it('matches existing PO numbers ignoring case and punctuation',()=>{expect(poDuplicates(draft(),[job()],[])).toEqual([{id:'existing',label:'JOB-1'}]);});
 it('warns against another included batch row',()=>{expect(poDuplicates(draft(),[],[draft('two','po 123')])).toHaveLength(1);});
 it('warns before creating two batch jobs for the same customer and site',()=>{expect(poDuplicates(draft(),[],[draft('two','PO-456')])).toHaveLength(1);});
 it('ignores unticked batch rows and archived jobs',()=>{expect(poDuplicates(draft(),[job({status:'archived'})],[{...draft('two'),included:false}])).toEqual([]);});
 it('warns for the same customer/site within 90 days, not another customer',()=>{const now=new Date('2026-11-30');expect(poDuplicates(draft('one',''),[job({customer_id:'customer',site_id:'site',customer_po:null})],[],now)).toHaveLength(1);expect(poDuplicates(draft('one',''),[job()],[],now)).toHaveLength(0);});
});
describe('retry identities',()=>{
 it('keeps the same source identity after editing or reordering pages',()=>{const hashes={file:'abc'};expect(sourcePageIdentity(draft().pages,hashes)).toBe(sourcePageIdentity([...draft().pages].reverse(),hashes));});
 it('different split page ranges have different retry identities',()=>{const [a,b]=splitPoDraft(draft(),[{sourceId:'file',page:1}],'two');expect(sourcePageIdentity(a.pages,{file:'abc'})).not.toBe(sourcePageIdentity(b.pages,{file:'abc'}));});
 it('reopening the same file under a new ID still has the same identity',()=>{expect(sourcePageIdentity([{sourceId:'first',page:1}],{first:'abc'})).toBe(sourcePageIdentity([{sourceId:'new',page:1}],{new:'abc'}));});
 it('retries failures only, never created or skipped rows',()=>{expect(retryPoRows([{id:1,status:'created'},{id:2,status:'failed'},{id:3,status:'skipped'}])).toEqual([{id:2,status:'failed'}]);});
 it('flags unmatched customer and site for explicit office review',()=>{expect(poReviewWarnings({...draft(),customer_id:'',site_id:''})).toEqual(['Customer not matched','Site not matched']);});
 it('has neutral empty extracted defaults',()=>{const defaults=blankPoRead();expect(defaults.customer_name).toBe('');expect(defaults.site_name).toBe('');expect(defaults.value).toBe(null);expect(defaults.job_type).toBe('');});
});