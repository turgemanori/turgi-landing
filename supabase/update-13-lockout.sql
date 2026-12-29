-- עדכון 13: הגבלת ניסיונות לסיסמת הניהול ולקודי הנחה.
-- מריצים פעם אחת ב-SQL Editor. משנה רק את שתי הפונקציות האלה ולא נוגע בנתונים.
--
-- הספירה נשמרת במונים (sequence) ולא בטבלה, כי מונה לא מתבטל כשהבקשה נגמרת בשגיאה.
--
-- הגבלות: סיסמה: 10 ניסיונות כושלים ב-15 דקות מאותה כתובת, 100 מכל הכתובות יחד.
--          קוד הנחה: 8 בשעה מאותה כתובת, 200 מכל הכתובות יחד.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

do $$
declare i int; s text;
begin
  foreach s in array array['pass', 'code'] loop
    execute format('create sequence if not exists private.%I', s || '_all');
    for i in 0..31 loop
      execute format('create sequence if not exists private.%I', s || '_' || i);
    end loop;
  end loop;
end $$;

-- המונה של הכתובת ששלחה את הבקשה (32 מונים, לפי הכתובת)
create or replace function private._slot(p_scope text)
returns text language plpgsql set search_path = '' as $$
declare h json := nullif(current_setting('request.headers', true), '')::json; ip text;
begin
  ip := coalesce(nullif(h->>'cf-connecting-ip', ''), trim(split_part(h->>'x-forwarded-for', ',', 1)), '');
  return format('private.%s_%s', p_scope, pg_catalog.hashtext(ip) & 31);
end $$;

-- ערך המונה הוא "מספר חלון הזמן * 100000 + כמה נכשלו בו"
create or replace function private._fails(p_seq text, p_window bigint)
returns bigint language plpgsql set search_path = '' as $$
declare v bigint;
begin
  execute 'select last_value from ' || p_seq::regclass into v;
  return case when v / 100000 = p_window then v % 100000 else 0 end;
end $$;

create or replace function private._fail_add(p_seq text, p_window bigint)
returns void language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.setval(p_seq::regclass, p_window * 100000 + least(private._fails(p_seq, p_window) + 1, 99999));
end $$;

create or replace function public._admin_ok(p_pass text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare
  w bigint := floor(extract(epoch from clock_timestamp()) / 900);
  s text := private._slot('pass');
  ok boolean;
begin
  -- כניסה רק בבקשות שאפשר לספור
  if current_setting('transaction_read_only') = 'on' then return false; end if;
  -- בדיקה אחת בכל רגע, כדי שהרבה ניסיונות במקביל לא יעקפו את הספירה
  perform pg_advisory_xact_lock(hashtext('turgi_pass'));
  if private._fails(s, w) >= 10 or private._fails('private.pass_all', w) >= 100 then
    raise exception 'ADMIN_LOCKED';
  end if;
  -- הסיסמה לדוגמה CHANGE_ME לעולם לא תעבוד, גם אם שכחתם להחליף אותה
  ok := coalesce(p_pass, '') <> 'CHANGE_ME'
    and exists (select 1 from admin_secret where pass_hash = extensions.crypt(coalesce(p_pass, ''), pass_hash));
  if not ok then
    perform private._fail_add(s, w);
    perform private._fail_add('private.pass_all', w);
  end if;
  return ok;
end $$;
revoke all on function public._admin_ok(text) from public, anon, authenticated;

create or replace function public.lead_code(p_token text, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  l leads; v_code text := upper(regexp_replace(coalesce(p_code,''), '\s', '', 'g')); v_pct integer;
  w bigint := floor(extract(epoch from clock_timestamp()) / 3600);
  s text := private._slot('code');
begin
  select * into l from leads where token = p_token for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if l.status not in ('lead','pending','declined','expired') then raise exception 'LOCKED'; end if;
  if v_code = '' then
    update leads set discount_code = null, discount_code_pct = null, updated_at = now() where id = l.id;
    if l.status = 'pending' then perform _snapshot(l.id); end if;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('turgi_code'));
  if private._fails(s, w) >= 8 or private._fails('private.code_all', w) >= 200 then
    raise exception 'CODE_TRIES';
  end if;
  v_pct := case when v_code ~ '^[A-Z0-9_-]{3,20}$' then _code_ok(v_code, l.id) else 0 end;
  if v_pct = 0 then
    perform private._fail_add(s, w);
    perform private._fail_add('private.code_all', w);
    raise exception 'CODE_INVALID';
  end if;
  if v_pct < 0 then raise exception 'CODE_USED_UP'; end if;
  update leads set discount_code = v_code, discount_code_pct = v_pct, updated_at = now() where id = l.id;
  if l.status = 'pending' then perform _snapshot(l.id); end if;
end $$;
