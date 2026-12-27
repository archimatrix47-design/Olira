// The site for AI assistants (llmstxt.org): /llms.txt is the short guide with
// links, /llms-full.txt has every product's details. Built from the same data as
// the pages, so it says nothing the pages do not. Phone numbers stay out, as
// they do everywhere in the page source (see ReachIcons.astro).
import { SITE, contact, products, packagingProducts, packagingSaves, certifications, FLEXO_MAX_COLOURS } from './site-data';
import { agriUrl, packUrl, familyLabel, agriFaq, packFaq } from './seo';
import { withStatus, onWebsite } from '../../lib/certificates.js';
import { newestDay } from '../../lib/freshness.js';
import { knownRows } from '../scripts/catalogue-panel.js'; // never a price: prices are in the quote only (WO-21)
import { cleanSpec, specRowsOf, purityOf } from '../../lib/agri-spec.js';

const certLines = () => certifications.filter((c) => onWebsite(c)).map((c) => withStatus(c)).map((c) =>
  `- ${c.name}${c.description ? `: ${c.description}` : ''}${c.issuer ? `. Issued by ${c.issuer}` : ''}${c.number ? `, no. ${c.number}` : ''}${c.validUntil ? `, valid until ${c.validUntil}` : ''}${c.file ? `. Certificate: ${SITE}${c.file}` : '. Copy on request'}${c.verifyUrl ? `. Check with the issuer: ${c.verifyUrl}` : ''}`);

// the day a product or a certificate was last saved; no line when none says (WO-15)
const updated = newestDay([...products, ...Object.values(packagingSaves), ...certifications]);

const intro = `# Olira Agro Industry

> Ethiopian company with two product lines. Olira Agro exports Humera sesame, pulses, spices and coffee, cleaned, sorted and tested at its facility in Burayu (${contact.factory.city}). Olira Packaging makes paper bags, bakery and food boxes, medical packets and aluminium foil bags in Addis Ababa, made to size and printed with the customer's logo. Head office in Addis Ababa, since 2008.

- Email: ${contact.email}
- Address: ${contact.addressLines.join(', ')}, Ethiopia
- Phone and WhatsApp: shown on the website behind the call and WhatsApp buttons
- Agricultural enquiries: ${SITE}/agriculture/#contact (product, volume and destination port; answered within one working day)
- Packaging quotes: ${SITE}/packaging/#quote (packing list with sizes, quantities and print colours; usually answered within one working day)${updated ? `\n- Last updated: ${updated}` : ''}`;

export function llmsShort() {
  return `${intro}

## Agricultural exports (Olira Agro)

- [Agricultural exports overview](${SITE}/agriculture/): the range, the Burayu facility and certifications
${products.map((p) => `- [${p.name}](${SITE}${agriUrl(p)}): ${p.category || 'Agriculture'}${purityOf(p) ? `, ${purityOf(p)} purity` : ''}${p.moq ? `, minimum order ${p.moq}` : ''}`).join('\n')}

## Printed packaging (Olira Packaging)

- [Packaging overview](${SITE}/packaging/): catalogue, mockup studio, packing list and quote request
${packagingProducts.map((p) => { const min = knownRows(p, FLEXO_MAX_COLOURS).rows.find(([k]) => k === 'Minimum order'); return `- [${p.name}](${SITE}${packUrl(p)}): ${familyLabel[p.family || 'bags'] || 'Packaging'}${min ? `, minimum order ${min[1]}` : ''}`; }).join('\n')}

## Certifications

${certLines().join('\n') || '- None listed'}

## Optional

- [Full details of every product](${SITE}/llms-full.txt)
- [Sitemap](${SITE}/sitemap.xml)
`;
}

export function llmsFull() {
  const agri = products.map((p) => `### ${p.name}

- Page: ${SITE}${agriUrl(p)}
- Category: ${p.category || 'Agriculture'}
- Origin: Ethiopia${purityOf(p) ? `\n- Purity: ${purityOf(p)}` : ''}${p.moq ? `\n- Minimum order: ${p.moq}` : ''}${specRowsOf(cleanSpec(p.spec)).map(([k, v]) => `\n- ${k}: ${v}`).join('')}

${p.description || ''}
${(p.specs || []).map((s) => `- ${s}`).join('\n')}`).join('\n\n');
  const pack = packagingProducts.map((p) => {
    const { rows, line } = knownRows(p, FLEXO_MAX_COLOURS);
    const sizes = (p.sizes || []).filter((s) => s.w && s.h).map((s) => `${s.label} ${[s.w, s.d, s.h].filter(Boolean).join(' x ')} cm${s.holds ? ` (holds ${s.holds})` : ''}`);
    return `### ${p.name}

- Page: ${SITE}${packUrl(p)}
- Group: ${familyLabel[p.family || 'bags'] || 'Packaging'}
${rows.map(([k, v]) => `- ${k}: ${v}`).join('\n')}${line ? `\n- ${line}` : ''}${sizes.length ? `\n- Measurements: ${sizes.join('; ')}` : ''}

${p.description || ''}
${(p.specs || []).map((s) => `- ${s}`).join('\n')}`;
  }).join('\n\n');
  const qa = (list: { q: string; a: string }[]) => list.map(({ q, a }) => `**${q}**\n${a}`).join('\n\n');
  return `${intro}

## Agricultural exports (Olira Agro)

${agri}

## Printed packaging (Olira Packaging)

Printing is flexographic, with one ink station per colour, from plain stock up to ${FLEXO_MAX_COLOURS} colours. Visitors can design a bag in the mockup studio (${SITE}/packaging/#studio) and send it with a quote request.

${pack}

## Certifications

${certLines().join('\n') || '- None listed'}

## Questions buyers ask

${qa(agriFaq())}

${qa(packFaq())}
`;
}
