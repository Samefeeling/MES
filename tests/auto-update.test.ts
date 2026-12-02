import { describe, it, expect } from 'vitest';
import { freshAssetUrl, isAppAssetUrl, siblingCssUrl, shouldAutoReload, startDecision } from '../src/ui/auto-update';

describe('siblingCssUrl', () => {
  it('maps the index.js URL to its index.css sibling', () => {
    expect(siblingCssUrl('https://x/sites/s/SiteAssets/pmd/assets/index.js')).toBe(
      'https://x/sites/s/SiteAssets/pmd/assets/index.css',
    );
  });

  it('preserves a query string (the loader cache key)', () => {
    expect(siblingCssUrl('https://x/assets/index.js?v=abc')).toBe(
      'https://x/assets/index.css?v=abc',
    );
  });

  it('preserves a fragment', () => {
    expect(siblingCssUrl('https://x/assets/index.js#m')).toBe('https://x/assets/index.css#m');
  });
});

describe('shouldAutoReload (once-per-build loop breaker)', () => {
  it('reloads the first time a new build is seen', () => {
    expect(shouldAutoReload('build-B', '')).toBe(true);
  });

  it('does NOT reload again for a build already reloaded toward', () => {
    // Stale SharePoint keeps serving the old bundle: without this guard the
    // page would reload → still old → detect new → reload … forever.
    expect(shouldAutoReload('build-B', 'build-B')).toBe(false);
  });

  it('reloads again once a different, newer build appears', () => {
    expect(shouldAutoReload('build-C', 'build-B')).toBe(true);
  });

  it('never reloads when there is no pending build', () => {
    expect(shouldAutoReload(null, '')).toBe(false);
    expect(shouldAutoReload(null, 'build-B')).toBe(false);
  });
});

describe('start-up check: an old cached bundle swaps in the live build', () => {
  it('starts when current, when nothing is known, or in dev', () => {
    expect(startDecision('b2', 'b2', undefined)).toBe('start');
    expect(startDecision('b1', null, undefined)).toBe('start');
    expect(startDecision('dev', 'b2', undefined)).toBe('start');
  });
  it('replaces a stale bundle once, never in a loop', () => {
    expect(startDecision('b1', 'b2', undefined)).toBe('heal');
    // The copy loaded for b2 starts even if a cache still gave it b1.
    expect(startDecision('b1', 'b2', { to: 'b2', from: 'b1' })).toBe('start');
    // A newer deploy since the last swap is a new attempt.
    expect(startDecision('b2', 'b3', { to: 'b2', from: 'b1' })).toBe('heal');
  });
  it('loads from a URL no cache can hold', () => {
    expect(freshAssetUrl('https://x/SiteAssets/pmd/assets/index.js?v=123', 'b2', 'n1')).toBe(
      'https://x/SiteAssets/pmd/assets/index.js?v=b2&r=n1',
    );
    expect(freshAssetUrl('https://x/assets/index.css', 'b2', 'n1')).toBe('https://x/assets/index.css?v=b2&r=n1');
  });
});

describe('stored copies of the app', () => {
  const dir = 'https://t.sharepoint.com/sites/Ops/SiteAssets/pmd/assets/';
  it('names our own files only', () => {
    expect(isAppAssetUrl('https://t.sharepoint.com/sites/Ops/SiteAssets/pmd/assets/index.js?v=1', dir)).toBe(true);
    expect(isAppAssetUrl('https://t.sharepoint.com/sites/Ops/SiteAssets/pmd/assembly/assets/assembly.css', dir)).toBe(true);
    expect(isAppAssetUrl('https://t.sharepoint.com/sites/Ops/SiteAssets/pmd/assets/version.json?cb=5', dir)).toBe(true);
    expect(isAppAssetUrl('https://t.sharepoint.com/sites/Ops/SiteAssets/pmd/resero-logo.svg', dir)).toBe(false);
    expect(isAppAssetUrl('https://t.sharepoint.com/_layouts/15/sp.js', dir)).toBe(false);
    expect(isAppAssetUrl('https://res.public.onecdn.static.microsoft/files/x/spappbarwebpack.js', dir)).toBe(false);
  });
});
