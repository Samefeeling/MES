// Injected by the pmdBuildVersion Vite plugin (see vite.config.ts) as a
// compile-time constant. Undefined under vitest (no define), so all reads go
// through `typeof __BUILD_ID__ === 'string'` guards.
declare const __BUILD_ID__: string;
/** Short git commit of the build ("+" when built with uncommitted changes); '' outside git. */
declare const __BUILD_COMMIT__: string;
/** Git branch the build was made from; '' outside git. */
declare const __BUILD_BRANCH__: string;
