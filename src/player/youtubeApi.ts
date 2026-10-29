declare global {
  interface Window {
    onYouTubeIframeAPIReady?: () => void
  }
}

let loading: Promise<typeof YT> | null = null

/** Loads the YouTube IFrame Player API once. */
export function loadYouTubeApi(): Promise<typeof YT> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  loading ??= new Promise<typeof YT>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      previous?.()
      resolve(window.YT)
    }
    const script = document.createElement('script')
    script.src = 'https://www.youtube.com/iframe_api'
    script.async = true
    script.onerror = () => {
      loading = null
      script.remove()
      reject(new Error('Could not load the YouTube player'))
    }
    document.head.appendChild(script)
  })
  return loading
}
