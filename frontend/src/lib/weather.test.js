// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WEATHER_CACHE_KEY,
  fetchOpenMeteo,
  readCachedWeather,
  searchCities,
  weatherConditionMeta,
} from './weather.js'

describe('weather helper', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('maps WMO weather codes to icons and labels', () => {
    expect(weatherConditionMeta(0, 1)).toEqual({ icon: 'sun', label: 'Clear' })
    expect(weatherConditionMeta(0, 0)).toEqual({ icon: 'moon', label: 'Clear' })
    expect(weatherConditionMeta(2, 1)).toEqual({ icon: 'cloudSun', label: 'Partly cloudy' })
    expect(weatherConditionMeta(61, 1)).toEqual({ icon: 'cloudRain', label: 'Rain' })
    expect(weatherConditionMeta(73, 1)).toEqual({ icon: 'cloudSnow', label: 'Snow' })
    expect(weatherConditionMeta(95, 1)).toEqual({ icon: 'bolt', label: 'Storm' })
  })

  it('fetches Open-Meteo current forecast and caches it with 30-minute TTL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        current: { temperature_2m: 13.6, weather_code: 1, is_day: 1 },
      }),
    })

    const w = await fetchOpenMeteo(41.01, 28.97, 'Istanbul', fetchMock)
    expect(w).toMatchObject({ tempC: 14, code: 1, isDay: 1, city: 'Istanbul' })

    const cached = readCachedWeather(w.fetchedAt + 5 * 60 * 1000)
    expect(cached?.tempC).toBe(14)
    expect(readCachedWeather(w.fetchedAt + 31 * 60 * 1000)).toBeNull()
    expect(JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY)).city).toBe('Istanbul')
  })

  it('parses city search results from Open-Meteo geocoding', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [{ name: 'Ankara', country: 'Turkey', admin1: 'Ankara', latitude: 39.93, longitude: 32.85 }],
      }),
    })

    const list = await searchCities('Ankara', 'tr', fetchMock)
    expect(list).toEqual([
      { name: 'Ankara', country: 'Turkey', admin1: 'Ankara', lat: 39.93, lon: 32.85 },
    ])
  })
})
