import { documentsApi } from './documentsApi.js'

// Keep the uploaded source intact; crop the active page before dividing it.
export async function applyPagePreparation(documentId, pageId, preparation, api = documentsApi) {
  if (preparation?.crop) await api.cropImage(documentId, pageId, preparation.crop)
  if (preparation?.split) await api.splitImage(documentId, pageId, preparation.split)
}
