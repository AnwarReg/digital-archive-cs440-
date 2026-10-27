import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { groupMapPlaces } from '../services/mapPlaces'
import styles from './MapPage.module.css'

const tileUrl = import.meta.env.VITE_MAP_TILE_URL || 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
const attribution = import.meta.env.VITE_MAP_ATTRIBUTION ||
  '&copy; <a href="https://www.esri.com/">Esri</a> · &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> ' +
  `<details class="${styles.credits}"><summary>Map credits</summary><div>Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, &copy; OpenStreetMap contributors, and the GIS User Community.</div></details>`


export default function PlacesMap({ places, selectedId, onSelect, reset }) {
  const container = useRef(null)
  const map = useRef(null)
  const markers = useRef(new Map())
  const select = useRef(onSelect)
  const [tilesFailed, setTilesFailed] = useState(false)
  useEffect(() => { select.current = onSelect }, [onSelect])
  useEffect(() => {
    const instance = L.map(container.current, { scrollWheelZoom: true }).setView([12, -15], 3)
    map.current = instance
    instance.attributionControl.setPrefix(false)
    const tiles = L.tileLayer(tileUrl, { maxZoom: 19, attribution }).addTo(instance)
    tiles.on('tileerror', () => setTilesFailed(true))
    const resize = new ResizeObserver(() => instance.invalidateSize())
    resize.observe(container.current)
    return () => { resize.disconnect(); instance.remove(); map.current = null }
  }, [])
  useEffect(() => {
    const instance = map.current
    const layer = L.layerGroup().addTo(instance)
    const markerIndex = markers.current
    markerIndex.clear()
    for (const group of groupMapPlaces(places)) {
      const place = group[0]
      const label = group.length > 1 ? `${group.length} places: ${group.map(item => item.name).join(', ')}` : place.name
      const icon = L.divIcon({ className: styles.marker, html: `<span aria-hidden="true">${group.length > 1 ? group.length : '●'}</span>`, iconSize: [32, 40], iconAnchor: [16, 40], popupAnchor: [0, -36] })
      const marker = L.marker([place.latitude, place.longitude], { icon, title: label, alt: label }).addTo(layer)
      const popup = document.createElement('div')
      popup.className = styles.popup
      for (const item of group) {
        const heading = document.createElement('strong'); heading.textContent = item.name; popup.append(heading)
        const context = document.createElement('p'); context.textContent = [item.kind, item.region].filter(Boolean).join(' · '); popup.append(context)
        const preview = document.createElement('button'); preview.type = 'button'; preview.textContent = 'Preview place'; preview.onclick = () => select.current(item.id); popup.append(preview)
        const open = document.createElement('a'); open.textContent = 'Explore place →'; open.href = `#${new URLSearchParams({ view: 'location', id: item.id })}`; popup.append(open)
        markerIndex.set(String(item.id), marker)
      }
      marker.bindPopup(popup, { maxWidth: 300, maxHeight: 240 })
      marker.on('click', () => select.current(place.id))
    }
    const coordinates = places.map(place => [place.latitude, place.longitude])
    if (coordinates.length) instance.fitBounds(L.latLngBounds(coordinates), { padding: [40, 40], maxZoom: 10 })
    return () => { instance.removeLayer(layer); markerIndex.clear() }
  }, [places, reset])
  useEffect(() => {
    const marker = markers.current.get(String(selectedId))
    for (const item of new Set(markers.current.values())) item.getElement()?.toggleAttribute('data-selected', item === marker)
    if (marker) {
      map.current.panTo(marker.getLatLng(), { animate: false })
      marker.openPopup()
    } else map.current.closePopup()
  }, [selectedId, places, reset])
  return <div className={styles.mapFrame}>
    <div ref={container} className={styles.map} role="region" aria-label="Interactive map of archive places. Use the Places list to select a location, or use map markers and zoom controls." />
    {tilesFailed && <p className={styles.tileError} role="status">The background map could not load. Markers and the Places list are still available. <button type="button" onClick={() => { setTilesFailed(false); map.current.eachLayer(layer => { if (layer instanceof L.TileLayer) layer.redraw() }) }}>Retry map</button></p>}
  </div>
}
