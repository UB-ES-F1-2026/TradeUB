-- Evita que la funció auxiliar reveli preus futurs.

create or replace function public.portfolio_history_asset_price(
    p_asset_id bigint,
    p_at timestamptz
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if p_at is null or p_at > now() then
        return null;
    end if;

    return public.asset_price(p_asset_id, p_at);
end;
$$;

revoke all on function public.portfolio_history_asset_price(bigint, timestamptz)
    from public, anon, authenticated;
grant execute on function public.portfolio_history_asset_price(bigint, timestamptz)
    to authenticated, service_role;
