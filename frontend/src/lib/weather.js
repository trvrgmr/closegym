// Lightweight client-side weather helper powered by Open-Meteo (zero API key required).
// Caches coordinates and latest forecast in localStorage with a 30-minute TTL.

export const WEATHER_CACHE_KEY = 'opengym_weather_v1'
export const WEATHER_LOC_KEY = 'opengym_weather_loc_v1'
const CACHE_TTL_MS = 30 * 60 * 1000

const isTestEnv = () =>
  typeof import.meta !== 'undefined' &&
  (import.meta.env?.MODE === 'test' || Boolean(import.meta.env?.VITEST))

export function weatherConditionMeta(code, isDay = 1) {
  const c = Number(code)
  if (c === 0) return { icon: isDay ? 'sun' : 'moon', label: 'Clear' }
  if (c === 1 || c === 2) return { icon: isDay ? 'cloudSun' : 'cloud', label: 'Partly cloudy' }
  if (c === 3 || c === 45 || c === 48) return { icon: 'cloud', label: c >= 45 ? 'Fog' : 'Cloudy' }
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { icon: 'cloudRain', label: 'Rain' }
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { icon: 'cloudSnow', label: 'Snow' }
  if (c >= 95) return { icon: 'bolt', label: 'Storm' }
  return { icon: 'cloud', label: 'Cloudy' }
}

export function readCachedWeather(now = Date.now()) {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(WEATHER_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !Number.isFinite(Number(parsed.tempC))) return null
    if (now - (Number(parsed.fetchedAt) || 0) > CACHE_TTL_MS) return null
    return parsed
  } catch {
    return null
  }
}

export function readSavedLocation() {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(WEATHER_LOC_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const lat = Number(parsed?.lat)
    const lon = Number(parsed?.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
    return { lat, lon, city: typeof parsed.city === 'string' ? parsed.city : '' }
  } catch {
    return null
  }
}

export function saveWeatherLocation(loc) {
  try {
    if (typeof localStorage === 'undefined' || !loc) return
    localStorage.setItem(WEATHER_LOC_KEY, JSON.stringify({
      lat: Number(loc.lat),
      lon: Number(loc.lon),
      city: typeof loc.city === 'string' ? loc.city.trim() : '',
    }))
  } catch { /* ignore storage restrictions */ }
}

function saveWeatherCache(entry) {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(entry))
  } catch { /* ignore */ }
}

export async function fetchOpenMeteo(lat, lon, city = '', fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return null
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,weather_code,is_day&timezone=auto`
  const res = await fetchImpl(url)
  if (!res?.ok) return null
  const data = await res.json()
  const cur = data?.current
  const temp = Number(cur?.temperature_2m)
  if (!Number.isFinite(temp)) return null
  const out = {
    lat: Number(lat),
    lon: Number(lon),
    city: city || '',
    tempC: Math.round(temp),
    code: Number(cur?.weather_code ?? 0),
    isDay: cur?.is_day === 0 ? 0 : 1,
    fetchedAt: Date.now(),
  }
  saveWeatherCache(out)
  return out
}

export async function searchCities(query, lang = 'en', fetchImpl = globalThis.fetch) {
  const q = String(query || '').trim()
  if (q.length < 2 || typeof fetchImpl !== 'function') return []
  const l = String(lang || 'en').slice(0, 2)
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=${encodeURIComponent(l)}&format=json`
  const res = await fetchImpl(url)
  if (!res?.ok) return []
  const data = await res.json()
  return (Array.isArray(data?.results) ? data.results : [])
    .filter(r => Number.isFinite(Number(r?.latitude)) && Number.isFinite(Number(r?.longitude)))
    .map(r => ({
      name: r.name,
      country: r.country || '',
      admin1: r.admin1 || '',
      lat: Number(r.latitude),
      lon: Number(r.longitude),
    }))
}

async function resolveIpLocation(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return null
  try {
    const res = await fetchImpl('https://get.geojs.io/v1/ip/geo.json')
    if (!res?.ok) return null
    const d = await res.json()
    const lat = Number(d?.latitude)
    const lon = Number(d?.longitude)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
    return { lat, lon, city: typeof d?.city === 'string' ? d.city : '' }
  } catch {
    return null
  }
}

export function requestBrowserPosition() {
  return new Promise(resolve => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      pos => resolve({
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        city: '',
      }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 600000 }
    )
  })
}

export async function loadAutoWeather() {
  if (isTestEnv()) return readCachedWeather()
  const cached = readCachedWeather()
  if (cached) return cached

  let loc = readSavedLocation()
  if (!loc && typeof navigator !== 'undefined' && navigator.permissions?.query) {
    try {
      const st = await navigator.permissions.query({ name: 'geolocation' })
      if (st?.state === 'granted') {
        loc = await requestBrowserPosition()
        if (loc) saveWeatherLocation(loc)
      }
    } catch { /* permissions API unsupported */ }
  }
  if (!loc) {
    loc = await resolveIpLocation()
    if (loc) saveWeatherLocation(loc)
  }
  if (!loc) return null
  try {
    return await fetchOpenMeteo(loc.lat, loc.lon, loc.city)
  } catch {
    return null
  }
}
