// Entirely fictional records for interface development; not archival transcriptions.
const excerpts = [
  'The account from Annamaboe records repairs to the storehouse and a request for timber. The following entries describe supplies and correspondence.',
  'A letter concerning provisions received at Cape Coast. The clerk lists quantities of timber, tools, and cloth in the accompanying account.',
  'The journal notes correspondence between Annamaboe and the coast. Several lines are difficult to distinguish in this demonstration page.',
  'An inventory of building supplies records stone, lime, and timber. Further correspondence concerns repairs before the rainy season.',
]
export const files = [
  { id: 'T 70/30', years: '1753–1762', name: 'Correspondence and accounts', description: 'Explore a sample sequence of letters, accounts, and records arranged by archival file.' },
  { id: 'T 70/31', years: '1763–1770', name: 'Journals and inventories', description: 'Browse a second demonstration file, with page-level records and searchable text.' },
]
export const pages = Array.from({ length: 24 }, (_, index) => {
  const file = files[index < 12 ? 0 : 1]
  const position = index % 12 + 1
  return {
    id: `sample-${index + 1}`, file: file.id, document: `${file.id} / Sample book`,
    reference: `DSC_${String(201 + index).padStart(4, '0')}`, position, pageCount: 12,
    author: index % 2 ? 'Sample correspondent B' : 'Sample correspondent A',
    subject: ['Correspondence', 'Provisions', 'Accounts', 'Building repairs'][index % 4],
    location: index % 2 ? 'Cape Coast' : 'Annamaboe', year_from: (index < 12 ? 1753 : 1763) + index % 8,
    description: `${['Letter concerning coastal correspondence', 'Account of provisions and supplies', 'Journal of correspondence', 'Inventory of building materials'][index % 4]}. Fictional demonstration record.`,
    text: index % 11 === 10 ? '' : excerpts[index % 4],
    transcriptionStatus: index % 11 === 10 ? 'pending' : 'available',
    image: `/preview/page-${index % 3 + 1}.svg`, thumbnail: `/preview/page-${index % 3 + 1}.svg`,
  }
})
