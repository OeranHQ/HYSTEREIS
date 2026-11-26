# HYSTERESIS workbench

The React and TypeScript workbench is a single-page interface to the HYSTERESIS FastAPI service. It reads experiment data through same-origin `/api` routes. The sandbox on Overview uses local illustrative equations. Model Arena, Memory Inspector, and Recovery Analysis use the selected archived run or the built-in synthetic reference study.

From this directory, build production assets with Node.js 22 or later.

```sh
npm ci
npm run build
```

`npm run build` checks TypeScript and creates `dist/`. From the repository root, run `hysteresis serve` to serve those assets alongside the API. Standalone frontend development uses `npm run dev` with the API listening on port 8000. Vite proxies `/api` during development.

Query parameters `view` and `experiment` preserve bookmarkable navigation and experiment selection. The finite-length probe history shown in Memory Inspector is paginated by FastAPI for saved runs. The built-in demo exposes only a sample of the observations. Charts offer a tabular data view alongside the canvas rendering.

The browser bundle's licenses are included in `public/THIRD_PARTY_NOTICES.txt`. Update that file when changing the client dependencies or fonts.
