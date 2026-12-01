-- ==========================================================
-- עדכון 9: כפתור להסתרה ולהצגה של אזור ההמלצות בדף הנחיתה
-- ההגדרה נשמרת במסד הנתונים, אז היא נשארת גם אחרי רענון ועדכוני אתר.
-- רק מוסיף עמודה ופונקציות. לא מוחק ולא משנה נתונים קיימים. בטוח להריץ שוב.
-- ==========================================================

alter table public.site_settings
  add column if not exists show_reviews boolean not null default true;

-- ===== דף הנחיתה: האם להציג את האזור, ואם כן אילו המלצות =====
create or replace function public.public_reviews_section()
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
    'show', coalesce((select show_reviews from site_settings where id = 1), true),
    'reviews', case when coalesce((select show_reviews from site_settings where id = 1), true)
                    then public_reviews() else '[]'::json end)
$$;

-- ===== מנהל: קריאה (p_show ריק) או שינוי של ההגדרה =====
create or replace function public.admin_reviews_visibility(p_pass text, p_show boolean default null)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare v boolean;
begin
  if not _admin_ok(p_pass) then raise exception 'BAD_PASSWORD'; end if;
  if p_show is not null then
    update site_settings set show_reviews = p_show where id = 1;
  end if;
  select show_reviews into v from site_settings where id = 1;
  return coalesce(v, true);
end $$;

revoke all on function public.public_reviews_section() from public;
revoke all on function public.admin_reviews_visibility(text, boolean) from public;
grant execute on function public.public_reviews_section() to anon, authenticated;
grant execute on function public.admin_reviews_visibility(text, boolean) to anon, authenticated;
