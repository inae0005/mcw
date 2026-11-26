// esbuild-wasm's Node launcher clears most process.env entries before Go starts.
// On this Windows/OpenSSL combination, first-time RNG initialization can fail
// during WASM startup. Initialize the unchanged native CSPRNG while the child
// still has its normal environment. Do not substitute or weaken the random source.
require('node:crypto').randomBytes(32);
