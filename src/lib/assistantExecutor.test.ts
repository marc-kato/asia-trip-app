import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFallbackTripData, type TripData } from '../data/fallbackSeed';
import { clearOfflineData } from './offlineStore';
import {
  executeAssistantAction,
  parseItemCategory,
  parseItemScope,
  parseItemStatus,
  parseTransitMode,
  type AssistantExecutorDeps
} from './assistantExecutor';

describe('assistantExecutor enum allowlist parsers', () => {
  it('accepts valid categories and rejects invalid or non-string values', () => {
    expect(parseItemCategory('food')).toBe('food');
    expect(parseItemCategory('coffee')).toBe('coffee');
    expect(parseItemCategory('transit')).toBe('transit');
    expect(parseItemCategory('bars')).toBe('bars');
    expect(parseItemCategory('sight')).toBe('sight');
    expect(parseItemCategory('special')).toBe('special');
    expect(parseItemCategory('activity')).toBe('activity');
    expect(parseItemCategory('hacked')).toBeNull();
    expect(parseItemCategory(null)).toBeNull();
    expect(parseItemCategory(123)).toBeNull();
  });

  it('accepts valid transit modes and rejects unknown values', () => {
    expect(parseTransitMode('plane')).toBe('plane');
    expect(parseTransitMode('car')).toBe('car');
    expect(parseTransitMode('train')).toBe('train');
    expect(parseTransitMode('boat')).toBe('boat');
    expect(parseTransitMode('rocket')).toBeNull();
    expect(parseTransitMode(undefined)).toBeNull();
  });

  it('accepts valid statuses and scopes and rejects invalid values', () => {
    expect(parseItemStatus('confirmed')).toBe('confirmed');
    expect(parseItemStatus('idea')).toBe('idea');
    expect(parseItemStatus('tentative')).toBe('idea');
    expect(parseItemStatus('deleted')).toBeNull();

    expect(parseItemScope('all')).toBe('all');
    expect(parseItemScope('individual')).toBe('individual');
    expect(parseItemScope('admin')).toBeNull();
  });
});

describe('executeAssistantAction RBAC, navigation, and concurrent merge safety', () => {
  let state: TripData;

  beforeEach(async () => {
    await clearOfflineData();
    state = createFallbackTripData();
  });

  function makeDeps(overrides?: Partial<AssistantExecutorDeps>): AssistantExecutorDeps {
    return {
      getLatestData: () => state,
      commitTripData: (next) => {
        state = next;
      },
      syncPendingCount: async () => {},
      currentTraveler: { ...state.travelers[0], role: 'editor' },
      activeCity: state.cities[0],
      useRemote: false,
      onNavigate: vi.fn(),
      onNotify: vi.fn(),
      ...overrides
    };
  }

  it('blocks viewers from adding, updating, deleting plans, or saving travel days', async () => {
    const viewer = { ...state.travelers[0], role: 'viewer' as const };
    const deps = makeDeps({ currentTraveler: viewer });
    const existingItem = state.itineraryItems[0];

    const addRes = await executeAssistantAction(
      { id: '1', tool: 'add_plan', tier: 'confirm', summary: 'Add', args: { title: 'Dinner' } },
      deps
    );
    expect(addRes.error).toMatch(/editors and admins/i);

    const updateRes = await executeAssistantAction(
      {
        id: '2',
        tool: 'update_plan',
        tier: 'confirm',
        summary: 'Update',
        args: { item_id: existingItem.id, title: 'Renamed' }
      },
      deps
    );
    expect(updateRes.error).toMatch(/editors and admins/i);

    const deleteRes = await executeAssistantAction(
      {
        id: '3',
        tool: 'delete_plan',
        tier: 'confirm',
        summary: 'Delete',
        args: { item_id: existingItem.id }
      },
      deps
    );
    expect(deleteRes.error).toMatch(/editors and admins/i);

    const travelDayRes = await executeAssistantAction(
      {
        id: '4',
        tool: 'save_travel_day',
        tier: 'confirm',
        summary: 'Save Travel Day',
        args: { day_date: '2027-03-02', title: 'Fly to Kyoto' }
      },
      deps
    );
    expect(travelDayRes.error).toMatch(/editors and admins/i);
  });

  it('invokes onNavigate with sanitized parameters for navigate_app', async () => {
    const onNavigate = vi.fn();
    const deps = makeDeps({ onNavigate });

    const res = await executeAssistantAction(
      {
        id: 'nav-1',
        tool: 'navigate_app',
        tier: 'auto',
        summary: 'Open Map',
        args: { tab: 'map', city_id: state.cities[0].id, show_overview: false }
      },
      deps
    );

    expect(res.error).toBeNull();
    expect(onNavigate).toHaveBeenCalledWith({
      tab: 'map',
      cityId: state.cities[0].id,
      itemId: undefined,
      showOverview: false
    });
  });

  it('adds a plan with pre-resolved place, ignores invalid enum values, and supports undo', async () => {
    const deps = makeDeps();
    const initialCount = state.itineraryItems.length;

    const res = await executeAssistantAction(
      {
        id: 'add-1',
        tool: 'add_plan',
        tier: 'confirm',
        summary: 'Add Ramen',
        args: {
          title: 'Afuri Ramen',
          city_id: state.cities[0].id,
          category: 'food',
          status: 'confirmed',
          scope: 'invalid-scope-value',
          url: 'javascript:alert(1)',
          location_name: 'Afuri Ebisu'
        }
      },
      deps,
      {
        id: 'g-1',
        googlePlaceId: 'ChIJ123',
        name: 'Afuri Ebisu',
        address: 'Ebisu, Tokyo',
        fullLabel: 'Afuri Ebisu, Tokyo',
        lat: 35.6467,
        lng: 139.7101,
        suggestedCategory: 'food'
      }
    );

    expect(res.error).toBeNull();
    expect(state.itineraryItems).toHaveLength(initialCount + 1);
    const created = state.itineraryItems.find((it) => it.title === 'Afuri Ramen');
    expect(created).toBeDefined();
    expect(created?.scope).toBe('all'); // fell back safely from invalid enum
    expect(created?.url).toBeNull(); // stripped javascript: URL
    expect(created?.lat).toBeCloseTo(35.6467, 4);

    // Undo should cleanly remove the added item
    expect(res.undoFn).toBeDefined();
    const undoErr = await res.undoFn!();
    expect(undoErr).toBeNull();
    expect(state.itineraryItems).toHaveLength(initialCount);
  });

  it('merges concurrent edits made while an assistant action is in flight', async () => {
    const targetDoc = state.docs[0];
    const targetItem = state.itineraryItems[0];
    let getCalls = 0;

    // Simulate a concurrent doc edit arriving between the start of executeAssistantAction and commit
    const deps = makeDeps({
      getLatestData: () => {
        getCalls += 1;
        if (getCalls >= 2) {
          return {
            ...state,
            docs: state.docs.map((d) =>
              d.id === targetDoc.id ? { ...d, title: 'Concurrent Doc Edit' } : d
            )
          };
        }
        return state;
      }
    });

    const res = await executeAssistantAction(
      {
        id: 'vote-1',
        tool: 'vote_location',
        tier: 'auto',
        summary: 'Thumbs up location',
        args: { item_id: targetItem.id, location_index: 0, vote: 'up' }
      },
      deps
    );

    expect(res.error).toBeNull();
    expect(state.docs.find((d) => d.id === targetDoc.id)?.title).toBe('Concurrent Doc Edit');
    expect(state.itineraryItems.find((it) => it.id === targetItem.id)?.locations?.[0]?.up_ids).toContain(
      deps.currentTraveler.id
    );

    if (res.undoFn) {
      const undoErr = await res.undoFn();
      expect(undoErr).toBeNull();
      expect(
        state.itineraryItems.find((it) => it.id === targetItem.id)?.locations?.[0]?.up_ids ?? []
      ).not.toContain(deps.currentTraveler.id);
    }
  });

  it('adds, updates, undoes, and deletes Travel -> Transit bookings', async () => {
    const initialCount = (state.transportBookings ?? []).length;
    const deps = makeDeps();

    // 1. Add a new car rental booking
    const addRes = await executeAssistantAction(
      {
        id: 'tb-add-1',
        tool: 'save_transport_booking',
        tier: 'confirm',
        summary: 'Add car rental "Chiang Mai SUV"',
        args: {
          kind: 'car_rental',
          title: 'Chiang Mai SUV',
          provider: 'Avis',
          reference_no: 'AVS-9012',
          start_date: '2027-01-19',
          end_date: '2027-01-21',
          start_time_label: '10:00 AM',
          end_time_label: '5:00 PM',
          destination_label: 'Same as pickup',
          seat_or_vehicle: 'Toyota Fortuner SUV',
          traveler_ids: [1, 2],
          notes: 'Bring IDP'
        }
      },
      deps
    );

    expect(addRes.error).toBeNull();
    expect(addRes.savedTransportBookingId).toBeDefined();
    expect(state.transportBookings).toHaveLength(initialCount + 1);
    const created = (state.transportBookings ?? []).find(
      (tb) => tb.id === addRes.savedTransportBookingId
    );
    expect(created?.kind).toBe('car_rental');
    expect(created?.provider).toBe('Avis');
    expect(created?.reference_no).toBe('AVS-9012');
    expect(created?.end_date).toBe('2027-01-21');

    // 2. Partial update preserves existing fields
    const updateRes = await executeAssistantAction(
      {
        id: 'tb-upd-1',
        tool: 'save_transport_booking',
        tier: 'confirm',
        summary: 'Update car rental "Chiang Mai SUV"',
        args: {
          booking_id: created!.id,
          reference_no: 'AVS-9999'
        }
      },
      deps
    );
    expect(updateRes.error).toBeNull();
    const updated = (state.transportBookings ?? []).find((tb) => tb.id === created!.id);
    expect(updated?.reference_no).toBe('AVS-9999');
    expect(updated?.provider).toBe('Avis');
    expect(updated?.title).toBe('Chiang Mai SUV');

    // 3. Revert update via undoFn
    expect(updateRes.undoFn).toBeDefined();
    const revertErr = await updateRes.undoFn!();
    expect(revertErr).toBeNull();
    expect(
      (state.transportBookings ?? []).find((tb) => tb.id === created!.id)?.reference_no
    ).toBe('AVS-9012');

    // 4. Delete booking
    const delRes = await executeAssistantAction(
      {
        id: 'tb-del-1',
        tool: 'delete_transport_booking',
        tier: 'confirm',
        summary: 'Delete transit booking',
        args: { booking_id: created!.id }
      },
      deps
    );
    expect(delRes.error).toBeNull();
    expect(state.transportBookings).toHaveLength(initialCount);
  });

  it('blocks viewers from saving transport bookings and supports navigating to Travel -> Transit', async () => {
    const viewer = state.travelers.find((t) => t.role === 'viewer')!;
    const navSpy = vi.fn();
    const deps = makeDeps({
      currentTraveler: viewer,
      onNavigate: navSpy
    });

    const denied = await executeAssistantAction(
      {
        id: 'tb-deny-1',
        tool: 'save_transport_booking',
        tier: 'confirm',
        summary: 'Add bus "Airport Shuttle"',
        args: {
          kind: 'bus',
          title: 'Airport Shuttle',
          start_date: '2027-01-08'
        }
      },
      deps
    );
    expect(denied.error).toContain('Only editors and admins');

    const navRes = await executeAssistantAction(
      {
        id: 'nav-transit-1',
        tool: 'navigate_app',
        tier: 'auto',
        summary: 'Open Travel → Transit',
        args: { tab: 'stays', section: 'transport', show_overview: true }
      },
      deps
    );
    expect(navRes.error).toBeNull();
    expect(navSpy).toHaveBeenCalledWith({
      tab: 'stays',
      section: 'transport',
      cityId: undefined,
      itemId: undefined,
      showOverview: true
    });
  });
});
