import ZoomPane from "@/components/ZoomPane";
import { useEffect, useRef, useState } from 'react';
import JobTypeOptions from "@/components/jobs/JobTypeOptions";
import { Link } from 'react-router-dom';
import { Check, ChevronsUpDown, Eye, Loader2, Merge, Plus, RotateCcw, Scissors, Search } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { matchJobCategory } from '../../../supabase/functions/_shared/matchJobCategory';
import { blankPoRead, mergePoDrafts, splitPoDraft, poDuplicates, poKey, poReviewWarnings, matchPoCustomer, poCustomerSuggestions, poCustomerKey, poSiteCustomer, applyPoCustomer, cleanPoDescription, retryPoRows, type PoDraft, type PoExistingJob, type PoPageRef, type PoRead } from '@/lib/poBatch';
import { confirmPoRow, isBatchPoFile, preparePoSource, readPoSource, type PoSource, type PoResult } from '@/lib/poBatchFiles';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { UKDateInput } from '@/components/ui/uk-date-input';

interface Customer {id:string;name:string;archived_at:string|null}
interface Site {id:string;name:string;address:string|null;postcode:string|null;deleted_at:string|null}
interface SiteLink {customer_id:string;site_id:string}
interface Category {slug:string;name:string}
interface Lookups {customers:Customer[];sites:Site[];links:SiteLink[];categories:Category[];jobs:PoExistingJob[]}
const emptyLookups:Lookups={customers:[],sites:[],links:[],categories:[],jobs:[]};

function RecordPicker({label,value,options,onChange,disabled}:{label:string;value:string;options:{id:string;name:string}[];onChange:(id:string)=>void;disabled:boolean}){
  const [open,setOpen]=useState(false);
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={label} className="w-full justify-between"><span className="truncate">{options.find(o=>o.id===value)?.name||'Not matched'}</span><ChevronsUpDown className="ml-1 h-3 w-3 shrink-0"/></Button></PopoverTrigger><PopoverContent className="p-0" align="start"><Command><CommandInput placeholder={`Search ${label.toLowerCase()}`}/><CommandList><CommandEmpty>No match found</CommandEmpty><CommandItem onSelect={()=>{onChange('');setOpen(false);}}>Not matched</CommandItem>{options.map(o=><CommandItem key={o.id} value={`${o.name} ${o.id}`} onSelect={()=>{onChange(o.id);setOpen(false);}}>{value===o.id&&<Check className="mr-2 h-3 w-3"/>}{o.name}</CommandItem>)}</CommandList></Command></PopoverContent></Popover>;
}

export default function PoBatchImportDialog({open,files,onOpenChange,onCreated}:{open:boolean;files:File[];onOpenChange:(open:boolean)=>void;onCreated:()=>void}){
  const {orgId,userRole,user}=useAuth();
  const [sources,setSources]=useState<PoSource[]>([]), [rows,setRows]=useState<PoDraft[]>([]);
  const [lookups,setLookups]=useState<Lookups>(emptyLookups),[lookupError,setLookupError]=useState('');
  const [busy,setBusy]=useState(false),[progress,setProgress]=useState(0),[status,setStatus]=useState('');
  const [results,setResults]=useState<PoResult[]|null>(null),[error,setError]=useState('');
  const [expanded,setExpanded]=useState<string|null>(null),[preview,setPreview]=useState<string|null>(null);
  const [splitPages,setSplitPages]=useState<PoPageRef[]>([]),[mergeTarget,setMergeTarget]=useState<Record<string,string>>({});
  const [newCustomerRow,setNewCustomerRow]=useState<PoDraft|null>(null),[newCustomerName,setNewCustomerName]=useState(''),[newCustomerConfirmed,setNewCustomerConfirmed]=useState(false);
  const newCustomerId=useRef(''),customerChoices=useRef<Record<string,string>>({});
  const input=useRef<HTMLInputElement>(null),active=useRef(false),sourceRef=useRef<PoSource[]>([]),lookupRef=useRef(emptyLookups);
  const updateSources=(value:PoSource[])=>{sourceRef.current=value;setSources(value);};

  async function loadLookups():Promise<Lookups>{
    if(!orgId)throw new Error('Sign in to your company first.');
    const [customers,sites,links,categories,jobs]=await Promise.all([
      fetchAllRows<Customer>('customers','id,name,archived_at','id',supabase,orgId),
      fetchAllRows<Site>('sites','id,name,address,postcode,deleted_at','id',supabase,orgId),
      fetchAllRows<SiteLink>('customer_sites','customer_id,site_id','id',supabase,orgId),
      fetchAllRows<Category>('job_categories','slug,name,group_name,group_position','id',supabase,orgId),
      fetchAllRows<PoExistingJob>('jobs','id,reference_number,customer_po,customer_id,site_id,address,created_at,status','id',supabase,orgId)]);
    const next={customers:customers.filter(c=>!c.archived_at),sites:sites.filter(s=>!s.deleted_at),links,categories,jobs};
    lookupRef.current=next;setLookups(next);setLookupError('');return next;
  }
  function makeRows(reads:PoRead[],source:PoSource,context:Lookups):PoDraft[]{
    return reads.map(read=>{
      const remembered=customerChoices.current[poCustomerKey(read.customer_name)];
      let customer=context.customers.find(c=>c.id===remembered)||matchPoCustomer(read.customer_name,context.customers,read.customer_aliases);
      const allowed=customer?context.sites.filter(s=>context.links.some(l=>l.customer_id===customer.id&&l.site_id===s.id)):context.sites;
      const siteHits=allowed.filter(s=>(read.site_name&&poKey(s.name)===poKey(read.site_name))||(read.address&&s.address&&poKey(s.address)===poKey(read.address))||(s.postcode&&poKey(read.address).includes(poKey(s.postcode))));
      const site=siteHits.length===1?siteHits[0]:undefined;
      if(site&&!remembered)customer=poSiteCustomer(site.id,context.customers,context.links)||customer;
      const category=matchJobCategory(context.categories,[read.job_type,read.description]).slug||(context.categories.length?'':'general');
      return {...read,description:cleanPoDescription(read.description),id:crypto.randomUUID(),included:true,customer_id:customer?.id||'',site_id:site?.id||'',category,
        pages:Array.from({length:read.end_page-read.start_page+1},(_,i)=>({sourceId:source.id,page:read.start_page+i})),review_checked:false,allow_duplicate:false};
    });
  }
  async function processFiles(newSources:PoSource[],context=lookupRef.current){
    setBusy(true);setError('');setProgress(0);
    for(let i=0;i<newSources.length;i++){
      if(!active.current)break;
      let source={...newSources[i],status:'reading' as const};
      updateSources(sourceRef.current.map(s=>s.id===source.id?source:s));
      setStatus(`Reading ${i+1} of ${newSources.length}: ${source.file.name}`);
      try{
        const prepared=await preparePoSource(source);source={...prepared,status:'reading'};
        if(!active.current){prepared.thumbnails.forEach(URL.revokeObjectURL);break;}
        updateSources(sourceRef.current.map(s=>s.id===source.id?source:s));
        const reads=await readPoSource(source);
        if(!active.current)break;
        setRows(prev=>[...prev,...makeRows(reads,source,context)]);
        updateSources(sourceRef.current.map(s=>s.id===source.id?{...source,status:'ready',error:undefined}:s));
      }catch(e){
        if(!active.current)break;
        updateSources(sourceRef.current.map(s=>s.id===source.id?{...source,status:'failed',error:e instanceof Error?e.message:'Could not read this file'}:s));
      }
      setProgress(Math.round((i+1)/newSources.length*100));
    }
    setStatus('Review purchase orders');setBusy(false);
  }
  useEffect(()=>{
    if(!open||userRole!=='admin'||!orgId)return;
    active.current=true;customerChoices.current={};setNewCustomerRow(null);setRows([]);setResults(null);setError('');setExpanded(null);setBusy(true);
    const next=files.map(file=>({id:crypto.randomUUID(),file,hash:'',pageImages:[],thumbnails:[],status:'waiting' as const}));updateSources(next);
    void loadLookups().then(context=>{if(active.current)void processFiles(next,context);}).catch(()=>{if(active.current){setLookupError('Customer, site or duplicate checks could not load. Retry checks before creating jobs.');setBusy(false);}});
    return ()=>{active.current=false;sourceRef.current.forEach(s=>s.thumbnails.forEach(URL.revokeObjectURL));};
  },[open,files,orgId,userRole]);

  function edit(id:string,values:Partial<PoDraft>){setRows(prev=>prev.map(r=>r.id===id?{...r,...values}:r));}
  function chooseCustomer(row:PoDraft,id:string,all=false){
    if(poCustomerKey(row.customer_name))customerChoices.current[poCustomerKey(row.customer_name)]=id;
    if(all)rows.forEach(r=>{if(poCustomerKey(r.customer_name))customerChoices.current[poCustomerKey(r.customer_name)]=id;});
    setRows(prev=>applyPoCustomer(prev,row,id,lookups.links,all));
  }
  function chooseSite(row:PoDraft,id:string){
    const site=lookups.sites.find(s=>s.id===id),customer=poSiteCustomer(id,lookups.customers,lookups.links);
    edit(row.id,{site_id:id,site_name:site?.name||row.site_name,address:site?[site.address,site.postcode].filter(Boolean).join(', '):row.address,
      customer_id:customer?.id||row.customer_id,review_checked:false});
  }
  function openNewCustomer(row:PoDraft){
    newCustomerId.current=crypto.randomUUID();setNewCustomerRow(row);setNewCustomerName(row.customer_name);setNewCustomerConfirmed(false);
  }
  async function saveNewCustomer(){
    if(!orgId||!user||userRole!=='admin'||!newCustomerRow||!newCustomerName.trim()||busy)return;
    setBusy(true);setError('');
    try{
      // Keep one id across retries, including a lost save reply. No jobs are created here.
      const id=newCustomerId.current;
      const {data:existing,error:readError}=await supabase.from('customers').select('id,name,archived_at').eq('org_id',orgId).eq('id',id).maybeSingle();
      if(readError)throw readError;
      let customer=existing;
      if(!customer){
        const {data,error}=await supabase.from('customers').insert({id,org_id:orgId,created_by:user.id,name:newCustomerName.trim()}).select('id,name,archived_at').single();
        if(error)throw error;customer=data;
      }
      if(!customer||customer.archived_at)throw new Error('This customer is unavailable. Choose an active customer.');
      const next={...lookupRef.current,customers:[...lookupRef.current.customers.filter(c=>c.id!==customer.id),customer]};
      lookupRef.current=next;setLookups(next);chooseCustomer(newCustomerRow,customer.id);setNewCustomerRow(null);
    }catch(e){setError(e instanceof Error?e.message:'Could not save the customer. Retry when connected.');}finally{setBusy(false);}
  }
  async function addFiles(files:File[]){
    const accepted=files.filter(isBatchPoFile);if(accepted.length!==files.length)setError('Only PDF and photo files are accepted here. Use the separate Word or folder import for other files.');
    const next=accepted.map(file=>({id:crypto.randomUUID(),file,hash:'',pageImages:[],thumbnails:[],status:'waiting' as const}));
    updateSources([...sourceRef.current,...next]);await processFiles(next);
  }
  async function manual(source:PoSource){
    setBusy(true);try{const prepared=await preparePoSource(source);updateSources(sourceRef.current.map(s=>s.id===source.id?{...prepared,status:'ready'}:s));setRows(prev=>[...prev,...makeRows([{...blankPoRead(),end_page:prepared.pageImages.length,warnings:['Entered manually: check all details.']}],prepared,lookups)]);}
    catch(e){setError(e instanceof Error?e.message:'Source could not be opened');}finally{setBusy(false);}
  }
  const included=rows.filter(r=>r.included);
  const blocked=included.some(r=>!r.description.trim()||!r.category||(!r.review_checked&&(poReviewWarnings(r).length>0||(!!r.site_id&&!!r.customer_name&&!!r.customer_id&&!poCustomerSuggestions(r.customer_name,lookups.customers.filter(c=>c.id===r.customer_id),r.customer_aliases).some(c=>c.score>=0.86))))||(!r.allow_duplicate&&poDuplicates(r,lookups.jobs,rows).length>0));
  async function create(selected:PoDraft[],retry=false){
    if(!orgId||busy)return;
    setBusy(true);setError('');setProgress(0);
    const outcomes:PoResult[]=retry?[...(results||[])]:rows.filter(r=>!r.included).map(row=>({row,status:'skipped'}));
    for(let i=0;i<selected.length;i++){
      const row=selected[i];setStatus(`Creating ${i+1} of ${selected.length}: ${row.po_number||row.description.slice(0,40)}`);
      let result:PoResult;
      try{result=await confirmPoRow(row,sources,orgId);}catch(e){result={row,status:'failed',error:e instanceof Error?e.message:'Creation could not be confirmed. Retry this row.'};}
      const index=outcomes.findIndex(o=>o.row.id===row.id);if(index>=0)outcomes[index]=result;else outcomes.push(result);
      setResults([...outcomes]);setProgress(Math.round((i+1)/selected.length*100));
    }
    setBusy(false);setStatus('Import results');onCreated();
  }
  const previewRow=rows.find(r=>r.id===preview);
  const previewRefs=previewRow?.pages||[];
  return <>
    <Dialog open={open} onOpenChange={value=>{if(!busy)onOpenChange(value);}}><DialogContent className="w-[96vw] max-w-7xl max-h-[92dvh] overflow-hidden [&>div]:min-w-0" onInteractOutside={e=>{if(busy)e.preventDefault();}}>
      <DialogHeader><DialogTitle>{results?'PO import results':'Review purchase orders'}</DialogTitle></DialogHeader>
      {userRole!=='admin'?<p className="text-sm text-muted-foreground">Only the office can import purchase orders.</p>:<>
      {busy&&<div className="space-y-2"><p className="text-sm" aria-live="polite">{status}</p><Progress value={progress}/></div>}
      {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
      {lookupError&&<div className="flex items-center gap-3"><p className="text-sm text-destructive">{lookupError}</p><Button size="sm" variant="outline" disabled={busy} onClick={()=>{setBusy(true);void loadLookups().then(context=>processFiles(sourceRef.current.filter(s=>s.status==='waiting'),context)).catch(()=>setBusy(false));}}>Retry checks</Button></div>}
      {results?<>
        {sources.filter(s=>s.status==='failed'||s.status==='skipped').map(source=><div key={source.id} className="border-b py-3"><p className="font-medium break-words">{source.file.name}</p><p className="text-sm text-muted-foreground">{source.status==='skipped'?'Skipped file':`Not created — ${source.error}`}</p>{source.status==='failed'&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>setResults(null)}>Return to file review</Button>}</div>)}
        <div className="space-y-2">{results.map(result=><div key={result.row.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-3"><div className="min-w-0"><p className="font-medium break-words">{result.row.po_number||result.row.description.slice(0,80)}</p><p className="text-sm text-muted-foreground">{result.status==='created'?`Created ${result.reference_number||''}${result.reused?' — already saved, no duplicate created':''}`:result.status==='skipped'?'Skipped':result.error}</p></div>{result.job_id?<Button variant="outline" size="sm" asChild><Link to={`/jobs/${result.job_id}`}>Open job</Link></Button>:result.status==='failed'?<Button size="sm" variant="outline" disabled={busy} onClick={()=>void create([result.row],true)}><RotateCcw className="mr-2 h-3 w-3"/>Retry</Button>:<Badge variant="secondary">Skipped</Badge>}</div>)}</div>
        <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>{const created=new Set(results.filter(r=>r.status==='created').map(r=>r.row.id));setRows(prev=>prev.filter(r=>!created.has(r.id)));setResults(null);void loadLookups().catch(()=>setLookupError('Retry checks before creating jobs.'));}}>Review remaining rows</Button>{retryPoRows(results).length>0&&<Button disabled={busy} onClick={()=>void create(retryPoRows(results).map(r=>r.row),true)}><RotateCcw className="mr-2 h-4 w-4"/>Retry {retryPoRows(results).length} failed</Button>}<Button variant="outline" disabled={busy} onClick={()=>onOpenChange(false)}>Done</Button></div>
      </>:<>
        <div className="flex flex-wrap items-center gap-2"><Badge variant="secondary">{sources.length} files</Badge><Badge variant="outline">{rows.length} proposed jobs</Badge><Button variant="outline" size="sm" disabled={busy} onClick={()=>input.current?.click()}><Plus className="mr-2 h-3 w-3"/>Add files</Button><input ref={input} type="file" multiple accept=".pdf,image/*" className="hidden" onChange={e=>{if(e.target.files)void addFiles(Array.from(e.target.files));e.target.value='';}}/><Button variant="ghost" size="sm" disabled={busy} onClick={()=>setRows(prev=>prev.map(r=>({...r,included:!prev.every(p=>p.included)})))}>{rows.every(r=>r.included)?'Untick all':'Tick all'}</Button></div>
        {sources.filter(s=>s.status==='failed').map(source=><div key={source.id} className="border border-destructive/40 rounded-md p-3 space-y-2"><p className="text-sm font-medium">{source.file.name}</p><p className="text-sm text-destructive">{source.error}</p><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>void processFiles([source])}><RotateCcw className="mr-2 h-3 w-3"/>Retry reading</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>void manual(source)}>Enter manually</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>updateSources(sourceRef.current.map(s=>s.id===source.id?{...s,status:'skipped',error:'Skipped'}:s))}>Skip file</Button></div></div>)}
        <div className="max-w-full min-w-0 overflow-x-auto"><table className="w-full min-w-[940px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Include</th><th className="p-2">Source</th><th className="p-2">PO number</th><th className="p-2">Customer / Site</th><th className="p-2">Job type / Description</th><th className="p-2">Date / Value</th><th className="p-2">Review</th></tr></thead><tbody>{rows.map(row=>{
          const ref=row.pages[0],source=sources.find(s=>s.id===ref?.sourceId);
          const duplicates=poDuplicates(row,lookups.jobs,rows),warnings=poReviewWarnings(row);
          const matchedCustomer=lookups.customers.find(c=>c.id===row.customer_id);
          if(row.site_id&&matchedCustomer&&row.customer_name&&!poCustomerSuggestions(row.customer_name,[matchedCustomer],row.customer_aliases).some(c=>c.score>=0.86))warnings.push(`PO issuer: ${row.customer_name}; site's customer: ${matchedCustomer.name}. Check the customer and site.`);
          const sites=row.customer_id?lookups.sites.filter(s=>lookups.links.some(l=>l.customer_id===row.customer_id&&l.site_id===s.id)):lookups.sites;
          return <PoReviewRows key={row.id} row={row} busy={busy} expanded={expanded===row.id} source={source} page={ref?.page||1} sites={sites} customers={lookups.customers} categories={lookups.categories} duplicates={duplicates} warnings={warnings} otherRows={rows.filter(r=>r.id!==row.id)} target={mergeTarget[row.id]||''}
            onCustomer={id=>chooseCustomer(row,id)} onApplyCustomer={()=>chooseCustomer(row,row.customer_id,true)} onNewCustomer={()=>openNewCustomer(row)} onSite={id=>chooseSite(row,id)} onEdit={values=>edit(row.id,values)} onExpand={()=>setExpanded(expanded===row.id?null:row.id)} onPreview={()=>{setPreview(row.id);setSplitPages([]);}} onTarget={value=>setMergeTarget(prev=>({...prev,[row.id]:value}))}
            onMerge={()=>{const other=rows.find(r=>r.id===mergeTarget[row.id]);if(!other)return;const merged=mergePoDrafts([row,other],crypto.randomUUID());setRows(prev=>prev.filter(r=>r.id!==row.id&&r.id!==other.id).concat(merged));setExpanded(merged.id);}}/>;
        })}</tbody></table></div>
        {!busy&&!rows.length&&!lookupError&&<p className="text-sm text-muted-foreground">No proposed jobs. Retry a file or enter its details manually.</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"><div className="text-sm text-muted-foreground">{included.length} selected · {rows.length-included.length} skipped{blocked&&<p className="text-destructive">Check highlighted warnings, job types and descriptions before creating.</p>}</div><Button disabled={busy||!!lookupError||!included.length||blocked||sources.some(s=>s.status==='waiting'||s.status==='reading')} onClick={()=>void create(included)}>{busy?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<Check className="mr-2 h-4 w-4"/>}Create {included.length} jobs</Button></div>
      </>}
      </>}
    </DialogContent></Dialog>
    <Dialog open={!!newCustomerRow} onOpenChange={value=>{if(!value&&!busy)setNewCustomerRow(null);}}><DialogContent><DialogHeader><DialogTitle>Create new customer</DialogTitle></DialogHeader>
      <Label htmlFor="po-new-customer">Customer name</Label><Input id="po-new-customer" value={newCustomerName} maxLength={255} disabled={busy} onChange={e=>{setNewCustomerName(e.target.value);setNewCustomerConfirmed(false);}}/>
      {poCustomerSuggestions(newCustomerName,lookups.customers).map(c=><Button key={c.id} variant="outline" disabled={busy} onClick={()=>{if(newCustomerRow)chooseCustomer(newCustomerRow,c.id);setNewCustomerRow(null);}}>Use customer {c.name}</Button>)}
      <label className="flex gap-2 text-sm"><Checkbox checked={newCustomerConfirmed} disabled={busy} onCheckedChange={v=>setNewCustomerConfirmed(v===true)}/>I have checked the existing customers; this is a new customer.</label>
      <p className="text-sm text-muted-foreground">Only the customer will be saved. Jobs stay in review until Create jobs.</p>
      <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>setNewCustomerRow(null)}>Cancel</Button><Button disabled={busy||!newCustomerName.trim()||!newCustomerConfirmed} onClick={()=>void saveNewCustomer()}>Create customer</Button></div>
    </DialogContent></Dialog>
    <Dialog open={!!preview} onOpenChange={value=>{if(!value)setPreview(null);}}><DialogContent className="max-w-5xl w-[95vw] max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>Source pages — {previewRow?.po_number||'Purchase order'}</DialogTitle></DialogHeader><p className="text-xs text-muted-foreground">Zoom with + and −, Ctrl + scroll, pinch or double-click/double-tap. Drag to move around when zoomed in.</p><div className="grid grid-cols-1 gap-4">{previewRefs.map(ref=>{
      const source=sources.find(s=>s.id===ref.sourceId),url=source?.thumbnails[ref.page-1];
      return <div key={`${ref.sourceId}:${ref.page}`} className="space-y-2"><label className="flex items-center gap-2 text-sm"><Checkbox checked={splitPages.some(p=>p.sourceId===ref.sourceId&&p.page===ref.page)} onCheckedChange={checked=>setSplitPages(prev=>checked?[...prev,ref]:prev.filter(p=>p.sourceId!==ref.sourceId||p.page!==ref.page))}/><span className="break-words">{source?.file.name} — page {ref.page}</span></label>{url&&<ZoomPane className="h-[65dvh] border rounded" maxZoom={4} toolbarExtras={<a href={url} target="_blank" rel="noreferrer" className="text-[11px] underline text-muted-foreground">Open full size</a>}><img src={url} alt={`${source?.file.name}, page ${ref.page}`} className="w-full h-auto select-none" draggable={false}/></ZoomPane>}</div>;
    })}</div><div className="flex justify-end gap-2"><Button variant="outline" onClick={()=>setPreview(null)}>Close</Button><Button disabled={!previewRow||!splitPages.length||splitPages.length===previewRefs.length||busy} onClick={()=>{if(!previewRow)return;try{const [first,second]=splitPoDraft(previewRow,splitPages,crypto.randomUUID());setRows(prev=>prev.flatMap(r=>r.id===previewRow.id?[first,second]:[r]));setPreview(null);setExpanded(second.id);}catch(e){setError(e instanceof Error?e.message:'Could not split pages');}}}><Scissors className="mr-2 h-4 w-4"/>Split selected pages</Button></div></DialogContent></Dialog>
  </>;
}

function PoReviewRows({row,busy,expanded,source,page,sites,customers,categories,duplicates,warnings,otherRows,target,onCustomer,onApplyCustomer,onNewCustomer,onSite,onEdit,onExpand,onPreview,onTarget,onMerge}:{row:PoDraft;busy:boolean;expanded:boolean;source?:PoSource;page:number;sites:Site[];customers:Customer[];categories:Category[];duplicates:{id:string;label:string}[];warnings:string[];otherRows:PoDraft[];target:string;onCustomer:(id:string)=>void;onApplyCustomer:()=>void;onNewCustomer:()=>void;onSite:(id:string)=>void;onEdit:(v:Partial<PoDraft>)=>void;onExpand:()=>void;onPreview:()=>void;onTarget:(v:string)=>void;onMerge:()=>void}){
  const thumb=source?.thumbnails[page-1];
  return <>
    <tr className={`border-b align-top ${!row.included?'opacity-50':''}`}>
      <td className="p-2"><Checkbox aria-label={`Include ${row.po_number||'purchase order'}`} checked={row.included} disabled={busy} onCheckedChange={checked=>onEdit({included:checked===true})}/></td>
      <td className="p-2 w-24"><Button variant="ghost" className="h-auto p-0 w-20" onClick={onPreview} disabled={busy} aria-label={`Preview ${row.po_number||'source pages'}`}>{thumb?<img src={thumb} className="h-20 w-16 object-contain border" alt="PO source thumbnail"/>:<Eye className="h-6 w-6"/>}</Button><p className="text-xs text-muted-foreground">{row.pages.length} page{row.pages.length===1?'':'s'}</p></td>
      <td className="p-2 w-40 min-w-40"><Input aria-label="PO number" value={row.po_number} maxLength={150} disabled={busy} onChange={e=>onEdit({po_number:e.target.value,allow_duplicate:false,review_checked:false})}/></td>
      <td className="p-2 min-w-48 space-y-2"><RecordPicker label="Customer" value={row.customer_id} options={customers} disabled={busy} onChange={onCustomer}/>{row.customer_id?<Button variant="ghost" size="sm" disabled={busy} onClick={onApplyCustomer}>Apply to all rows</Button>:<div className="space-y-1"><p className="text-xs text-muted-foreground">Read as: {row.customer_name||'No customer name read'}</p>{poCustomerSuggestions(row.customer_name,customers,row.customer_aliases).map(c=><Button key={c.id} size="sm" variant="outline" className="h-auto whitespace-normal text-left" disabled={busy} onClick={()=>onCustomer(c.id)}>Use customer {c.name}</Button>)}<Button size="sm" variant="ghost" disabled={busy} onClick={onNewCustomer}><Plus className="mr-1 h-3 w-3"/>Create new customer</Button></div>}<RecordPicker label="Site" value={row.site_id} options={sites.map(s=>({id:s.id,name:[s.name,s.postcode].filter(Boolean).join(' — ')}))} disabled={busy} onChange={onSite}/></td>
      <td className="p-2 min-w-56 space-y-2"><Select value={row.category||'__none'} disabled={busy} onValueChange={value=>onEdit({category:value==='__none'?'':value})}><SelectTrigger aria-label="Job type"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="__none">Choose job type</SelectItem><JobTypeOptions types={categories.length?categories as any:[{slug:'general',name:'General'}]} /></SelectContent></Select><Textarea aria-label="Job description" value={row.description} maxLength={10000} disabled={busy} rows={2} onChange={e=>onEdit({description:e.target.value})}/></td>
      <td className="p-2 min-w-40 space-y-2"><UKDateInput aria-label="Required date" value={row.due_date} disabled={busy} onChange={event=>onEdit({due_date:event.target.value})}/>{!row.due_date&&<p className="text-xs text-muted-foreground">No delivery date stated</p>}<Input aria-label="PO value" type="number" min="0" max="999999999" step="0.01" placeholder="Value not stated" value={row.value??''} disabled={busy} onChange={e=>onEdit({value:e.target.value===''?null:Number(e.target.value)})}/><Input aria-label="Currency" placeholder="Currency" maxLength={10} value={row.currency} disabled={busy} onChange={e=>onEdit({currency:e.target.value})}/></td>
      <td className="p-2 min-w-48"><Badge variant="outline" className={!warnings.length&&!duplicates.length?'border-success text-success':''}>{!warnings.length&&!duplicates.length?<><Check className="mr-1 h-3 w-3"/>Matched · </>:null}{Math.round(row.confidence*100)}% confidence</Badge>{warnings.map((w,i)=><p key={i} className="text-xs text-destructive mt-1">{w}</p>)}{duplicates.map(d=><p key={d.id} className="text-xs text-destructive mt-1">Possible duplicate: {d.label}</p>)}{warnings.length>0&&<label className="flex gap-2 items-start text-xs mt-2"><Checkbox disabled={busy} checked={row.review_checked} onCheckedChange={v=>onEdit({review_checked:v===true})}/>Details checked</label>}{duplicates.length>0&&<label className="flex gap-2 items-start text-xs mt-2"><Checkbox disabled={busy} checked={row.allow_duplicate} onCheckedChange={v=>onEdit({allow_duplicate:v===true})}/>Create despite duplicate warning</label>}<Button variant="ghost" size="sm" disabled={busy} onClick={onExpand}><Search className="mr-1 h-3 w-3"/>{expanded?'Hide details':'Edit details'}</Button></td>
    </tr>
    {expanded&&<tr className="border-b bg-muted/30"><td colSpan={7} className="p-4"><div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3"><div><Label>Customer name as written</Label><Input value={row.customer_name} maxLength={255} disabled={busy} onChange={e=>onEdit({customer_name:e.target.value})}/></div><div><Label>Site name as written</Label><Input value={row.site_name} maxLength={255} disabled={busy} onChange={e=>onEdit({site_name:e.target.value})}/></div><div className="sm:col-span-2"><Label>Work address</Label><Input value={row.address} maxLength={1000} disabled={busy} onChange={e=>onEdit({address:e.target.value})}/></div><div className="sm:col-span-2"><Label>Instructions / notes</Label><Textarea value={row.notes} maxLength={10000} disabled={busy} onChange={e=>onEdit({notes:e.target.value})}/></div><div><Label>Combine with</Label><Select value={target||'__none'} onValueChange={onTarget} disabled={busy}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="__none">Choose another row</SelectItem>{otherRows.map(r=><SelectItem key={r.id} value={r.id}>{r.po_number||r.description.slice(0,60)||'Untitled PO'}</SelectItem>)}</SelectContent></Select><Button size="sm" variant="outline" disabled={busy||!target||target==='__none'} onClick={onMerge} className="mt-2"><Merge className="mr-2 h-3 w-3"/>Combine rows</Button></div><div className="flex items-end"><Button size="sm" variant="outline" disabled={busy} onClick={onPreview}><Scissors className="mr-2 h-3 w-3"/>Preview / split pages</Button></div></div></td></tr>}
  </>;
}