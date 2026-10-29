import { useEffect, useState } from 'react'

export interface AsyncState<T> {
  data: T | undefined
  error: Error | undefined
  loading: boolean
}

/** Runs `fn` whenever `deps` change and ignores results from stale runs. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<AsyncState<T>>({ data: undefined, error: undefined, loading: true })
  useEffect(() => {
    let alive = true
    setState((s) => ({ data: s.data, error: undefined, loading: true }))
    fn().then(
      (data) => alive && setState({ data, error: undefined, loading: false }),
      (error: unknown) =>
        alive && setState({ data: undefined, error: error instanceof Error ? error : new Error(String(error)), loading: false }),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return state
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches)
  useEffect(() => {
    const mq = matchMedia(query)
    const onChange = () => setMatches(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return matches
}

const colorCache = new Map<string, string>()

/**
 * Average color of an image, darkened, for Spotify-style header gradients.
 * Deezer's image CDN sends CORS headers, so the canvas isn't tainted.
 */
export function useDominantColor(src: string | undefined, fallback = '#535353'): string {
  const [color, setColor] = useState(() => (src && colorCache.get(src)) || fallback)
  useEffect(() => {
    if (!src) {
      setColor(fallback)
      return
    }
    const hit = colorCache.get(src)
    if (hit) {
      setColor(hit)
      return
    }
    let alive = true
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 16
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return
        ctx.drawImage(img, 0, 0, 16, 16)
        const { data } = ctx.getImageData(0, 0, 16, 16)
        let r = 0, g = 0, b = 0, n = 0
        for (let i = 0; i < data.length; i += 4) {
          // Skip near-black/near-white pixels so borders don't wash the color out.
          const max = Math.max(data[i], data[i + 1], data[i + 2])
          const min = Math.min(data[i], data[i + 1], data[i + 2])
          if (max < 25 || min > 235) continue
          r += data[i]
          g += data[i + 1]
          b += data[i + 2]
          n++
        }
        if (!n) return
        const k = 0.75 // darken so white text stays readable
        const c = `rgb(${Math.round((r / n) * k)}, ${Math.round((g / n) * k)}, ${Math.round((b / n) * k)})`
        colorCache.set(src, c)
        if (alive) setColor(c)
      } catch {
        // Tainted canvas or decode failure: keep the fallback.
      }
    }
    img.src = src
    return () => {
      alive = false
    }
  }, [src, fallback])
  return color
}
