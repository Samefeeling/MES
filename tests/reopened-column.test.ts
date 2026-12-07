/**
 * Which PMD_Production column holds the Reopened flag.
 *
 * SharePoint cannot turn a text column into Yes/No, so a list whose first
 * "Reopened" was made as text and then made again as Yes/No has both: the
 * text one keeps the internal name `Reopened`, the Yes/No one is `Reopened0`.
 * Writing `Reopened` was refused, and every sign-off warned the column was
 * "typed as text" — about a column the supervisor had set to Yes/No. A
 * Choice column of Yes / No looks the same on screen and refuses true/false
 * too: the flag is then written as the words.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { SharePointDataLayer } from '../src/dal/sharepoint';
import { DEFAULT_FIELDS } from '../src/dal/sharepoint/schema';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Field = { Title: string; InternalName: string; TypeAsString?: string; DefaultValue?: string };
let lastDal: { reopenedAsText: boolean };

async function resolvedWith(fields: Field[] | 'fail'): Promise<string> {
  globalThis.fetch = (async (url: unknown) => {
    if (fields === 'fail' || !String(url).includes("getbytitle('PMD_Production')/fields")) {
      return { ok: false, status: 500, json: async () => ({}), text: async () => 'nope' } as unknown as Response;
    }
    return { ok: true, status: 200, json: async () => ({ d: { results: fields } }), text: async () => '' } as unknown as Response;
  }) as unknown as typeof fetch;
  const dal = new SharePointDataLayer({ siteUrl: 'https://example.sharepoint.com/sites/x' });
  const o = dal as unknown as { resolveReopenedColumn: () => Promise<void>; F: typeof DEFAULT_FIELDS };
  await o.resolveReopenedColumn();
  lastDal = dal as unknown as { reopenedAsText: boolean };
  return o.F.production.reopened;
}

describe('the Reopened column', () => {
  it('is the Yes/No one, when an old text column holds the name Reopened', async () => {
    expect(
      await resolvedWith([
        { Title: 'Reopened (old)', InternalName: 'Reopened', TypeAsString: 'Text' },
        { Title: 'Reopened', InternalName: 'Reopened0', TypeAsString: 'Boolean' },
      ]),
    ).toBe('Reopened0');
    // The module's shared default is never changed by it.
    expect(DEFAULT_FIELDS.production.reopened).toBe('Reopened');
  });

  it('stays Reopened when that is the Yes/No column', async () => {
    expect(await resolvedWith([{ Title: 'Reopened', InternalName: 'Reopened', TypeAsString: 'Boolean' }])).toBe('Reopened');
  });

  it('is a Choice / text column of Yes and No when no column called Reopened is Yes/No — written as the words', async () => {
    expect(await resolvedWith([{ Title: 'Reopened', InternalName: 'Reopened', TypeAsString: 'Choice', DefaultValue: 'No' }])).toBe('Reopened');
    expect(lastDal.reopenedAsText).toBe(true);
    expect(await resolvedWith([{ Title: 'Reopened', InternalName: 'Reopened', TypeAsString: 'Text' }])).toBe('Reopened');
    expect(lastDal.reopenedAsText).toBe(true);
  });

  it('is not written at all when its only column defaults to Yes — every row would read as reopened', async () => {
    expect(await resolvedWith([{ Title: 'Reopened', InternalName: 'Reopened', TypeAsString: 'Choice', DefaultValue: 'Yes' }])).toBe('');
  });

  it('writes the words Yes / No to a Choice column', async () => {
    await resolvedWith([{ Title: 'Reopened', InternalName: 'Reopened', TypeAsString: 'Choice', DefaultValue: 'No' }]);
    const dal = lastDal as unknown as {
      setReopenedFlag: (m: string, s: string, j: string, v: boolean) => Promise<void>;
      setProductionColumn: (...a: unknown[]) => Promise<void>;
    };
    const writes: unknown[][] = [];
    dal.setProductionColumn = async (...a: unknown[]) => {
      writes.push(a);
    };
    await dal.setReopenedFlag('Batt1', '2026-11-03-Day', 'J1', true);
    await dal.setReopenedFlag('Batt1', '2026-11-03-Day', 'J1', false);
    expect(writes.map((w) => [w[3], w[4]])).toEqual([
      ['Reopened', 'Yes'],
      ['Reopened', 'No'],
    ]);
  });

  it('keeps the configured name when the list has none, or cannot be asked', async () => {
    expect(await resolvedWith([{ Title: 'Operator', InternalName: 'Operator', TypeAsString: 'Text' }])).toBe('Reopened');
    expect(await resolvedWith('fail')).toBe('Reopened');
  });
});
