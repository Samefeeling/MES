// Box-by-box worksheet of a press's HMI template, to check against real HMI
// photos page by page and to annotate the golden set (tests/soc-golden).
//
//   npm run soc:template-sheet -- Batt1 > docs/soc/templates/Batt1.md
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocLayouts } from '../src/core/soc-layout';
import { registryFor } from '../src/core/soc/parameter-registry';

const L = layoutsJson as unknown as SocLayouts;
const press = process.argv[2] ?? 'Batt1';
const layout = L.layouts[press];
if (!layout) throw Error(`no template for ${press}`);
const reg = registryFor(L, press);
const t = layout.template;
const out: string[] = [];
out.push(`# ${press} HMI template ${t?.version ?? ''} — box worksheet`, '');
out.push(`Generated from \`src/dal/soc-layouts.json\` (\`npm run soc:template-sheet -- ${press}\`). Do not edit by hand.`, '');
out.push(`- Model: ${t?.model ?? '—'}; effective ${t?.effective ?? '—'}`, `- Status: ${t?.status ?? '—'}`, `- Verified against an annotated photo: **${t?.verified ? 'yes' : 'NO — NOT VERIFIED'}**`, `- Screen resolution: ${t?.screenResolution ? `${t.screenResolution.width}×${t.screenResolution.height}` : 'not measured'}`, '');
out.push('For each page: photograph the screen, then tick every box whose position (block, row, column), label and unit match the photo. A box on the photo that is missing here, or a box here that the photo does not have, is a template change (new version), not a data fix.', '');
layout.pages.forEach((p, pi) => {
  const ps = reg.params.filter((x) => x.page === pi);
  out.push(`## Page ${pi + 1}: ${(L.machines?.[press]?.nav?.[pi] ?? p.tab).replace(/\n/g, ' ')} — ${(p.title ?? '').replace(/\n/g, ' ')} (${ps.length} boxes)`, '');
  out.push('| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |', '|---|---|---|---|---|---|---|---|');
  for (const x of ps) {
    const pos = x.stage ? `stage ${x.stage.stage || '—'} ${x.stage.group}` : String(x.row);
    const col = x.stage ? `${x.stage.field}` : String(x.col);
    out.push(`| ☐ | \`${x.id}\` | ${x.block} ${x.blockTitle.replace(/\|/g, '/')} | ${pos} | ${col} | ${x.label.replace(/\|/g, '/')} | ${x.unit || '(head)'} | ${x.cols.join(', ')} |`);
  }
  out.push('');
});
console.log(out.join('\n'));
