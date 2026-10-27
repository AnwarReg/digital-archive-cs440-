# Archive design context

The user requested that the existing colors and design be maintained while improving the Add place UI.

- Stack: React and Vite, with CSS modules and native accessible controls.
- Colors: existing parchment (`--paper`), burgundy (`--red`), gold (`--gold`), and neutral tokens in `src/index.css`.
- Typography: existing `--serif` headings and `--sans` controls.
- Form layout: related fields grouped under semantic legends; labels, help text, and errors follow the 21st.dev coss.com Field reference (component 11459).
- Components: reuse the project form and authenticated API transport; no new UI framework.
- States: empty list, loading, save progress, retained draft after errors, and keyboard focus on user-triggered forms and confirmation dialogs.
- Constraints: retain square edges and the archive’s visual density; support mobile screens and visible focus.

Full token values and the durable user decision are recorded in `design.json`.

- Places gallery: first uploaded photo as the large cover, captioned names, whole-card navigation, and explicit missing/unavailable photo states; adapted from the 21st.dev gallery4 reference (692).

- Place details: photo viewer and thumbnails beside compact context, followed by connected writings as record cards. Use uncropped photographs and a keyboard-accessible enlarged dialog. Reference: 21st.dev thumbnail-image-viewer (37501).

- Browse: isolated CSS module; stacked full-width filter controls; consistent two-column year inputs; an image-led document card grid shared with Home, with compact metadata, search matches, and transcription status; collapsible filters on mobile. 21st.dev references: Component Search (27914), Sidebar 1 (19371).

- Home document cards: scan-led previews with linked-place photo fallbacks, contained scan framing, metadata beneath, and whole-card navigation. Reference: 21st.dev Image Metadata Preview (18992).

- Browse result grid reference: 21st.dev Content Grid Section (28132). Keep document navigation tied to the current search and filters.

- Places bento refinement: use the supplied gallery as inspiration only. Asymmetric photo tiles, compact paper captions, protected real place photos, direct navigation, and reduced-motion support. Keep the current stack; no Tailwind, shadcn, TypeScript, or animation-library migration.

- Home documents now share the Places bento grid and identical caption styling. Use full-bleed media in tiles; keep compact metadata and document links. Browse keeps its separate result-card layout.

- Places opening screen: gently flowing uploaded photographs above the unchanged bento collection, with pause, hover pause, reduced-motion static scrolling, and an Explore action to the collection. Duplicate strips reuse protected image blob URLs.

- Current homepage direction: one writing/place at a time in a sticky scroll showcase, inspired by 21st.dev Scroll Gallery (30118). Search stays available; buttons provide an alternative; reduced-motion and short viewports use manual navigation. Interleave only genuine associations and keep links to the entire collection. This supersedes the homepage bento collection.

- Map explorer: inset Leaflet map with synchronized Places sidebar, burgundy markers and on-demand record previews. Search by place or filter by document; stack the map and collapsible lists on phones. Use existing detail/gallery pages and add View on map. References: 21st Interactive Map and Proximity Sidebar; user-provided map mockups.
