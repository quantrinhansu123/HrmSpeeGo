create or replace function public.submit_employee_approval(p_data jsonb) returns text
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_me public.users%rowtype; v_leader jsonb; v_hr_required boolean; v_data jsonb; v_id text:='-'||replace(gen_random_uuid()::text,'-','');
begin
  select * into v_me from public.users where id=public.current_hr_profile_id() for update;
  if v_me.id is null then raise exception 'Tài khoản chưa liên kết hồ sơ nhân sự.'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' or nullif(btrim(p_data->>'subject'),'') is null or nullif(btrim(p_data->>'content'),'') is null then raise exception 'Vui lòng nhập tiêu đề và nội dung đề xuất.'; end if;
  v_hr_required := coalesce(p_data->>'templateId' = 'late-early' or p_data->>'templateBaseId' = 'late-early', false)
    and (coalesce(v_me.is_team_leader, false) or coalesce(v_me.position, '') ~* 'leader|trưởng');
  if v_hr_required then
    select jsonb_build_object('id', u.id, 'name', u.name, 'avatar', u.avatar_url)
    into v_leader
    from public.users u
    where u.id::text = p_data->'approvalSteps'->0->>'approverId'
      and u.id <> v_me.id and u.role = 'hr'
      and coalesce(nullif(to_jsonb(u)->>'company_id', ''), 'speego-original') = public.current_leave_company_id();
    if v_leader is null then
      raise exception 'Vui lòng chọn HR cùng công ty để phê duyệt.';
    end if;
  else
    v_leader := public.my_team_leader();
  end if;
  v_data:=(p_data-array['requesterId','requesterCode','requesterName','requesterAvatar','createdById','createdByCode','createdByName',
    'companyId','status','approvalSteps','currentStepIndex','createdAt','attendanceSyncStatus','attendanceSyncedAt','code','leaveChargeDays','leavePolicyVersion'])
    ||jsonb_build_object('requesterId',v_me.id,'requesterCode',coalesce(v_me.employee_id,v_me.username,''),'requesterName',v_me.name,'requesterAvatar',v_me.avatar_url,
      'createdById',v_me.id,'createdByCode',coalesce(v_me.employee_id,v_me.username,''),'createdByName',v_me.name,
      'hrApproverRequired',v_hr_required,'companyId',coalesce(nullif(to_jsonb(v_me)->>'company_id',''),'speego-original'),'status','pending','currentStepIndex',0,'createdAt',now(),
      'code',(extract(epoch from clock_timestamp())*1000)::bigint::text,'approvalSteps',jsonb_build_array(jsonb_build_object('approverId',v_leader->>'id',
      'approverName',v_leader->>'name','approverAvatar',v_leader->>'avatar','decision',null,'comment','')));
  insert into public.hr_records(id,collection,data,updated_at) values('approvalRequests::'||v_id,'approvalRequests',v_data,now());
  return v_id;
end;
$$;

create or replace function public.decide_employee_approval(p_id text,p_decision text,p_comment text default '') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_me public.users%rowtype; v_requester public.users%rowtype; v_request public.hr_records%rowtype;
  v_steps jsonb; v_step jsonb; v_index integer; v_status text; v_allowed boolean;
begin
  if p_decision is null or p_decision not in ('approved','rejected') then raise exception 'Quyết định không hợp lệ.'; end if;
  select * into v_me from public.users where id=public.current_hr_profile_id();
  if v_me.id is null then raise exception 'Tài khoản chưa liên kết hồ sơ nhân sự.'; end if;
  select u.* into v_requester from public.users u join public.hr_records r on u.id::text=r.data->>'requesterId'
    where r.id='approvalRequests::'||p_id for update of u;
  select * into v_request from public.hr_records where id='approvalRequests::'||p_id and collection='approvalRequests' for update;
  if v_request.id is null then raise exception 'Không tìm thấy đơn đề xuất.'; end if;
  if coalesce(nullif(v_request.data->>'companyId',''),'speego-original')<>public.current_leave_company_id() then raise exception 'Đơn không thuộc công ty của bạn.'; end if;
  if v_request.data->>'status'<>'pending' then raise exception 'Đơn đã được xử lý.'; end if;
  v_index:=coalesce((v_request.data->>'currentStepIndex')::integer,0); v_steps:=v_request.data->'approvalSteps'; v_step:=v_steps->v_index;
  if v_step is null then raise exception 'Đơn chưa có người phê duyệt.'; end if;
  v_allowed:=coalesce(v_step->>'approverId'=v_me.id::text,false) or v_me.role in ('admin','hr')
    or ((coalesce(v_me.is_team_leader,false) or coalesce(v_me.position,'') ~* 'leader|trưởng')
      and nullif(btrim(v_me.department),'') is not null and lower(btrim(v_me.department))=lower(btrim(v_requester.department))
      and (nullif(btrim(v_me.branch),'') is null or nullif(btrim(v_requester.branch),'') is null or lower(btrim(v_me.branch))=lower(btrim(v_requester.branch))));
  if v_request.data->>'hrApproverRequired' = 'true' then
    v_allowed := v_me.role = 'hr' and v_step->>'approverId' = v_me.id::text;
  end if;
  if not coalesce(v_allowed,false) then raise exception 'Bạn không phải người được chỉ định duyệt đơn này.'; end if;
  if p_decision='rejected' and v_request.data ? 'leaveStartDate' and length(btrim(coalesce(p_comment,'')))<5 then raise exception 'Cần ghi lý do từ chối và thời điểm nghỉ đề xuất khác.'; end if;
  v_step:=v_step||jsonb_build_object('decision',p_decision,'decidedAt',now(),'comment',coalesce(p_comment,''),
    'decidedById',v_me.id,'decidedByName',v_me.name,'decidedByAvatar',v_me.avatar_url);
  v_steps:=jsonb_set(v_steps,array[v_index::text],v_step);
  v_status:=case when p_decision='rejected' then 'rejected' when v_index=jsonb_array_length(v_steps)-1 then 'approved' else 'pending' end;
  update public.hr_records set data=data||jsonb_build_object('approvalSteps',v_steps,'status',v_status,
    'currentStepIndex',case when v_status='pending' then v_index+1 else v_index end),updated_at=now()
    where id=v_request.id returning data into v_request.data;
  return v_request.data;
end;
$$;
