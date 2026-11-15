import { useCallback, useEffect, useState } from 'react'
import { archiveApi } from '../services/archiveApi'
import { documentsApi } from '../services/documentsApi'

export function useArchive(method, params, refreshKey = 0, { retainData = false } = {}) {
  const key = JSON.stringify(params ?? null)
  const scopeKey = `${method}:${key}`
  const [attempt, setAttempt] = useState(0)
  const requestKey = `${method}:${key}:${attempt}:${refreshKey}`
  const [state, setState] = useState(null)
  const retry = useCallback(() => setAttempt(value => value + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const args = JSON.parse(key)
    const request = method === 'getPage'
      ? archiveApi.getPage(args, options)
      : documentsApi[method](args, options)
    request.then(
      data => { if (!controller.signal.aborted) setState({ scopeKey, requestKey, loading: false, data, error: null }) },
      error => { if (!controller.signal.aborted) setState(previous => ({
        scopeKey, requestKey, loading: false,
        data: retainData && previous?.scopeKey === scopeKey ? previous.data : null, error,
      })) },
    )
    return () => controller.abort()
  }, [method, key, requestKey, retainData, scopeKey])
  // Keep the editor mounted while its own page list refreshes, including a failed refresh.
  const retained = retainData && state?.scopeKey === scopeKey ? state.data : null
  return { ...(state?.requestKey === requestKey ? state : { loading: true, data: retained, error: null }), retry }
}
