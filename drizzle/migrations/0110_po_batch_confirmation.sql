CREATE TABLE public.po_import_commits (
 org_id uuid NOT NULL REFERENCES public.organisations(id),
 request_id uuid NOT NULL,
 source_key text NOT NULL CHECK (source_key ~ '^[a-f0-9]{64}$'),
 job_id uuid NOT NULL REFERENCES public.jobs(id),
 payload jsonb NOT NULL,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org_id, request_id), UNIQUE(org_id,source_key)
);
GRANT SELECT ON public.po_import_commits TO authenticated;
GRANT ALL ON public.po_import_commits TO service_role;
ALTER TABLE public.po_import_commits ENABLE ROW LEVEL SECURITY;
CREATE POLICY office_reads_own_po_imports ON public.po_import_commits FOR SELECT TO authenticated USING (org_id=public.get_user_org_id() AND public.has_role_in_org(auth.uid(),org_id,'admin'::public.app_role));
CREATE OR REPLACE FUNCTION public.confirm_po_import(p_request_id uuid,p_source_key text,p_payload jsonb,p_allow_duplicate boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid:=public.get_user_org_id(); v_uid uuid:=auth.uid(); v_job uuid; v_ref text; v_customer uuid; v_site uuid; v_customer_name text; v_category text; v_po text; v_dupes jsonb; v_path text; v_due date; v_value numeric;
BEGIN
 IF v_uid IS NULL OR v_org IS NULL OR NOT public.has_role_in_org(v_uid,v_org,'admin'::public.app_role) OR NOT public.is_org_active(v_org) THEN RAISE EXCEPTION 'Only your company office can create PO jobs'; END IF;
 IF p_request_id IS NULL OR p_source_key IS NULL OR p_source_key !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid PO import'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v_org::text||':po-batch',0));
 SELECT c.job_id INTO v_job FROM public.po_import_commits c WHERE c.org_id=v_org AND (c.request_id=p_request_id OR c.source_key=p_source_key) LIMIT 1;
 IF v_job IS NOT NULL THEN SELECT reference_number INTO v_ref FROM public.jobs WHERE id=v_job AND org_id=v_org; RETURN jsonb_build_object('job_id',v_job,'reference_number',v_ref,'reused',true); END IF;
 IF length(trim(coalesce(p_payload->>'description','')))=0 OR length(p_payload->>'description')>10000 OR length(coalesce(p_payload->>'po_number',''))>150 OR length(coalesce(p_payload->>'address',''))>1000 OR length(coalesce(p_payload->>'customer_name',''))>255 OR length(coalesce(p_payload->>'site_name',''))>255 OR length(coalesce(p_payload->>'notes',''))>10000 THEN RAISE EXCEPTION 'Check the job description and field lengths'; END IF;
 v_customer:=nullif(p_payload->>'customer_id','')::uuid; v_site:=nullif(p_payload->>'site_id','')::uuid;
 IF v_customer IS NOT NULL THEN SELECT name INTO v_customer_name FROM public.customers WHERE id=v_customer AND org_id=v_org AND archived_at IS NULL; IF v_customer_name IS NULL THEN RAISE EXCEPTION 'Customer is unavailable in your company'; END IF; END IF;
 IF v_site IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sites WHERE id=v_site AND org_id=v_org AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Site is unavailable in your company'; END IF;
 IF v_customer IS NOT NULL AND v_site IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.customer_sites WHERE customer_id=v_customer AND site_id=v_site AND org_id=v_org) THEN RAISE EXCEPTION 'This site is not linked to the selected customer'; END IF;
 IF (v_customer IS NULL OR v_site IS NULL) AND coalesce((p_payload->>'review_checked')::boolean,false)=false THEN RAISE EXCEPTION 'Confirm the unmatched customer or site before creating'; END IF;
 v_category:=coalesce(nullif(p_payload->>'category',''),'general');
 IF NOT EXISTS(SELECT 1 FROM public.job_categories WHERE org_id=v_org AND slug=v_category) AND (v_category<>'general' OR EXISTS(SELECT 1 FROM public.job_categories WHERE org_id=v_org)) THEN RAISE EXCEPTION 'Choose a job type from your company list'; END IF;
 IF nullif(p_payload->>'due_date','') IS NOT NULL THEN IF (p_payload->>'due_date') !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Enter the date as a valid calendar date'; END IF; v_due:=(p_payload->>'due_date')::date; END IF;
 IF p_payload->>'value' IS NOT NULL THEN v_value:=(p_payload->>'value')::numeric; IF v_value<0 OR v_value>999999999 THEN RAISE EXCEPTION 'Check the PO value'; END IF; END IF;
 v_po:=regexp_replace(lower(coalesce(p_payload->>'po_number','')),'[^a-z0-9]','','g');
 SELECT jsonb_agg(jsonb_build_object('id',id,'reference_number',reference_number)) INTO v_dupes FROM public.jobs WHERE org_id=v_org AND status NOT IN ('archived','rejected') AND ((v_po<>'' AND regexp_replace(lower(coalesce(customer_po,'')),'[^a-z0-9]','','g')=v_po) OR (v_customer IS NOT NULL AND customer_id=v_customer AND created_at>=now()-interval '90 days' AND ((v_site IS NOT NULL AND site_id=v_site) OR (length(coalesce(p_payload->>'address',''))>0 AND regexp_replace(lower(coalesce(address,'')),'[^a-z0-9]','','g')=regexp_replace(lower(p_payload->>'address'),'[^a-z0-9]','','g')))));
 IF v_dupes IS NOT NULL AND NOT p_allow_duplicate THEN RETURN jsonb_build_object('duplicates',v_dupes); END IF;
 v_path:=v_org::text||'/po-batch/'||p_source_key||'.pdf';
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='po-intake' AND name=v_path) THEN RAISE EXCEPTION 'The PO document has not finished uploading. Retry this row'; END IF;
 INSERT INTO public.jobs(name,customer_id,customer,site_id,address,category,category_suggestion,due_date,customer_po,po_value,brief,source,created_by,org_id,email_review_flag)
 VALUES(left(p_payload->>'description',200),v_customer,coalesce(v_customer_name,nullif(p_payload->>'customer_name','')),v_site,nullif(p_payload->>'address',''),v_category,'suggested',v_due,nullif(p_payload->>'po_number',''),v_value,(p_payload->>'description')||CASE WHEN length(coalesce(p_payload->>'notes',''))>0 THEN E'\n\n'||(p_payload->>'notes') ELSE '' END,'po_batch',v_uid,v_org,v_customer IS NULL OR v_site IS NULL)
 RETURNING id,reference_number INTO v_job,v_ref;
 INSERT INTO public.job_documents(job_id,document_type,label,file_url,file_name,source,created_by,org_id) VALUES(v_job,'purchase_order','Purchase order','storage://po-intake/'||v_path,'PO - '||coalesce(nullif(p_payload->>'po_number',''),'document')||'.pdf','manual',v_uid,v_org);
 INSERT INTO public.po_import_commits(org_id,request_id,source_key,job_id,payload,created_by) VALUES(v_org,p_request_id,p_source_key,v_job,p_payload,v_uid);
 RETURN jsonb_build_object('job_id',v_job,'reference_number',v_ref,'reused',false);
END $$;
REVOKE ALL ON FUNCTION public.confirm_po_import(uuid,text,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.confirm_po_import(uuid,text,jsonb,boolean) TO authenticated;
