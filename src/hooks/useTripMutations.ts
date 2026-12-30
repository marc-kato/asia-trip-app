import type { MutableRefObject } from 'react';
import type { TripData } from '../data/fallbackSeed';
import type {
  City,
  DocItem,
  Flight,
  ItineraryItem,
  Stay,
  TransportBooking,
  TravelDay,
  Traveler,
  TravelerRole
} from '../data/types';
import { getItemLocations } from '../lib/itineraryLocations';
import type { DayEntrySortUpdate } from '../lib/itinerarySort';
import {
  addCity,
  addItineraryItem,
  addShoppingItem,
  addTraveler,
  batchUpdateDayEntrySortOrder,
  batchUpdateItinerarySortOrder,
  clearCheckIn,
  deleteCity,
  deleteFlight,
  deleteItineraryItem,
  deleteShoppingItem,
  deleteStay,
  deleteTransportBooking,
  deleteTravelDay,
  moveItineraryLocation,
  saveFlight,
  saveStay,
  saveTicketDoc,
  saveTransportBooking,
  saveTravelDay,
  toggleDocCheck,
  toggleItineraryRsvp,
  updateCity,
  updateItineraryItem,
  updateTravelerRole,
  upsertCheckIn,
  type MoveLocationRequest,
  type NewCityInput,
  type NewFlightInput,
  type NewItineraryInput,
  type NewStayInput,
  type NewTransportBookingInput,
  type NewTravelDayInput,
  type NewTravelerInput,
  type SaveTicketInput,
  type UpsertCheckInInput
} from '../lib/tripService';

export interface UseTripMutationsParams {
  tripDataRef: MutableRefObject<TripData | null>;
  useRemote: boolean;
  currentTraveler: Traveler | undefined;
  activeCityId: number | null;
  commitMutation: (base: TripData, mutated: TripData) => TripData;
  syncPendingCount: () => Promise<void>;
  showErrorNotice: (msg: string) => void;
  showSuccessNotice: (msg: string) => void;
  onCityCreated: (city: City) => void;
  onActiveCityDeleted: (fallbackCityId: number) => void;
}

export function useTripMutations({
  tripDataRef,
  useRemote,
  currentTraveler,
  activeCityId,
  commitMutation,
  syncPendingCount,
  showErrorNotice,
  showSuccessNotice,
  onCityCreated,
  onActiveCityDeleted
}: UseTripMutationsParams) {
  async function handleSavePlan(input: NewItineraryInput, editId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    if (editId !== null) {
      const { nextData, error } = await updateItineraryItem(editId, input, latest, useRemote);
      if (error) return error;
      commitMutation(latest, nextData);
      void syncPendingCount();
      return null;
    }
    const { nextData, error } = await addItineraryItem(input, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeletePlan(item: ItineraryItem): Promise<boolean> {
    const latest = tripDataRef.current;
    if (!latest) return false;
    if (!window.confirm(`Delete "${item.title}"?`)) return false;
    const { nextData, error } = await deleteItineraryItem(item.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return false;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
    return true;
  }

  async function handleMoveLocation(req: MoveLocationRequest): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';

    const sourceItem = latest.itineraryItems.find((it) => it.id === req.sourceItemId);
    const movingSpotName =
      (sourceItem ? getItemLocations(sourceItem)[req.locationIndex]?.name : null) || 'Location';
    const destination = req.destination;
    const destinationLabel =
      destination.kind === 'existing'
        ? (latest.itineraryItems.find((it) => it.id === destination.targetItemId)?.title ?? 'destination plan')
        : destination.title.trim();

    const { nextData, error } = await moveItineraryLocation(req, latest, useRemote);
    if (nextData !== latest) {
      commitMutation(latest, nextData);
      void syncPendingCount();
    }
    if (error) return error;

    showSuccessNotice(
      req.destination.kind === 'existing'
        ? `Moved "${movingSpotName}" to "${destinationLabel}".`
        : `Moved "${movingSpotName}" into new plan "${destinationLabel}".`
    );
    return null;
  }

  async function handleReorderItinerary(updates: Array<{ id: number; sort_order: number }>) {
    const latest = tripDataRef.current;
    if (!latest || updates.length === 0) return;
    const { nextData, error } = await batchUpdateItinerarySortOrder(updates, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleReorderDayEntries(updates: DayEntrySortUpdate[]) {
    const latest = tripDataRef.current;
    if (!latest || updates.length === 0) return;
    const { nextData, error } = await batchUpdateDayEntrySortOrder(updates, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleSaveStay(input: NewStayInput, editId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await saveStay(input, editId, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeleteStay(stay: Stay): Promise<boolean> {
    const latest = tripDataRef.current;
    if (!latest) return false;
    if (!window.confirm(`Delete "${stay.name}"?`)) return false;
    const { nextData, error } = await deleteStay(stay.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return false;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
    return true;
  }

  async function handleSaveFlight(input: NewFlightInput, editId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await saveFlight(input, editId, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeleteFlight(flight: Flight): Promise<boolean> {
    const latest = tripDataRef.current;
    if (!latest) return false;
    if (!window.confirm(`Delete flight "${flight.route}"?`)) return false;
    const { nextData, error } = await deleteFlight(flight.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return false;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
    return true;
  }

  async function handleSaveTransportBooking(
    input: NewTransportBookingInput,
    editId: number | null
  ): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await saveTransportBooking(input, editId, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeleteTransportBooking(booking: TransportBooking): Promise<boolean> {
    const latest = tripDataRef.current;
    if (!latest) return false;
    if (!window.confirm(`Delete "${booking.title}"?`)) return false;
    const { nextData, error } = await deleteTransportBooking(booking.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return false;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
    return true;
  }

  async function handleToggleRsvp(item: ItineraryItem) {
    const latest = tripDataRef.current;
    if (!latest || !currentTraveler) return;
    const { nextData, error } = await toggleItineraryRsvp(item, currentTraveler.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleToggleDoc(doc: DocItem, targetTravelerId: number) {
    const latest = tripDataRef.current;
    if (!latest) return;
    const { nextData, error } = await toggleDocCheck(doc, targetTravelerId, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleAddShopping(title: string, targetTravelerId: number) {
    const latest = tripDataRef.current;
    if (!latest) return;
    const { nextData, error } = await addShoppingItem(title, targetTravelerId, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleDeleteShopping(doc: DocItem) {
    const latest = tripDataRef.current;
    if (!latest) return;
    const { nextData, error } = await deleteShoppingItem(doc.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleSaveTicket(input: SaveTicketInput, editingId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest || !currentTraveler) return 'Trip data not loaded.';
    const { nextData, error } = await saveTicketDoc(
      input,
      editingId,
      currentTraveler.id,
      latest,
      useRemote
    );
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeleteTicket(doc: DocItem): Promise<boolean> {
    const latest = tripDataRef.current;
    if (!latest) return false;
    if (!window.confirm(`Delete "${doc.title}"?`)) return false;
    const { nextData, error } = await deleteShoppingItem(doc.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return false;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
    return true;
  }

  async function handleChangeTravelerRole(travelerId: number, role: TravelerRole): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await updateTravelerRole(travelerId, role, latest, useRemote);
    if (!error) {
      commitMutation(latest, nextData);
    }
    return error;
  }

  async function handleAddTraveler(
    input: NewTravelerInput
  ): Promise<{ traveler: Traveler | null; error: string | null }> {
    const latest = tripDataRef.current;
    if (!latest) return { traveler: null, error: 'Trip data not loaded.' };
    const { nextData, traveler, error } = await addTraveler(input, latest, useRemote);
    if (!error && traveler) {
      commitMutation(latest, nextData);
    }
    return { traveler, error };
  }

  async function handleSaveCity(input: NewCityInput, editingCityId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    if (editingCityId !== null) {
      const { nextData, error } = await updateCity(editingCityId, input, latest, useRemote);
      if (error) return error;
      commitMutation(latest, nextData);
      return null;
    }
    const { nextData, newCity, error } = await addCity(input, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    if (newCity) {
      onCityCreated(newCity);
    }
    return null;
  }

  async function handleDeleteCity(city: City): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await deleteCity(city.id, latest, useRemote);
    if (error) return error;
    const merged = commitMutation(latest, nextData);
    if (activeCityId === city.id && merged.cities.length > 0) {
      onActiveCityDeleted(merged.cities[0].id);
    }
    return null;
  }

  async function handleSaveTravelDay(
    input: NewTravelDayInput,
    editingId: number | null
  ): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await saveTravelDay(input, editingId, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  async function handleDeleteTravelDay(day: TravelDay): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await deleteTravelDay(day.id, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  async function handleSaveCheckIn(input: UpsertCheckInInput): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await upsertCheckIn(input, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  async function handleClearCheckIn(): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest || !currentTraveler) return 'Trip data not loaded.';
    const { nextData, error } = await clearCheckIn(currentTraveler.id, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  return {
    handleSavePlan,
    handleDeletePlan,
    handleMoveLocation,
    handleReorderItinerary,
    handleReorderDayEntries,
    handleSaveStay,
    handleDeleteStay,
    handleSaveFlight,
    handleDeleteFlight,
    handleSaveTransportBooking,
    handleDeleteTransportBooking,
    handleToggleRsvp,
    handleToggleDoc,
    handleAddShopping,
    handleDeleteShopping,
    handleSaveTicket,
    handleDeleteTicket,
    handleChangeTravelerRole,
    handleAddTraveler,
    handleSaveCity,
    handleDeleteCity,
    handleSaveTravelDay,
    handleDeleteTravelDay,
    handleSaveCheckIn,
    handleClearCheckIn
  };
}
