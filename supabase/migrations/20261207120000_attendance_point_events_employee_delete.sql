-- Attendance events belong to their employee and should not block deletion.
-- Preserve the existing referenced columns and other constraint properties.
do $$
declare
  constraint_def text;
begin
  select pg_get_constraintdef(c.oid) into constraint_def
  from pg_constraint c
  where c.conrelid = to_regclass('public.attendance_point_events')
    and c.conname = 'attendance_point_events_employee_id_fkey'
    and c.contype = 'f';

  if constraint_def is not null then
    constraint_def := regexp_replace(constraint_def, ' ON DELETE (NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)', '', 'i');
    constraint_def := regexp_replace(constraint_def, '( DEFERRABLE| NOT DEFERRABLE| NOT VALID)', ' ON DELETE CASCADE\1', 'i');
    if position('ON DELETE CASCADE' in constraint_def) = 0 then
      constraint_def := constraint_def || ' ON DELETE CASCADE';
    end if;
    execute 'alter table public.attendance_point_events drop constraint attendance_point_events_employee_id_fkey';
    execute 'alter table public.attendance_point_events add constraint attendance_point_events_employee_id_fkey '
      || constraint_def;
  end if;
end $$;
