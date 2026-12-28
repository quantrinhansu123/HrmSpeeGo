create policy "hr_records_proposal_followers"
on public.hr_records for select to authenticated
using (
  collection = 'approvalRequests'
  and coalesce(nullif(data->>'companyId', ''), 'speego-original') = public.current_leave_company_id()
  and data->'followers' @> jsonb_build_array(jsonb_build_object('id', public.current_hr_profile_id()::text))
);

create policy "hr_records_read_approval_templates"
on public.hr_records for select to authenticated
using (collection = 'approvalTemplates');

create or replace function public.comment_on_proposal(p_id text, p_verdict text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user public.users%rowtype;
  v_record public.hr_records%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_comments jsonb;
begin
  select * into v_user from public.users where auth_user_id = auth.uid();
  if not found then
    raise exception 'Vui lòng đăng nhập bằng tài khoản Supabase Auth.' using errcode = '42501';
  end if;

  if p_verdict is null or p_verdict not in ('du-dieu-kien', 'khong-du-dieu-kien')
     or char_length(v_reason) > 2000
     or (p_verdict = 'khong-du-dieu-kien' and v_reason = '') then
    raise exception 'Kết luận hoặc lý do góp ý không hợp lệ.' using errcode = '22023';
  end if;

  select * into v_record from public.hr_records
  where id = 'approvalRequests::' || p_id and collection = 'approvalRequests'
  for update;
  if not found
     or coalesce(nullif(v_record.data->>'companyId', ''), 'speego-original') is distinct from public.current_leave_company_id()
     or (
       v_user.role is distinct from 'admin'
       and v_record.data->>'requesterId' is distinct from v_user.id::text
       and not coalesce(v_record.data->'followers' @> jsonb_build_array(jsonb_build_object('id', v_user.id::text)), false)
       and not coalesce(v_record.data->'approvalSteps' @> jsonb_build_array(jsonb_build_object('approverId', v_user.id::text)), false)
     ) then
    raise exception 'Bạn không có quyền góp ý cho đề xuất này.' using errcode = '42501';
  end if;

  if v_record.data->>'status' is distinct from 'pending' then
    raise exception 'Đề xuất đã xử lý xong.' using errcode = '22023';
  end if;

  v_comments := case when jsonb_typeof(v_record.data->'comments') = 'array'
    then v_record.data->'comments' else '[]'::jsonb end;
  v_comments := v_comments || jsonb_build_array(jsonb_build_object(
    'id', gen_random_uuid(),
    'authorId', v_user.id,
    'authorName', v_user.name,
    'verdict', p_verdict,
    'reason', v_reason,
    'createdAt', now()
  ));
  update public.hr_records set data = jsonb_set(data, '{comments}', v_comments), updated_at = now()
  where id = v_record.id;
  return v_comments;
end;
$$;

create or replace function public.delete_completed_proposals(p_ids text[])
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user public.users%rowtype;
  v_removed text[];
begin
  select * into v_user from public.users where auth_user_id = auth.uid();
  if not found then
    raise exception 'Vui lòng đăng nhập bằng tài khoản Supabase Auth.' using errcode = '42501';
  end if;
  with removed as (
    delete from public.hr_records
    where collection = 'approvalRequests'
      and id in (select 'approvalRequests::' || item from unnest(p_ids) as item)
      and coalesce(nullif(data->>'companyId', ''), 'speego-original') = public.current_leave_company_id()
      and data->>'status' in ('approved', 'rejected')
      and (v_user.role = 'admin' or data->>'requesterId' = v_user.id::text)
    returning substring(id from length('approvalRequests::') + 1) as request_id
  )
  select coalesce(array_agg(request_id), array[]::text[]) into v_removed from removed;
  return v_removed;
end;
$$;

revoke all on function public.comment_on_proposal(text, text, text) from public, anon;
revoke all on function public.delete_completed_proposals(text[]) from public, anon;
grant execute on function public.comment_on_proposal(text, text, text) to authenticated;
grant execute on function public.delete_completed_proposals(text[]) to authenticated;

create or replace function public.submit_work_proposal(p_data jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user public.users%rowtype;
  v_company text;
  v_steps jsonb;
  v_followers jsonb;
  v_id text := '-' || replace(gen_random_uuid()::text, '-', '');
  v_data jsonb;
begin
  select * into v_user from public.users where auth_user_id = auth.uid() for update;
  if not found then
    raise exception 'Vui lòng đăng nhập bằng tài khoản Supabase Auth.' using errcode = '42501';
  end if;
  v_company := public.current_leave_company_id();
  if jsonb_typeof(p_data) is distinct from 'object'
     or nullif(btrim(p_data->>'subject'), '') is null
     or nullif(btrim(p_data->>'content'), '') is null
     or p_data->>'templateId' = 'leave' or p_data->>'templateBaseId' = 'leave'
     or p_data->>'attendanceSync' in ('paid-leave', 'unpaid-leave')
     or p_data ?| array['leaveStartDate', 'leaveDate']
     or jsonb_typeof(p_data->'approvalSteps') is distinct from 'array' then
    raise exception 'Nội dung đề xuất hoặc luồng phê duyệt không hợp lệ.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_data->'approvalSteps') not between 1 and 4 then
    raise exception 'Chọn từ 1 đến 4 người phê duyệt.' using errcode = '22023';
  end if;

  select jsonb_agg(jsonb_build_object(
    'approverId', u.id, 'approverName', u.name, 'approverAvatar', u.avatar_url,
    'decision', null, 'comment', ''
  ) order by step.ordinality)
  into v_steps
  from jsonb_array_elements(p_data->'approvalSteps') with ordinality as step(value, ordinality)
  join public.users u on u.id::text = step.value->>'approverId'
    and coalesce(nullif(to_jsonb(u)->>'company_id', ''), 'speego-original') = v_company
    and u.id <> v_user.id;
  if coalesce(jsonb_array_length(v_steps), 0) <> jsonb_array_length(p_data->'approvalSteps')
     or exists (select 1 from jsonb_array_elements(v_steps) step group by step->>'approverId' having count(*) > 1) then
    raise exception 'Người phê duyệt phải khác nhau và thuộc cùng công ty.' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'avatar', u.avatar_url)), '[]'::jsonb)
  into v_followers
  from public.users u
  where coalesce(nullif(to_jsonb(u)->>'company_id', ''), 'speego-original') = v_company
    and u.id <> v_user.id
    and p_data->'followers' @> jsonb_build_array(jsonb_build_object('id', u.id::text));

  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_data
  from jsonb_each(p_data)
  where key in ('templateType', 'templateId', 'templateBaseId', 'subject', 'content',
    'attachments', 'attendanceDate', 'quotaEnabled', 'quotaLimit', 'quotaPeriod',
    'quotaUsedBefore', 'quotaRemainingAfter', 'recruitPosition', 'recruitLevel',
    'recruitExperience', 'recruitQuantity', 'recruitDepartment', 'recruitDescription');
  v_data := v_data || jsonb_build_object(
    'requesterId', v_user.id, 'requesterName', v_user.name, 'requesterAvatar', v_user.avatar_url,
    'requesterCode', coalesce(v_user.employee_id, v_user.username, ''),
    'createdById', v_user.id, 'createdByName', v_user.name,
    'companyId', v_company, 'status', 'pending', 'currentStepIndex', 0,
    'approvalSteps', v_steps, 'followers', v_followers, 'createdAt', now(),
    'code', (extract(epoch from clock_timestamp()) * 1000)::bigint::text
  );
  insert into public.hr_records(id, collection, data, updated_at)
  values ('approvalRequests::' || v_id, 'approvalRequests', v_data, now());
  return v_id;
end;
$$;

revoke all on function public.submit_work_proposal(jsonb) from public, anon;
grant execute on function public.submit_work_proposal(jsonb) to authenticated;
