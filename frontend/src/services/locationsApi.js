import { request } from './api.js'

export const locationsApi = {
  list: (options = {}) => request('/locations', options),
}
