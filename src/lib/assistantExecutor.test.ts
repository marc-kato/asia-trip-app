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
    expect(parseItemStatus('tentative')).toBe('tentative');
    expect(parseItemStatus('idea')).toBe('idea');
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
        id: 'rsvp-1',
        tool: 'toggle_rsvp',
        tier: 'auto',
        summary: 'RSVP',
        args: { item_id: targetItem.id, going: true }
      },
      deps
    );

    expect(res.error).toBeNull();
    expect(state.docs.find((d) => d.id === targetDoc.id)?.title).toBe('Concurrent Doc Edit');
    expect(state.itineraryItems.find((it) => it.id === targetItem.id)?.rsvp_ids).toContain(
      deps.currentTraveler.id
    );
  });
});
