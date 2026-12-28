# Portfolio

Site perso de Thibault Cauche (thibaultcauche.com) : Next.js 15 (App Router, Turbopack), React 19, TypeScript, Tailwind v4, Radix UI, Framer Motion, Three.js (@react-three/fiber), next-intl (fr/en/de). Deploye sur Vercel.

## Commandes
- Gestionnaire : **pnpm** (`packageManager` fixe dans package.json)
- `pnpm dev`, `pnpm build`, `pnpm lint`
- `pnpm gen:photos` : regenere le manifest de la galerie photo

## Structure
- `src/app/[locale]/` routes localisees ; `src/app/sections/` sections de la page ; `src/components/three/` scene 3D du skateboard
- Les textes sont dans les fichiers de traduction next-intl : toute modification de contenu doit etre faite dans les 3 langues.

## Regles
- Garder le skateboard 3D charge en differe et mis en pause hors ecran (perf).
- Formulaire de contact via Formspree, analytics Plausible sans cookie.
- Branche `skateboard-spinner` : variante alternative du skateboard (SkateboardSpinner), a comparer avec `main`, pas encore fusionnee.
