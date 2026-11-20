# Trouvaille

Trouvaille is a mobile film photography studio built with React 19, TypeScript 5.9, Vite 8, Tailwind CSS 4, Capacitor 8, and Supabase. Shoot with calibrated film emulsions, hues, optical leaks/flares, dual preset layering, and double exposures; develop non-destructively; compose editorial film posters, strips, and contact sheets; and share remixable look recipes.

## Local Development

```bash
npm ci
npm test
npm run build
npm run dev
```

Copy `.env.example` to `.env` and fill in your Supabase project URL and anon key.

## iOS (Capacitor)

```bash
npx cap add ios
npm run cap:build
```
