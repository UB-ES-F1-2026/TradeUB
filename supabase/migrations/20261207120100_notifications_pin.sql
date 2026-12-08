-- US11.1 (#225): avís de la Bústia quan es canvia el PIN de seguretat.
--
-- La taula notifications és a 20261207120000_notifications.sql. Aquest trigger va a part perquè profile_pins
-- referencia public.profiles: supabase/tests/run.sh se salta aquesta migració, igual que les que creen la taula.
--
-- El PIN es desa amb un upsert (core/profile_pins.save_pin_hash): la primera vegada és un insert i no genera cap avís.
-- Un canvi del PIN és un update de pin_hash. Els intents fallits (US1.6) només canvien failed_attempts i locked_until,
-- i tampoc en generen.
--
-- La migració es pot tornar a executar.

create or replace function public.notify_pin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.notifications (user_id, kind)
    values (new.user_id, 'pin_canviat');
    return null;
end;
$$;

revoke all on function public.notify_pin_change() from public, anon, authenticated;

drop trigger if exists profile_pins_notify_change on public.profile_pins;
create trigger profile_pins_notify_change
    after update of pin_hash on public.profile_pins
    for each row
    when (old.pin_hash is distinct from new.pin_hash)
    execute function public.notify_pin_change();
