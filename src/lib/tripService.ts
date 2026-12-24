export type {
  NewCityInput,
  NewDocInput,
  NewFlightInput,
  NewItineraryInput,
  NewStayInput,
  NewTravelDayInput,
  UpsertCheckInInput
} from './trip/shared';

export {
  fetchTripData,
  flushPendingMutations,
  type FetchTripResult,
  type FlushResult
} from './trip/sync';

export {
  addItineraryItem,
  batchUpdateDayEntrySortOrder,
  batchUpdateItinerarySortOrder,
  deleteItineraryItem,
  moveItineraryLocation,
  toggleItineraryRsvp,
  updateItineraryItem,
  type MoveLocationDestination,
  type MoveLocationRequest
} from './trip/itinerary';

export { deleteFlight, deleteStay, saveFlight, saveStay } from './trip/staysAndFlights';

export {
  addShoppingItem,
  clearCheckIn,
  deleteShoppingItem,
  saveTicketDoc,
  toggleDocCheck,
  updateCheckInStatus,
  updateTravelerRole,
  upsertCheckIn,
  type SaveTicketInput
} from './trip/docsAndCheckIns';

export {
  addCity,
  deleteCity,
  deleteTravelDay,
  saveTravelDay,
  updateCity
} from './trip/citiesAndDays';
