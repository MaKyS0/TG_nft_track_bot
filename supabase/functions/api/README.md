`index.js` is the built API for Supabase Edge Functions (`npm run build:edge`), committed so the test
deployment can load it from this repository at a fixed commit. Deploy it as the function `api` with
JWT verification off (the API does its own authentication).
