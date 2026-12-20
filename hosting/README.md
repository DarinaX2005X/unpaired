# Browser review build

[Open the review site](https://unpaired-zec.vercel.app/). Use synthetic answers only. Open generated invitations and reward links in tabs of the same browser profile. To reset the trial, clear site data for this origin. The desktop two-service application is still the appropriate environment for checking role separation and cross-device behavior.

Run `npm ci` and `npm run build:review` in the web root. The staging folder is `dist/hosted`. For another build use a fresh folder by passing its path with `npm run build:review -- /path/to/empty-folder`. Deploy the generated folder as a static Vercel project. The hosted film is an additional static asset named `public/demo.mp4`. Use HTTPS or localhost so Web Crypto, Web Locks and workers are available.

The build starts with new in-memory SQLite stores populated only by the project's sandbox seed. It strips study signing keys, used replies and wallet phrases from the fixture. A worker runs the sandbox services using SQLite in WebAssembly. It creates new key material and simulated receiving addresses locally. The snapshot lives in IndexedDB, with same-origin tab updates serialized using the Web Locks API. Both roles share one origin and the user controls local storage. This cannot provide the isolation or permanence of independent server stores and must never be used to pay people. No operator database, real wallet, keys or testnet signer is deployed.

The browser target adds [sql.js](https://github.com/sql-js/sql.js), [@noble/hashes](https://github.com/paulmillr/noble-hashes) and [buffer](https://github.com/feross/buffer), all MIT licensed. The normal `npm run demo` build uses Node's original services.
