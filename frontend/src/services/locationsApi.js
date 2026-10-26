import { request } from './api.js'

export const locationsApi = {
  list: (options = {}) => request('/locations', options),
  // POST /api/locations. Names are unique, including places that were removed (409).
  create: (payload, options = {}) => request('/locations', { ...options, method: 'POST', body: payload })
    .catch(error => {
      if (error.status === 409) error.message = 'A place with this name already exists.'
      if (error.status === 422) error.message = 'The server could not accept these place details. Check the name and coordinates.'
      throw error
    }),
}
