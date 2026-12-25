-- עדכון 11: מחירים ותוכן חבילות מדף המנהל, אחוז הנחה כללי, קודי הנחה, ותשלום ישיר בביט.
-- להרצה פעם אחת ב-SQL Editor של Supabase (פרויקט turgi-booking).
-- הכול תוספות: אף עמודה לא נמחקת, והגרסה הקודמת של האתר ממשיכה לעבוד כרגיל.
-- המחיר הסופי והמקדמה מחושבים כאן במסד, לא בדפדפן.

-- ===== 1. החבילות =====
create table if not exists public.packages (
  id text primary key check (id in ('basic','premium')),
  name text not null check (char_length(name) between 1 and 60),
  price integer not null check (price between 0 and 100000),
  tagline text check (tagline is null or char_length(tagline) <= 200),
  features jsonb not null default '[]'::jsonb check (jsonb_typeof(features) = 'array' and jsonb_array_length(features) <= 12),
  reason text check (reason is null or char_length(reason) <= 600),
  sort integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.packages enable row level security;

-- אותם ערכים שהיו ב-js/config.js, כדי ששום מחיר לא ישתנה בהרצה
insert into public.packages (id, name, price, tagline, features, reason, sort) values
  ('basic', 'חבילה קלאסית', 1200, 'שעה אחת, לוקיישן אחד, בלי למהר',
   '["שעת צילום בלוקיישן שתבחרו", "100 תמונות ערוכות באיכות מלאה"]'::jsonb,
   'שעה בלוקיישן אחד זה בדיוק מה שצריך כדי לתפוס את האור היפה ואת החיבור ביניכם, בלי למהר.', 1),
  ('premium', 'חבילת פרימיום', 1500, 'בלי לחץ של זמן, כמה לוקיישנים וסיפור שלם',
   '["צילום בלי הגבלת זמן", "כמה לוקיישנים, ואפשר להחליף לוק", "150 תמונות ערוכות באיכות מלאה", "אלבום מודפס"]'::jsonb,
   'לרגע כזה שווה לקחת זמן בלי לחץ, יותר מנוף אחד, ואלבום מודפס שיישאר אצלכם על השולחן.', 2)
on conflict (id) do nothing;

-- ===== 2. הגדרות: הנחה כללית, מקדמה, ביט =====
alter table public.site_settings
  add column if not exists sale_percent integer not null default 0 check (sale_percent between 0 and 90),
  add column if not exists deposit_percent integer not null default 10 check (deposit_percent between 1 and 100),
  add column if not exists bit_phone text check (bit_phone is null or bit_phone ~ '^05[0-9]{8}$'),
  add column if not exists bit_name text check (bit_name is null or char_length(bit_name) <= 60);

-- ===== 3. קודי הנחה =====
create table if not exists public.discount_codes (
  code text primary key check (code ~ '^[A-Z0-9_-]{3,20}$'),
  percent integer not null check (percent between 1 and 90),
  active boolean not null default true,
  max_uses integer check (max_uses is null or max_uses between 1 and 10000),
  expires_on date,
  note text check (note is null or char_length(note) <= 120),
  created_at timestamptz not null default now()
);
alter table public.discount_codes enable row level security;

-- ===== 4. בכל זוג: המחיר שנקבע לו =====
alter table public.leads
  add column if not exists discount_code text check (discount_code is null or char_length(discount_code) <= 20),
  add column if not exists discount_code_pct integer check (discount_code_pct is null or discount_code_pct between 1 and 90),
  add column if not exists price_list integer check (price_list is null or price_list between 0 and 100000),
  add column if not exists discount_percent integer check (discount_percent is null or discount_percent between 0 and 90),
  add column if not exists discount_source text check (discount_source is null or discount_source in ('none','sale','code')),
  add column if not exists price_final integer check (price_final is null or price_final between 0 and 100000),
  add column if not exists deposit_amount integer check (deposit_amount is null or deposit_amount between 0 and 100000),
  add column if not exists bit_claimed_at timestamptz,
  add column if not exists balance_bit_claimed_at timestamptz,
  add column if not exists code_fails integer not null default 0,
  add column if not exists code_fail_at timestamptz;

-- ===== 5. חישוב מחיר =====
-- מחיר מיוחד לזוג (מדף המנהל) גובר על המחיר הרגיל, ואז לא חלה עליו ההנחה הכללית.
-- הנחה כללית וקוד הנחה לא מצטברים: חלה הגבוהה מביניהן.
create or replace function public._quote(l public.leads, p_pkg text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_pkg packages; v_set site_settings;
  v_special integer; v_list integer; v_sale integer := 0; v_code integer := 0;
  v_pct integer := 0; v_src text := 'none'; v_final integer; v_dep integer;
begin
  select * into v_pkg from packages where id = p_pkg;
  if not found then return null; end if;
  select * into v_set from site_settings where id = 1;
  v_special := case p_pkg when 'basic' then l.price_basic when 'premium' then l.price_premium end;
  v_list := coalesce(v_special, v_pkg.price);
  if v_special is null then v_sale := coalesce(v_set.sale_percent, 0); end if;
  if l.discount_code is not null then v_code := coalesce(l.discount_code_pct, 0); end if;
  if v_code > 0 and v_code >= v_sale then v_pct := v_code; v_src := 'code';
  elsif v_sale > 0 then v_pct := v_sale; v_src := 'sale';
  end if;
  v_final := round(v_list * (100 - v_pct) / 100.0);
  v_dep := round(v_final * coalesce(v_set.deposit_percent, 10) / 100.0);
  return jsonb_build_object('package', p_pkg, 'list', v_list, 'percent', v_pct, 'source', v_src,
    'code', case when v_src = 'code' then l.discount_code end,
    'special', v_special is not null, 'final', v_final, 'deposit', v_dep);
end $function$;

-- שומר בזוג את המחיר של החבילה שבחר. מקדמה ששולמה כבר לא משתנה.
create or replace function public._snapshot(p_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l leads; q jsonb;
begin
  select * into l from leads where id = p_id;
  if not found then return; end if;
  if l.package is null then
    update leads set price_list = null, discount_percent = null, discount_source = null,
      price_final = null, deposit_amount = case when deposit_paid_at is null then null else deposit_amount end
    where id = p_id;
    return;
  end if;
  q := _quote(l, l.package);
  update leads set
    price_list = (q->>'list')::int, discount_percent = (q->>'percent')::int, discount_source = q->>'source',
    price_final = (q->>'final')::int,
    deposit_amount = case when deposit_paid_at is null then (q->>'deposit')::int else coalesce(deposit_amount, (q->>'deposit')::int) end
  where id = p_id;
end $function$;

-- כמה זוגות כבר השתמשו בקוד (שלחו בקשה איתו)
create or replace function public._code_uses(p_code text, p_except uuid default null)
 returns integer
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select count(*)::int from leads
  where discount_code = p_code and (p_except is null or id <> p_except)
    and status in ('pending','awaiting_deposit','booked','shot','delivered');
$function$;

create or replace function public._code_ok(p_code text, p_except uuid default null)
 returns integer
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare c discount_codes;
begin
  select * into c from discount_codes where code = p_code;
  if not found or not c.active or (c.expires_on is not null and c.expires_on < _today()) then return 0; end if;
  if c.max_uses is not null and _code_uses(p_code, p_except) >= c.max_uses then return -1; end if;
  return c.percent;
end $function$;

create or replace function public._public_packages()
 returns json
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(json_agg(json_build_object('id', id, 'name', name, 'price', price, 'tagline', tagline,
    'features', features, 'reason', reason) order by sort, id), '[]'::json) from packages;
$function$;

-- ===== 6. הזוג: קוד הנחה =====
create or replace function public.lead_code(p_token text, p_code text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l leads; v_code text := upper(regexp_replace(coalesce(p_code,''), '\s', '', 'g')); v_pct integer;
begin
  select * into l from leads where token = p_token for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if l.status not in ('lead','pending','declined','expired') then raise exception 'LOCKED'; end if;
  if v_code = '' then
    update leads set discount_code = null, discount_code_pct = null, updated_at = now() where id = l.id;
    if l.status = 'pending' then perform _snapshot(l.id); end if;
    return;
  end if;
  if l.code_fail_at > now() - interval '1 hour' and l.code_fails >= 8 then raise exception 'CODE_TRIES'; end if;
  v_pct := case when v_code ~ '^[A-Z0-9_-]{3,20}$' then _code_ok(v_code, l.id) else 0 end;
  if v_pct = 0 then
    update leads set
      code_fails = case when code_fail_at > now() - interval '1 hour' then code_fails + 1 else 1 end,
      code_fail_at = now()
    where id = l.id;
    raise exception 'CODE_INVALID';
  end if;
  if v_pct < 0 then raise exception 'CODE_USED_UP'; end if;
  update leads set discount_code = v_code, discount_code_pct = v_pct, code_fails = 0, updated_at = now() where id = l.id;
  if l.status = 'pending' then perform _snapshot(l.id); end if;
end $function$;

-- ===== 7. הזוג: "שילמתי בביט" (לא סוגר את התאריך לבד. אורי מאשר בדף המנהל) =====
create or replace function public.lead_bit_claim(p_token text, p_what text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l leads; v_url text; v_amt integer;
begin
  perform _expire();
  select * into l from leads where token = p_token for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  select site_url into v_url from site_settings where id = 1;
  if p_what = 'deposit' then
    if l.status <> 'awaiting_deposit' then raise exception 'HOLD_EXPIRED'; end if;
    if l.bit_claimed_at is not null then return; end if;
    if l.price_final is null then perform _snapshot(l.id); select * into l from leads where id = l.id; end if;
    update leads set bit_claimed_at = now(),
      hold_until = greatest(hold_until, now() + interval '48 hours'), updated_at = now()
    where id = l.id;
    perform _notify('ביט: ' || l.names || ' כתבו ששילמו מקדמה',
      'סכום: ₪' || coalesce(l.deposit_amount, 0) || ' · ' || to_char(l.day, 'DD/MM') ||
      E'\nלבדוק בביט ולאשר בדף המנהל', v_url || '/admin');
  elsif p_what = 'balance' then
    if l.balance_open_at is null or l.full_paid_at is not null then raise exception 'LOCKED'; end if;
    if l.balance_bit_claimed_at is not null then return; end if;
    if l.price_final is null then perform _snapshot(l.id); select * into l from leads where id = l.id; end if;
    v_amt := coalesce(l.price_final, 0) - coalesce(l.deposit_amount, 0);
    update leads set balance_bit_claimed_at = now(), updated_at = now() where id = l.id;
    perform _notify('ביט: ' || l.names || ' כתבו ששילמו את היתרה',
      'סכום: ₪' || v_amt || E'\nלבדוק בביט ולאשר בדף המנהל', v_url || '/admin');
  else
    raise exception 'BAD_INPUT';
  end if;
end $function$;

-- ===== 8. פונקציות קיימות, עם המחיר מהמסד =====
create or replace function public.lead_get(p_token text)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l leads; s site_settings;
begin
  perform _expire();
  select * into l from leads where token = p_token;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into s from site_settings where id = 1;
  return json_build_object(
    'names', l.names, 'status', l.status, 'recommended', l.recommended,
    'occasion', l.occasion, 'landscape', l.landscape, 'timing', l.timing,
    'day', l.day, 'package', l.package, 'hold_until', l.hold_until,
    'deposit_paid_at', l.deposit_paid_at, 'email', l.email,
    'page_title', l.page_title, 'page_note', l.page_note,
    'price_basic', l.price_basic, 'price_premium', l.price_premium,
    'location', l.location,
    'pref_style', l.pref_style, 'pref_location', l.pref_location, 'prefs_at', l.prefs_at,
    'approval_sent_at', l.approval_sent_at, 'finished_sent_at', l.finished_sent_at,
    'balance_open_at', l.balance_open_at, 'full_paid_at', l.full_paid_at,
    'review', l.review, 'review_at', l.review_at,
    'photos', coalesce((select json_agg(json_build_object('id', id, 'name', name) order by created_at)
                        from lead_photos where lead_id = l.id), '[]'::json),
    'dates', coalesce((select json_agg(d) from (select * from _available(l.id) limit 200) a(d)), '[]'::json),
    -- חדש: חבילות, מחירים והנחות מהמסד
    'packages', _public_packages(),
    'quotes', (select json_object_agg(p.id, _quote(l, p.id)) from packages p),
    'deposit_percent', s.deposit_percent,
    'discount_code', l.discount_code, 'discount_code_pct', l.discount_code_pct,
    'price_list', l.price_list, 'discount_percent', l.discount_percent, 'discount_source', l.discount_source,
    'price_final', l.price_final, 'deposit_amount', l.deposit_amount,
    'deposit_method', l.deposit_method, 'full_paid_method', l.full_paid_method,
    'bit_claimed_at', l.bit_claimed_at, 'balance_bit_claimed_at', l.balance_bit_claimed_at,
    'bit', case when l.status = 'awaiting_deposit' or (l.balance_open_at is not null and l.full_paid_at is null)
                then json_build_object('phone', s.bit_phone, 'name', s.bit_name) end
  );
end $function$;

create or replace function public.lead_request(p_token text, p_day date, p_package text, p_terms boolean)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l leads; v_url text; v_pct integer;
begin
  perform _expire();
  select * into l from leads where token = p_token for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not coalesce(p_terms, false) then raise exception 'TERMS_REQUIRED'; end if;
  if p_package not in ('basic','premium') then raise exception 'BAD_PACKAGE'; end if;
  if l.status not in ('lead','pending','declined','expired') then raise exception 'LOCKED'; end if;
  if p_day is null or p_day not in (select * from _available(l.id)) then raise exception 'DATE_NOT_AVAILABLE'; end if;
  -- קוד הנחה נבדק שוב ברגע השליחה (אולי פג או נגמר בינתיים)
  if l.discount_code is not null then
    v_pct := _code_ok(l.discount_code, l.id);
    if v_pct <= 0 then
      raise exception '%', case when v_pct < 0 then 'CODE_USED_UP' else 'CODE_GONE' end;
    end if;
  end if;

  update leads set day = p_day, package = p_package, status = 'pending',
    requested_at = now(), terms_accepted_at = now(), hold_until = null, updated_at = now()
  where id = l.id;
  perform _snapshot(l.id);

  select site_url into v_url from site_settings where id = 1;
  perform _notify('בקשת תאריך: ' || l.names,
    to_char(p_day, 'DD/MM/YYYY') || ' · ' || case p_package when 'premium' then 'פרימיום' else 'קלאסית' end
      || case when l.discount_code is not null then ' · קוד ' || l.discount_code else '' end
      || E'\nמחכה לאישור שלך', v_url || '/admin');
end $function$;

create or replace function public.admin_lead_action(p_pass text, p_id uuid, p_action text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l leads;
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  perform _expire();
  select * into l from leads where id = p_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  if p_action in ('approve', 'extend') then
    if l.day is null then raise exception 'NO_DATE'; end if;
    if l.day in (select * from _taken(l.id)) then raise exception 'DATE_TAKEN'; end if;
    if p_action = 'approve' and l.status not in ('pending','declined','expired') then raise exception 'LOCKED'; end if;
    if p_action = 'extend' and l.status not in ('awaiting_deposit','expired') then raise exception 'LOCKED'; end if;
    update leads set status = 'awaiting_deposit', hold_until = _next_morning(),
      approved_at = coalesce(approved_at, now()),
      bit_claimed_at = case when p_action = 'approve' then null else bit_claimed_at end,
      updated_at = now() where id = l.id;
    if l.price_final is null then perform _snapshot(l.id); end if;
  elsif p_action = 'decline' then
    update leads set status = 'declined', hold_until = null, updated_at = now() where id = l.id;
  elsif p_action = 'mark_paid' then
    if l.day is null then raise exception 'NO_DATE'; end if;
    if l.day in (select * from _taken(l.id)) then raise exception 'DATE_TAKEN'; end if;
    if l.price_final is null then perform _snapshot(l.id); end if;
    update leads set status = 'booked', hold_until = null, deposit_paid_at = coalesce(deposit_paid_at, now()),
      deposit_method = coalesce(deposit_method, case when bit_claimed_at is not null then 'bit' else 'manual' end),
      updated_at = now() where id = l.id;
  elsif p_action = 'open_balance' then
    if l.status not in ('booked','shot','delivered') then raise exception 'LOCKED'; end if;
    update leads set balance_open_at = coalesce(balance_open_at, now()), updated_at = now() where id = l.id;
  elsif p_action = 'mark_full_paid' then
    if l.status not in ('booked','shot','delivered') then raise exception 'LOCKED'; end if;
    update leads set balance_open_at = coalesce(balance_open_at, now()), full_paid_at = coalesce(full_paid_at, now()),
      full_paid_method = coalesce(full_paid_method, case when balance_bit_claimed_at is not null then 'bit' else 'manual' end),
      updated_at = now() where id = l.id;
  elsif p_action = 'shot' then
    update leads set status = 'shot', updated_at = now() where id = l.id;
  elsif p_action = 'delivered' then
    update leads set status = 'delivered', updated_at = now() where id = l.id;
  elsif p_action = 'restore' then
    update leads set status = case when day is null then 'lead' else 'pending' end,
      hold_until = null, updated_at = now() where id = l.id;
  elsif p_action = 'delete' then
    delete from leads where id = l.id;
  else
    raise exception 'BAD_ACTION';
  end if;
end $function$;

create or replace function public.admin_lead_save(p_pass text, p_id uuid, p_data jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l leads; v_day date;
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  select * into l from leads where id = p_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  v_day := case when p_data ? 'day' then nullif(p_data->>'day','')::date else l.day end;
  if v_day is distinct from l.day
     and l.status in ('awaiting_deposit','booked','shot','delivered')
     and v_day in (select * from _taken(l.id)) then
    raise exception 'DATE_TAKEN';
  end if;
  update leads set
    day = v_day,
    package = case when p_data ? 'package' then nullif(p_data->>'package','') else package end,
    recommended = case when p_data ? 'recommended' and p_data->>'recommended' in ('basic','premium') then p_data->>'recommended' else recommended end,
    names = case when p_data ? 'names' and char_length(trim(p_data->>'names')) >= 2 then trim(p_data->>'names') else names end,
    phone = case when p_data ? 'phone' and char_length(regexp_replace(p_data->>'phone','[^0-9+]','','g')) >= 9
                 then regexp_replace(p_data->>'phone','[^0-9+]','','g') else phone end,
    location = case when p_data ? 'location' then nullif(trim(p_data->>'location'),'') else location end,
    travel_minutes = case when p_data ? 'travel_minutes' then nullif(p_data->>'travel_minutes','')::int else travel_minutes end,
    admin_note = case when p_data ? 'admin_note' then nullif(trim(p_data->>'admin_note'),'') else admin_note end,
    email = case when p_data ? 'email' then nullif(lower(trim(p_data->>'email')),'') else email end,
    page_title = case when p_data ? 'page_title' then nullif(trim(p_data->>'page_title'),'') else page_title end,
    page_note = case when p_data ? 'page_note' then nullif(trim(p_data->>'page_note'),'') else page_note end,
    price_basic = case when p_data ? 'price_basic' then nullif(p_data->>'price_basic','')::int else price_basic end,
    price_premium = case when p_data ? 'price_premium' then nullif(p_data->>'price_premium','')::int else price_premium end,
    updated_at = now()
  where id = l.id;
  -- שינוי חבילה או מחיר מיוחד: מחשבים מחדש את המחיר של הזוג
  if (p_data ? 'package' or p_data ? 'price_basic' or p_data ? 'price_premium') and l.status <> 'lead' then
    perform _snapshot(l.id);
  end if;
end $function$;

create or replace function public.admin_leads(p_pass text)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  perform _expire();
  return json_build_object(
    'dates', coalesce((select json_agg(day order by day) from open_dates where day >= _today() - 30), '[]'::json),
    'leads', coalesce((select json_agg(l order by l.created_at desc) from (
        select * from leads
        where created_at > now() - interval '400 days' or day >= _today() - 60) l), '[]'::json),
    'settings', (select json_build_object('cal_key', cal_key, 'ntfy_topic', ntfy_topic, 'site_url', site_url)
                 from site_settings where id = 1),
    'packages', _public_packages(),
    'deposit_percent', (select deposit_percent from site_settings where id = 1)
  );
end $function$;

create or replace function public.calendar_feed(p_key text)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if coalesce(p_key,'') = '' or not exists (select 1 from site_settings where id = 1 and cal_key = p_key) then
    raise exception 'BAD_KEY';
  end if;
  perform _expire();
  return json_build_object(
    'site_url', (select site_url from site_settings where id = 1),
    'packages', _public_packages(),
    'open', coalesce((select json_agg(d) from (
        select o.day from open_dates o
        where o.day >= _today() - 7
          and o.day not in (select day from leads where day is not null
                            and status in ('pending','awaiting_deposit','booked','shot','delivered'))
        order by o.day) x(d)), '[]'::json),
    'items', coalesce((select json_agg(i) from (
        select id, token, names, phone, email, instagram, occasion, landscape, timing, day, package, status,
               hold_until, deposit_paid_at, deposit_method, location, travel_minutes, admin_note, updated_at,
               price_basic, price_premium, pref_style, pref_location,
               price_final, deposit_amount, discount_code, discount_percent, bit_claimed_at
        from leads
        where day is not null and day >= _today() - 60
          and status in ('pending','awaiting_deposit','booked','shot','delivered')
        order by day) i), '[]'::json)
  );
end $function$;

-- ===== 9. דף המנהל: מחירים, הנחות וביט =====
create or replace function public.admin_pricing(p_pass text)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  return json_build_object(
    'packages', _public_packages(),
    'settings', (select json_build_object('sale_percent', sale_percent, 'deposit_percent', deposit_percent,
                   'bit_phone', bit_phone, 'bit_name', bit_name) from site_settings where id = 1),
    'codes', coalesce((select json_agg(json_build_object('code', c.code, 'percent', c.percent, 'active', c.active,
                   'max_uses', c.max_uses, 'expires_on', c.expires_on, 'note', c.note, 'uses', _code_uses(c.code))
                   order by c.created_at desc) from discount_codes c), '[]'::json)
  );
end $function$;

create or replace function public.admin_packages_save(p_pass text, p_packages jsonb)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare r jsonb; v_feat jsonb;
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  if jsonb_typeof(p_packages) <> 'array' then raise exception 'BAD_INPUT'; end if;
  for r in select * from jsonb_array_elements(p_packages) loop
    if r->>'id' not in ('basic','premium') then raise exception 'BAD_INPUT'; end if;
    if char_length(btrim(coalesce(r->>'name',''))) < 1 then raise exception 'PKG_NAME_REQUIRED'; end if;
    if coalesce(r->>'price','') !~ '^[0-9]{1,6}$' or (r->>'price')::int > 100000 then raise exception 'PKG_PRICE_INVALID'; end if;
    select coalesce(jsonb_agg(to_jsonb(btrim(x))), '[]'::jsonb) into v_feat
      from jsonb_array_elements_text(case when jsonb_typeof(r->'features') = 'array' then r->'features' else '[]'::jsonb end) x
      where btrim(x) <> '';
    update packages set
      name = btrim(r->>'name'),
      price = (r->>'price')::int,
      tagline = nullif(btrim(coalesce(r->>'tagline','')), ''),
      features = v_feat,
      reason = nullif(btrim(coalesce(r->>'reason','')), ''),
      updated_at = now()
    where id = r->>'id';
  end loop;
  return _public_packages();
end $function$;

create or replace function public.admin_pricing_save(p_pass text, p_sale integer, p_bit_phone text, p_bit_name text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_phone text := regexp_replace(coalesce(p_bit_phone,''), '[^0-9]', '', 'g');
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  if p_sale is null or p_sale < 0 or p_sale > 90 then raise exception 'SALE_INVALID'; end if;
  if v_phone like '972%' then v_phone := '0' || substr(v_phone, 4); end if;
  if v_phone <> '' and v_phone !~ '^05[0-9]{8}$' then raise exception 'BIT_PHONE_INVALID'; end if;
  update site_settings set sale_percent = p_sale, bit_phone = nullif(v_phone, ''),
    bit_name = nullif(btrim(coalesce(p_bit_name,'')), '') where id = 1;
end $function$;

create or replace function public.admin_code_save(p_pass text, p_code text, p_percent integer, p_max_uses integer,
  p_expires date, p_note text, p_active boolean)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_code text := upper(regexp_replace(coalesce(p_code,''), '\s', '', 'g'));
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  if v_code !~ '^[A-Z0-9_-]{3,20}$' then raise exception 'CODE_FORMAT'; end if;
  if p_percent is null or p_percent < 1 or p_percent > 90 then raise exception 'CODE_PERCENT'; end if;
  insert into discount_codes (code, percent, max_uses, expires_on, note, active)
  values (v_code, p_percent, p_max_uses, p_expires, nullif(btrim(coalesce(p_note,'')), ''), coalesce(p_active, true))
  on conflict (code) do update set percent = excluded.percent, max_uses = excluded.max_uses,
    expires_on = excluded.expires_on, note = excluded.note, active = excluded.active;
end $function$;

create or replace function public.admin_code_delete(p_pass text, p_code text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  delete from discount_codes where code = upper(p_code);
end $function$;

-- ===== 10. הרשאות: רק דרך הפונקציות =====
revoke all on function public._quote(public.leads, text), public._snapshot(uuid), public._code_uses(text, uuid),
  public._code_ok(text, uuid), public._public_packages() from public, anon, authenticated;

-- ===== 11. זוגות קיימים: שומרים את המחיר שהם רואים היום (בלי הנחה, מקדמה 10%) =====
do $$ declare r record; begin
  for r in select id from leads where package is not null and price_final is null loop
    perform public._snapshot(r.id);
  end loop;
end $$;
