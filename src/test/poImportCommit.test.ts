// @vitest-environment node
import { beforeAll,afterAll,beforeEach,afterEach,describe,it,expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const org='00000000-0000-4000-8000-000000000001',otherOrg='00000000-0000-4000-8000-000000000002';
const uid='00000000-0000-4000-8000-000000000003',request='00000000-0000-4000-8000-000000000004';
const secondRequest='00000000-0000-4000-8000-000000000005',source='a'.repeat(64),secondSource='b'.repeat(64);
let db:PGlite;
const payload={description:'Service at Site name',customer_name:'Customer name',site_name:'Site name',category:'general',po_number:'PO-123',review_checked:true,value:125,due_date:'2026-12-15'};
async function confirm(req=request,key=source,data=payload,allow=false){const result=await db.query<{result:{job_id?:string;reference_number?:string;duplicates?:unknown[];reused?:boolean}}>('select public.confirm_po_import($1,$2,$3::jsonb,$4) as result',[req,key,JSON.stringify(data),allow]);return result.rows[0].result;}
async function count(table:string){const result=await db.query<{n:number}>(`select count(*)::int n from public.${table}`);return result.rows[0].n;}
beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA storage;
 CREATE TYPE public.app_role AS ENUM ('admin','engineer');
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
 CREATE FUNCTION public.get_user_org_id() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('test.org')::uuid $$;
 CREATE FUNCTION public.has_role_in_org(uuid,uuid,public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.admin')='yes' $$;
 CREATE FUNCTION public.is_org_active(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE TABLE public.organisations(id uuid PRIMARY KEY);
 CREATE TABLE public.customers(id uuid PRIMARY KEY,org_id uuid,name text,archived_at timestamptz);
 CREATE TABLE public.sites(id uuid PRIMARY KEY,org_id uuid,deleted_at timestamptz);
 CREATE TABLE public.customer_sites(customer_id uuid,site_id uuid,org_id uuid);
 CREATE TABLE public.job_categories(org_id uuid,slug text);
 CREATE TABLE public.jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),reference_number text DEFAULT ('JOB-'||gen_random_uuid()::text),name text,customer_id uuid,customer text,site_id uuid,address text,category text,category_suggestion text,due_date date,customer_po text,po_value numeric,brief text,source text,created_by uuid,org_id uuid,email_review_flag boolean,status text DEFAULT 'active',created_at timestamptz DEFAULT now());
 CREATE TABLE public.job_documents(id uuid DEFAULT gen_random_uuid(),job_id uuid,document_type text,label text,file_url text,file_name text,source text,created_by uuid,org_id uuid);
 CREATE TABLE storage.objects(bucket_id text,name text);
 INSERT INTO public.organisations VALUES('${org}'),('${otherOrg}');
 SELECT set_config('test.user','${uid}',false),set_config('test.org','${org}',false),set_config('test.admin','yes',false);
 INSERT INTO storage.objects VALUES('po-intake','${org}/po-batch/${source}.pdf'),('po-intake','${org}/po-batch/${secondSource}.pdf'),('po-intake','${otherOrg}/po-batch/${source}.pdf');`);
 await db.exec(readFileSync(new URL('../../drizzle/migrations/0110_po_batch_confirmation.sql',import.meta.url),'utf8'));
},30000);
afterAll(async()=>{await db.close();});
beforeEach(async()=>{await db.exec('BEGIN');});
afterEach(async()=>{await db.exec('ROLLBACK');});
describe('actual PO confirmation SQL in an isolated PostgreSQL database',()=>{
 it('creates nothing until confirmation, then saves one job and its own PO document',async()=>{expect(await count('jobs')).toBe(0);const result=await confirm();expect(result.job_id).toBeTruthy();expect(await count('jobs')).toBe(1);expect(await count('job_documents')).toBe(1);const docs=await db.query<{file_url:string}>('select file_url from public.job_documents');expect(docs.rows[0].file_url).toBe(`storage://po-intake/${org}/po-batch/${source}.pdf`);});
 it('retry after a lost reply returns the same job and never duplicates the document',async()=>{const first=await confirm(),retry=await confirm();expect(retry.job_id).toBe(first.job_id);expect(retry.reused).toBe(true);expect(await count('jobs')).toBe(1);expect(await count('job_documents')).toBe(1);});
 it('reopening identical source pages with a new request still returns the saved job',async()=>{const first=await confirm(),retry=await confirm(secondRequest);expect(retry.job_id).toBe(first.job_id);expect(await count('jobs')).toBe(1);});
 it('a different file with the same PO warns before creating another job',async()=>{await confirm();const result=await confirm(secondRequest,secondSource);expect(result.duplicates).toHaveLength(1);expect(result.job_id).toBeUndefined();expect(await count('jobs')).toBe(1);});
 it('a deliberate duplicate override is still idempotent on retry',async()=>{await confirm();const second=await confirm(secondRequest,secondSource,payload,true);const retry=await confirm(secondRequest,secondSource,payload,true);expect(second.job_id).not.toBeUndefined();expect(retry.job_id).toBe(second.job_id);expect(await count('jobs')).toBe(2);});
 it('does not create a job if its source document has not uploaded',async()=>{await expect(confirm(request,'c'.repeat(64))).rejects.toThrow('not finished uploading');});
 it('refuses engineers before writing anything',async()=>{await db.exec("select set_config('test.admin','no',true)");await expect(confirm()).rejects.toThrow('Only your company office');});
 it('rejects a foreign-company selected customer',async()=>{await db.exec(`insert into public.customers values('${uid}','${otherOrg}','Customer name',null)`);await expect(confirm(request,source,{...payload,customer_id:uid} as typeof payload)).rejects.toThrow('Customer is unavailable');});
 it('rejects archived customers even if a stale picker sends their ID',async()=>{await db.exec(`insert into public.customers values('${uid}','${org}','Customer name',now())`);await expect(confirm(request,source,{...payload,customer_id:uid} as typeof payload)).rejects.toThrow('Customer is unavailable');});
 it('keeps the same source identity independent between companies',async()=>{const first=await confirm();await db.exec(`select set_config('test.org','${otherOrg}',true)`);const other=await confirm();expect(other.job_id).not.toBe(first.job_id);expect(await count('jobs')).toBe(2);});
});