-- Per-location thumbs-up / thumbs-down voting RPC for itinerary_items.locations.
-- Allows any authenticated trip member (including viewers) to atomically toggle
-- their own vote on a specific location inside an itinerary plan.

create or replace function public.vote_itinerary_location(
  p_item_id bigint,
  p_location_index integer,
  p_vote text
)
returns public.itinerary_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_id bigint;
  v_item public.itinerary_items;
  v_locations jsonb;
  v_entry jsonb;
  v_up_ids bigint[];
  v_down_ids bigint[];
begin
  v_caller_id := private.current_traveler_id();
  if v_caller_id is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_vote not in ('up', 'down') then
    raise exception 'Invalid vote value' using errcode = '22023';
  end if;

  if p_location_index is null or p_location_index < 0 then
    raise exception 'Invalid location index' using errcode = '22023';
  end if;

  select *
  into v_item
  from public.itinerary_items
  where id = p_item_id
  for update;

  if not found then
    raise exception 'Itinerary item not found' using errcode = 'P0002';
  end if;

  v_locations := coalesce(v_item.locations, '[]'::jsonb);
  if jsonb_typeof(v_locations) <> 'array' then
    v_locations := '[]'::jsonb;
  end if;

  -- Materialize legacy single-location columns if locations array is empty
  if jsonb_array_length(v_locations) = 0
    and (
      nullif(btrim(coalesce(v_item.location_name, '')), '') is not null
      or (v_item.lat is not null and v_item.lng is not null)
    )
  then
    v_locations := jsonb_build_array(
      jsonb_build_object(
        'name', coalesce(nullif(btrim(coalesce(v_item.location_name, '')), ''), 'Pinned Location'),
        'lat', v_item.lat,
        'lng', v_item.lng
      )
    );
  end if;

  if p_location_index >= jsonb_array_length(v_locations) then
    raise exception 'Location index out of range' using errcode = '22023';
  end if;

  v_entry := v_locations -> p_location_index;
  if jsonb_typeof(v_entry) <> 'object' then
    raise exception 'Invalid location entry' using errcode = '22023';
  end if;

  select coalesce(array_agg(t.elem::bigint order by t.ord), '{}'::bigint[])
  into v_up_ids
  from jsonb_array_elements_text(
    case
      when jsonb_typeof(v_entry -> 'up_ids') = 'array' then v_entry -> 'up_ids'
      else '[]'::jsonb
    end
  ) with ordinality as t(elem, ord)
  where t.elem ~ '^[0-9]+$';

  select coalesce(array_agg(t.elem::bigint order by t.ord), '{}'::bigint[])
  into v_down_ids
  from jsonb_array_elements_text(
    case
      when jsonb_typeof(v_entry -> 'down_ids') = 'array' then v_entry -> 'down_ids'
      else '[]'::jsonb
    end
  ) with ordinality as t(elem, ord)
  where t.elem ~ '^[0-9]+$';

  if p_vote = 'up' then
    if v_caller_id = any(v_up_ids) then
      v_up_ids := array_remove(v_up_ids, v_caller_id);
    else
      v_up_ids := array_append(array_remove(v_up_ids, v_caller_id), v_caller_id);
    end if;
    v_down_ids := array_remove(v_down_ids, v_caller_id);
  else
    if v_caller_id = any(v_down_ids) then
      v_down_ids := array_remove(v_down_ids, v_caller_id);
    else
      v_down_ids := array_append(array_remove(v_down_ids, v_caller_id), v_caller_id);
    end if;
    v_up_ids := array_remove(v_up_ids, v_caller_id);
  end if;

  if coalesce(array_length(v_up_ids, 1), 0) > 0 then
    v_entry := jsonb_set(v_entry, '{up_ids}', to_jsonb(v_up_ids), true);
  else
    v_entry := v_entry - 'up_ids';
  end if;

  if coalesce(array_length(v_down_ids, 1), 0) > 0 then
    v_entry := jsonb_set(v_entry, '{down_ids}', to_jsonb(v_down_ids), true);
  else
    v_entry := v_entry - 'down_ids';
  end if;

  v_locations := jsonb_set(v_locations, array[p_location_index::text], v_entry, false);

  update public.itinerary_items
  set locations = v_locations,
      updated_at = now()
  where id = p_item_id
  returning * into v_item;

  return v_item;
end;
$$;

revoke all on function public.vote_itinerary_location(bigint, integer, text) from public, anon;
grant execute on function public.vote_itinerary_location(bigint, integer, text) to authenticated;
