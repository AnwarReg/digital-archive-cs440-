export function filterComboboxOptions(options, query) {
  const term = query.trim().toLocaleLowerCase()
  return term ? options.filter(option => option.value !== '' && option.label.toLocaleLowerCase().includes(term)) : options
}

// Exact spelling wins when author/subject names differ only by case.
export function resolveComboboxOption(options, text) {
  const term = text.trim()
  if (!term) return options.find(option => option.value === '') || null
  const exact = options.find(option => option.label === term)
  if (exact) return exact
  const matches = options.filter(option => option.label.toLocaleLowerCase() === term.toLocaleLowerCase())
  return matches.length === 1 ? matches[0] : null
}
