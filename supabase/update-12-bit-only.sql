-- עדכון 12: התשלום באשראי (מצב דמו) הוסר מהאתר. גם במסד אי אפשר יותר "לשלם לדוגמה":
-- מקדמה או יתרה נסגרות רק כשאורי מאשר בדף המנהל שהביט התקבל.
create or replace function public.lead_pay_demo(p_token text, p_method text)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
begin
  raise exception 'PAYMENT_DISABLED';
end $function$;
create or replace function public.lead_pay_balance_demo(p_token text, p_method text)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
begin
  raise exception 'PAYMENT_DISABLED';
end $function$;
