let counter = 0

/**
 * Loads `url` as a JSONP script. Deezer's public API does not send CORS
 * headers, but it supports `output=jsonp`, which lets the app run as a purely
 * static site with no backend.
 */
export function jsonp<T>(url: string, timeoutMs = 15000): Promise<T> {
  return new Promise((resolve, reject) => {
    const callback = `__oto_jsonp_${Date.now().toString(36)}_${counter++}`
    const script = document.createElement('script')
    const w = window as unknown as Record<string, unknown>

    const cleanup = () => {
      clearTimeout(timer)
      delete w[callback]
      script.remove()
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('Request timed out'))
    }, timeoutMs)

    w[callback] = (data: T) => {
      cleanup()
      resolve(data)
    }
    script.onerror = () => {
      cleanup()
      reject(new Error('Network error'))
    }

    const sep = url.includes('?') ? '&' : '?'
    script.src = `${url}${sep}output=jsonp&callback=${callback}`
    document.head.appendChild(script)
  })
}
