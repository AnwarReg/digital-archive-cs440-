import { documentsApi } from './documentsApi.js'
import { runPool } from './uploadQueue.js'

export async function linkLocationDocuments(locationId, documents, { signal, onItem = () => {}, link = documentsApi.linkLocation } = {}) {
  let failed = 0
  await runPool(documents.filter(document => document.status !== 'linked'), async document => {
    onItem(document.id, { status: 'linking', error: null })
    try {
      await link(document.id, locationId, { signal })
      if (!signal?.aborted) onItem(document.id, { status: 'linked', error: null })
    } catch (error) {
      if (signal?.aborted) return
      failed += 1
      onItem(document.id, { status: 'failed', error: error.message })
    }
  }, { signal, limit: 4 })
  return { failed }
}
