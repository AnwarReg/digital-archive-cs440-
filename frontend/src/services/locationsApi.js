import { request } from './api.js'

export const locationsApi = {
  list: (options = {}) => request('/locations', options),
  get: (id, options = {}) => request(`/locations/${locationId(id)}`, options),
  create: (payload, options = {}) => writeLocation(null, 'POST', payload, options),
  update: (id, payload, options = {}) => writeLocation(id, 'PATCH', payload, options),
  remove: (id, options = {}) => writeLocation(id, 'DELETE', undefined, options),
  updateImage: (placeId, imageId, payload, options = {}) => request(
    `/locations/${locationId(placeId)}/images/${encodeURIComponent(imageId)}`,
    { ...options, method: 'PATCH', body: payload },
  ).catch(error => {
    if (error.status === 409) error.message = 'That photo position is already in use.'
    throw error
  }),
  reorderImages: (placeId, imageIds, options = {}) => request(
    `/locations/${locationId(placeId)}/images/order`,
    { ...options, method: 'PUT', body: { image_ids: imageIds } },
  ),
  deleteImage: (placeId, imageId, options = {}) => request(
    `/locations/${locationId(placeId)}/images/${encodeURIComponent(imageId)}`,
    { ...options, method: 'DELETE' },
  ),
}

function locationId(id) {
  if (!/^[1-9]\d*$/.test(String(id ?? ''))) {
    const error = new Error('This place was not found.')
    error.status = 404
    throw error
  }
  return id
}

async function writeLocation(id, method, body, options) {
  try {
    const path = method === 'POST' ? '/locations' : `/locations/${locationId(id)}`
    return await request(path, { ...options, method, body })
  } catch (error) {
    if (error.status === 409) error.message = 'A place with that name already exists. Choose another name.'
    if (error.status === 422) error.message = 'Check the place details. Enter a name and supply valid latitude and longitude together, or leave both blank.'
    if (error.status === 404) error.message = 'This place was not found. It may have been deleted.'
    throw error
  }
}
