import { useEffect, useRef, useState } from 'react'
import { BUILD_ID, CHECK_INTERVAL_MS, createVersionWatcher } from './versionCheck.js'
import { logDiag } from './connDiag.js'

// Comprueba /version.json al cargar, al volver del bfcache (pageshow persisted),
// al volver a ver la pestaña y cada ~5 min mientras está visible.
// getBusy(trigger): 'none' | 'soft' | 'hard' (se lee en el momento de decidir).
// idleKey: valor que cambia cuando la página podría haber quedado libre.
export function useVersionCheck({ getBusy, saveBeforeReload, idleKey }) {
  const [banner, setBanner] = useState(false)
  const [deferred, setDeferred] = useState(false)
  const watcherRef = useRef(null)
  const busyRef = useRef(getBusy)
  const saveRef = useRef(saveBeforeReload)
  busyRef.current = getBusy
  saveRef.current = saveBeforeReload

  useEffect(() => {
    if (BUILD_ID === 'dev' || typeof window === 'undefined') return undefined
    let storage = null
    try {
      storage = window.sessionStorage
    } catch {
      storage = null
    }
    const watcher = createVersionWatcher({
      storage,
      getBusy: (trigger) => busyRef.current(trigger),
      saveBeforeReload: () => saveRef.current(),
      onBanner: () => setBanner(true),
      log: (data) => logDiag('version', data),
    })
    watcherRef.current = watcher
    const visible = () => document.visibilityState === 'visible'
    const onVisibility = () => { if (visible()) watcher.check('visible') }
    const onPageShow = (e) => { if (e.persisted) watcher.check('bfcache') }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onPageShow)
    const interval = setInterval(() => { if (visible()) watcher.check('interval') }, CHECK_INTERVAL_MS)
    const first = setTimeout(() => { if (visible()) watcher.check('load') }, 2500)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
      clearInterval(interval)
      clearTimeout(first)
      watcherRef.current = null
    }
  }, [])

  useEffect(() => {
    watcherRef.current?.notifyIdle()
  }, [idleKey])

  function apply() {
    const ok = watcherRef.current?.apply()
    setDeferred(ok === false)
  }

  return { banner, deferred, apply }
}
