import { useState } from 'react'
import { geocodeQuery, searchPlaceCoordinates } from '../services/geocoding'
import styles from './PlacesPicker.module.css'

export default function CoordinateLookup({ place, onSelect, disabled = false }) {
  const [matches, setMatches] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const query = geocodeQuery(place)

  async function find() {
    setLoading(true)
    setError(null)
    setMatches(null)
    setSelectedId(null)
    try {
      setMatches(await searchPlaceCoordinates(place))
    } catch (failure) {
      if (failure.name !== 'AbortError') setError(failure.message)
    } finally { setLoading(false) }
  }

  function choose(match) {
    setSelectedId(match.id)
    onSelect({ latitude: match.latitude, longitude: match.longitude })
  }

  return <div className={styles.coordinateLookup}>
    <button type="button" disabled={disabled || loading || !query} onClick={find}>
      {loading ? 'Finding places…' : 'Find coordinates'}
    </button>
    <p className={styles.attribution}>Search by {query ? `“${query}”` : 'modern name or place name and region'} using <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>.</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {matches && (matches.length === 0
      ? <p className={styles.hint} role="status">No matches found. Try a more specific name.</p>
      : <ul className={styles.coordinateMatches} aria-label="Coordinate matches">
        {matches.map(match => <li key={match.id}>
          <button type="button" aria-pressed={selectedId === match.id} disabled={disabled} onClick={() => choose(match)}>
            <strong>{match.label}</strong>
            {match.category && <span>{match.category}</span>}
            <small>{match.latitude.toFixed(5)}, {match.longitude.toFixed(5)} · Use these coordinates</small>
          </button>
        </li>)}
      </ul>)}
  </div>
}
