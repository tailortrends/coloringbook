# Public product images

Homepage and product-page artwork currently lives in `public/images/space-explorers/`. Those files can stay on Netlify or be served from a public Cloudflare R2 bucket / custom image domain so storefront visits do not spend Netlify bandwidth.

## Environment variable

| Name | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_IMAGE_BASE_URL` | No | Public origin for Space Explorers images. No trailing slash. |

When unset, pages keep using local paths:

```
/images/space-explorers/<file>
```

When set, the same files load from:

```
${NEXT_PUBLIC_IMAGE_BASE_URL}/space-explorers/<file>
```

Examples:

```
NEXT_PUBLIC_IMAGE_BASE_URL=https://images.tailormadecoloringbook.com
NEXT_PUBLIC_IMAGE_BASE_URL=https://pub-xxxxxxxx.r2.dev
```

A cover stored in the database as `/images/space-explorers/02_cover_upgraded.jpg` then renders as:

```
https://images.tailormadecoloringbook.com/space-explorers/02_cover_upgraded.jpg?v=20261228
```

Admin-uploaded images under `/api/media/...` are unchanged.

`NEXT_PUBLIC_*` values are inlined at build time. After changing this variable on Netlify, trigger a new deploy.

## Cache headers

`/images/*` is served with:

```
Cache-Control: public, max-age=31536000, immutable
```

Image URLs include `?v=` from `PRODUCT_IMAGE_CACHE_VERSION` in `src/lib/product-images.ts`. If you replace a file and keep the same filename, bump that version so browsers fetch the new bytes.

## Content Security Policy

`img-src` allows:

- `'self'`
- `https://*.r2.dev`
- `https://images.tailormadecoloringbook.com`
- the origin of `NEXT_PUBLIC_IMAGE_BASE_URL` when that variable is set

## Files to upload to a public R2 bucket

Upload each repo file to the matching object key. Keep the filenames.

| Repo path | R2 object key |
| --- | --- |
| `public/images/space-explorers/01_cover_original.jpg` | `space-explorers/01_cover_original.jpg` |
| `public/images/space-explorers/02_cover_upgraded.jpg` | `space-explorers/02_cover_upgraded.jpg` |
| `public/images/space-explorers/03_lifestyle_desk_crayons.jpg` | `space-explorers/03_lifestyle_desk_crayons.jpg` |
| `public/images/space-explorers/04_aplus_hero_banner_970x600.jpg` | `space-explorers/04_aplus_hero_banner_970x600.jpg` |
| `public/images/space-explorers/05_aplus_peek_inside_970x600.jpg` | `space-explorers/05_aplus_peek_inside_970x600.jpg` |
| `public/images/space-explorers/06_aplus_meet_crew_970x600.jpg` | `space-explorers/06_aplus_meet_crew_970x600.jpg` |
| `public/images/space-explorers/07_aplus_made_for_explorers_80plus_970x600.jpg` | `space-explorers/07_aplus_made_for_explorers_80plus_970x600.jpg` |
| `public/images/space-explorers/08_aplus_hero_80plus_970x600.jpg` | `space-explorers/08_aplus_hero_80plus_970x600.jpg` |
| `public/images/space-explorers/09_landing_page_mockup_v1.jpg` | `space-explorers/09_landing_page_mockup_v1.jpg` |
| `public/images/space-explorers/10_landing_page_mockup_v2.jpg` | `space-explorers/10_landing_page_mockup_v2.jpg` |
| `public/images/space-explorers/beep_cutout.png` | `space-explorers/beep_cutout.png` |
| `public/images/space-explorers/crew_beep.jpg` | `space-explorers/crew_beep.jpg` |
| `public/images/space-explorers/crew_nova.jpg` | `space-explorers/crew_nova.jpg` |
| `public/images/space-explorers/crew_zippy.jpg` | `space-explorers/crew_zippy.jpg` |
| `public/images/space-explorers/inside_alien_worlds.jpg` | `space-explorers/inside_alien_worlds.jpg` |
| `public/images/space-explorers/inside_space_mazes.jpg` | `space-explorers/inside_space_mazes.jpg` |
| `public/images/space-explorers/inside_space_missions.jpg` | `space-explorers/inside_space_missions.jpg` |
| `public/images/space-explorers/zippy_cutout.png` | `space-explorers/zippy_cutout.png` |

The homepage currently loads the cover, lifestyle mockup, two character cutouts, three crew portraits, and three interior previews. Upload the full folder so later product edits can keep using the same origin.

This public image bucket is separate from the private PDF bucket used for paid downloads.
