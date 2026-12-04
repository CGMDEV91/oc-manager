import { useCallback, useEffect, useState } from 'react'
import { api } from '../services/api'

/** Loads one API path and optionally refreshes it on an interval. */
export function useLoad<T>(path: string, refreshMs = 0) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(async () => {
    try {
      setData(await api<T>(path))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [path])
  useEffect(() => {
    void reload()
    if (!refreshMs) return
    const t = setInterval(() => void reload(), refreshMs)
    return () => clearInterval(t)
  }, [reload, refreshMs])
  return { data, error, reload }
}
