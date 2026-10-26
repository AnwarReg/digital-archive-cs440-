import { request } from './api.js'

export const locationsApi = {
  list: (options = {}) => request('/locations', options),
  create: (payload, options = {}) => request('/locations', { ...options, method: 'POST', body: payload }),
}
