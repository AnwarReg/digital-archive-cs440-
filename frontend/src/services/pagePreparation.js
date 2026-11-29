import { documentsApi } from './documentsApi.js'

// Match the local preview: rotate first, then crop the upright page before dividing it.
// Returns the two new pages after a split, otherwise null.
export async function applyPagePreparation(documentId, pageId, preparation, api = documentsApi) {
  if (preparation?.rotation) await api.rotateImage(documentId, pageId,
    preparation.rotation > 180 ? preparation.rotation - 360 : preparation.rotation)
  if (preparation?.crop) await api.cropImage(documentId, pageId, preparation.crop)
  if (preparation?.split) return api.splitImage(documentId, pageId, preparation.split)
  return null
}
