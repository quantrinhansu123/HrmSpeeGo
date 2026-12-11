-- Chặn trùng mã nhân viên ở tầng cơ sở dữ liệu.
-- Index duy nhất hiện có trên employee_id/username chỉ phân biệt đúng chữ,
-- nên "NV001" và "nv001"/"NV-001" vẫn cùng tồn tại dù chấm công khớp theo mã
-- đã chuẩn hóa (không phân biệt hoa/thường, dấu cách, dấu gạch). Hàm dưới đây
-- chuẩn hóa mã giống hệ thống: chữ thường, chỉ giữ ký tự a-z0-9.

create or replace function public.normalize_employee_code_key(p_value text)
returns text
language sql
immutable
strict
parallel safe
set search_path = public
as $$
  select lower(regexp_replace(p_value, '[^a-zA-Z0-9]', '', 'g'));
$$;

-- Nếu dữ liệu hiện tại đã có mã trùng sau chuẩn hóa, migration bỏ qua index
-- tương ứng (chỉ ghi NOTICE) thay vì báo lỗi; dọn dữ liệu trùng rồi chạy
-- lại phần tạo index trong file này.
do $$
begin
  if exists (
    select 1
    from public.users
    where employee_id is not null
      and public.normalize_employee_code_key(employee_id) <> ''
    group by public.normalize_employee_code_key(employee_id)
    having count(*) > 1
  ) then
    raise notice 'Bỏ qua users_employee_id_normalized_unique: còn mã nhân viên trùng sau chuẩn hóa (VD: NV001 va nv001). Hãy dọn dữ liệu trùng rồi tạo lại index.';
  else
    execute $idx$
      create unique index if not exists users_employee_id_normalized_unique
      on public.users ((public.normalize_employee_code_key(employee_id)))
      where employee_id is not null
        and public.normalize_employee_code_key(employee_id) <> ''
    $idx$;
  end if;

  if exists (
    select 1
    from public.users
    where username is not null
      and public.normalize_employee_code_key(username) <> ''
    group by public.normalize_employee_code_key(username)
    having count(*) > 1
  ) then
    raise notice 'Bỏ qua users_username_normalized_unique: còn tên đăng nhập trùng sau chuẩn hóa. Hãy dọn dữ liệu trùng rồi tạo lại index.';
  else
    execute $idx$
      create unique index if not exists users_username_normalized_unique
      on public.users ((public.normalize_employee_code_key(username)))
      where username is not null
        and public.normalize_employee_code_key(username) <> ''
    $idx$;
  end if;
end $$;
