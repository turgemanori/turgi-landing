-- עדכון 10: בהתראה לטלפון על בקשת תאריך, החבילה הבסיסית נקראה "שקיעה".
-- באתר קוראים לה "חבילה קלאסית", אז גם ההתראה תגיד "קלאסית".
-- להרצה פעם אחת ב-SQL Editor של Supabase (פרויקט turgi-booking). לא משנה שום נתון, רק את נוסח ההתראה.

create or replace function public.lead_request(p_token text, p_day date, p_package text, p_terms boolean)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l leads; v_url text;
begin
  perform _expire();
  select * into l from leads where token = p_token for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not coalesce(p_terms, false) then raise exception 'TERMS_REQUIRED'; end if;
  if p_package not in ('basic','premium') then raise exception 'BAD_PACKAGE'; end if;
  if l.status not in ('lead','pending','declined','expired') then raise exception 'LOCKED'; end if;
  if p_day is null or p_day not in (select * from _available(l.id)) then raise exception 'DATE_NOT_AVAILABLE'; end if;

  update leads set day = p_day, package = p_package, status = 'pending',
    requested_at = now(), terms_accepted_at = now(), hold_until = null, updated_at = now()
  where id = l.id;

  select site_url into v_url from site_settings where id = 1;
  perform _notify('בקשת תאריך: ' || l.names,
    to_char(p_day, 'DD/MM/YYYY') || ' · ' || case p_package when 'premium' then 'פרימיום' else 'קלאסית' end
      || E'\nמחכה לאישור שלך', v_url || '/admin');
end $function$;

-- ובאותה הזדמנות: נוסח ההמלצות בדף הנחיתה, כמו שאר האתר מאז העדכון "פחות שקיעה".
create or replace function public._review_what(p_occasion text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $function$
  select case p_occasion
    when 'לפני חתונה' then 'בוק לפני חתונה'
    when 'יום נישואין' then 'בוק יום נישואין'
    when 'הריון' then 'בוק הריון'
    when 'במתנה' then 'בוק זוגי במתנה'
    else 'בוק זוגי' end
$function$;
