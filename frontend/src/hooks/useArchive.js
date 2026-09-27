import { useEffect, useState } from 'react'
import { archiveApi } from '../services/archiveApi'

export function useArchive(method, params) {
  const key = JSON.stringify(params ?? null)
  const [attempt, setAttempt] = useState(0)
  const requestKey = `${method}:${key}:${attempt}`
  const [state, setState] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const args = method === 'getFilters' ? [options] : [JSON.parse(key), options]
    archiveApi[method](...args).then(
      data => { if (!controller.signal.aborted) setState({ requestKey, loading: false, data, error: null }) },
      error => { if (!controller.signal.aborted) setState({ requestKey, loading: false, data: null, error }) },
    )
    return () => controller.abort()
  }, [method, key, requestKey])
  return { ...(state?.requestKey === requestKey ? state : { loading: true, data: null, error: null }), retry: () => setAttempt(value => value + 1) }
}
