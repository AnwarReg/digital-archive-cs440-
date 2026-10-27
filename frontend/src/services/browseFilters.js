// The filter API identifies live, linked places. The full place list supplies
// optional modern names only; it must never choose or replace the selected ID.
export function locationFilterOptions(linkedPlaces = [], placeDetails = []) {
  const details = new Map(placeDetails.map(place => [String(place.id), place]))
  return linkedPlaces.map(place => {
    const modern = details.get(String(place.id))?.modern_name?.trim()
    return {
      value: String(place.id),
      label: modern && modern.toLowerCase() !== place.name.trim().toLowerCase()
        ? `${place.name} (${modern})` : place.name,
    }
  })
}
