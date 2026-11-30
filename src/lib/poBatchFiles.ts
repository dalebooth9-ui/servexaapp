import { PDFDocument } from 'pdf-lib';
import { supabase } from '@/integrations/supabase/client';
import { renderPdfToJpegFilesDetailed } from '@/lib/pdfToImages';
import { safePoGroups, sourcePageIdentity, type PoRead, type PoDraft } from './poBatch';

export interface PoSource { id:string; file:File; hash:string; pageImages:File[]; thumbnails:string[]; status:'waiting'|'reading'|'ready'|'failed'|'skipped'; error?:string }
export interface PoResult { row:PoDraft; status:'created'|'skipped'|'failed'; job_id?:string; reference_number?:string; error?:string; reused?:boolean }
export async function sha256(bytes:ArrayBuffer):Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(n=>n.toString(16).padStart(2,'0')).join('');
}
export const isBatchPoFile=(file:File)=>/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(file.name);
export async function fileBase64(file:File):Promise<string> {
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>typeof reader.result==='string'?resolve(reader.result.split(',')[1]):reject(new Error('Could not read file'));reader.onerror=()=>reject(new Error('Could not read file'));reader.readAsDataURL(file);});
}
async function normaliseImage(file:File):Promise<File> {
  if (/\.(jpe?g|png|webp)$/i.test(file.name))return file;
  const bitmap=await createImageBitmap(file).catch(()=>{throw new Error('This photo format cannot be opened on this device. Use a JPG, PNG or PDF copy.');});
  const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Photo preview is unavailable');ctx.drawImage(bitmap,0,0);bitmap.close();
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.92));canvas.width=0;canvas.height=0;
  if(!blob)throw new Error('Could not prepare photo');return new File([blob],file.name.replace(/\.[^.]+$/,'.jpg'),{type:'image/jpeg'});
}
export async function preparePoSource(source:PoSource):Promise<PoSource> {
  if(!isBatchPoFile(source.file))throw new Error('This file is not a PDF or supported photo. Skip it or use the separate document import.');
  if(source.thumbnails.length)return source;
  if(source.file.size>25*1024*1024)throw new Error('This file exceeds 25 MB. Use a smaller copy.');
  const hash=await sha256(await source.file.arrayBuffer());
  let pageImages:File[];
  if(/\.pdf$/i.test(source.file.name)){
    const render=await renderPdfToJpegFilesDetailed(source.file,{scale:0.75,quality:0.8,maxPages:200});
    if(render.fatal || render.errors.length || render.pages.length!==render.totalPages)throw new Error(render.totalPages>200?'This PDF has more than 200 pages. Divide it into smaller files.':'Some PDF pages could not be opened. Use an unlocked, readable copy.');
    pageImages=render.pages;
  }else pageImages=[await normaliseImage(source.file)];
  return {...source,hash,pageImages,thumbnails:pageImages.map(f=>URL.createObjectURL(f))};
}
export async function readPoSource(source:PoSource):Promise<PoRead[]> {
  const file=/\.pdf$/i.test(source.file.name)?source.file:source.pageImages[0];
  if(!file)throw new Error('No pages could be opened');
  const mime=/\.pdf$/i.test(file.name)?'application/pdf':/\.png$/i.test(file.name)?'image/png':/\.webp$/i.test(file.name)?'image/webp':'image/jpeg';
  const {data,error}=await supabase.functions.invoke('parse-po-batch',{body:{file_name:file.name,file_base64:await fileBase64(file),mime,page_count:source.pageImages.length}});
  if(error){const response=error.context;if(response instanceof Response){const body=await response.json().catch(()=>null);if(body?.error)throw new Error(body.error);}throw new Error('This file could not be read. Retry or enter its details manually.');}
  if(data?.error)throw new Error(data.error);
  return safePoGroups(data.orders as PoRead[],source.pageImages.length);
}
export async function buildPoSourcePdf(row:PoDraft,sources:PoSource[]):Promise<Blob> {
  const output=await PDFDocument.create();
  const loaded=new Map<string,PDFDocument>();
  for(const ref of row.pages){
    const source=sources.find(s=>s.id===ref.sourceId);if(!source)throw new Error('The source file is no longer available');
    if(/\.pdf$/i.test(source.file.name)){
      let doc=loaded.get(source.id);if(!doc){doc=await PDFDocument.load(await source.file.arrayBuffer());loaded.set(source.id,doc);}
      const [page]=await output.copyPages(doc,[ref.page-1]);if(!page)throw new Error('Source page is unavailable');output.addPage(page);
    }else{
      const file=source.pageImages[ref.page-1];if(!file)throw new Error('Source photo is unavailable');
      let bytes=await file.arrayBuffer();
      if(/\.webp$/i.test(file.name)){
        const image=await createImageBitmap(file),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
        const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Photo conversion failed');ctx.drawImage(image,0,0);image.close();
        const blob=await new Promise<Blob|null>(r=>canvas.toBlob(r,'image/png'));if(!blob)throw new Error('Photo conversion failed');bytes=await blob.arrayBuffer();canvas.width=0;canvas.height=0;
      }
      const image=/\.jpe?g$/i.test(file.name)?await output.embedJpg(bytes):await output.embedPng(bytes);
      const page=output.addPage([image.width,image.height]);page.drawImage(image,{x:0,y:0,width:image.width,height:image.height});
    }
  }
  return new Blob([new Uint8Array(await output.save())],{type:'application/pdf'});
}
export async function confirmPoRow(row:PoDraft,sources:PoSource[],orgId:string):Promise<PoResult> {
  const hashes=Object.fromEntries(sources.map(s=>[s.id,s.hash]));
  const sourceKey=await sha256(new TextEncoder().encode(sourcePageIdentity(row.pages,hashes)).buffer);
  const {data:existing,error:lookupError}=await supabase.from('po_import_commits').select('job_id').eq('org_id',orgId).eq('source_key',sourceKey).maybeSingle();
  if(lookupError)throw new Error('Could not check previous creation. Retry when connected.');
  if(!existing){
    const blob=await buildPoSourcePdf(row,sources);
    const path=`${orgId}/po-batch/${sourceKey}.pdf`;
    const {error}=await supabase.storage.from('po-intake').upload(path,blob,{contentType:'application/pdf',upsert:false});
    if(error && !['Duplicate','409'].includes(String('statusCode' in error?error.statusCode:'')) && !/already exists|duplicate/i.test(error.message))throw new Error('The PO document could not upload. Retry this row when connected.');
  }
  const {data,error}=await supabase.rpc('confirm_po_import',{p_request_id:row.id,p_source_key:sourceKey,p_payload:{po_number:row.po_number,customer_id:row.customer_id,site_id:row.site_id,customer_name:row.customer_name,site_name:row.site_name,address:row.address,description:row.description,category:row.category,due_date:row.due_date,value:row.value,currency:row.currency,notes:row.notes,review_checked:row.review_checked},p_allow_duplicate:row.allow_duplicate});
  if(error)throw new Error(error.message);
  const result=data as {job_id?:string;reference_number?:string;duplicates?:{reference_number:string}[];reused?:boolean};
  if(result.duplicates)throw new Error(`Possible duplicate: ${result.duplicates.map(d=>d.reference_number).join(', ')}. Return to review to confirm or skip.`);
  if(!result.job_id)throw new Error('Creation was not confirmed. Retry this row.');
  return {row,status:'created',job_id:result.job_id,reference_number:result.reference_number,reused:result.reused};
}