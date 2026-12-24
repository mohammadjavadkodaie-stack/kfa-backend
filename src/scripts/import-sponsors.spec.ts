import { COMPANY_CONTACT_KINDS } from '../company/company-contacts';
import { contactProblem, sponsorProblems } from './import-sponsors';
import { DEMO_PARTNER_SLUGS, SPONSORS } from './sponsor-data.fixtures';
import { SPONSOR_LOGOS } from './sponsor-logos.fixtures';

/**
 * The fixture and the guard, without a database: the import itself is covered by
 * the e2e boot and by running the script; what must never regress is that every
 * sponsor row is well-formed and every logo travels with it.
 */

describe('sponsor fixture', () => {
  it('carries the five sponsors, each with a valid slug and its own logo', () => {
    expect(SPONSORS).toHaveLength(5);
    expect(new Set(SPONSORS.map((sponsor) => sponsor.slug)).size).toBe(5);

    for (const sponsor of SPONSORS) {
      expect(sponsor.slug).toMatch(/^[a-z0-9-]{3,60}$/);
      expect(sponsorProblems(sponsor)).toEqual([]);
      expect(SPONSOR_LOGOS[sponsor.slug]).toBeDefined();
      // A real JPEG: the base64 starts with the magic bytes FF D8 FF.
      expect(Buffer.from(SPONSOR_LOGOS[sponsor.slug] ?? '', 'base64').subarray(0, 3)).toEqual(
        Buffer.from([0xff, 0xd8, 0xff]),
      );
    }
  });

  it('gives every sponsor at least one channel, of a known kind', () => {
    for (const sponsor of SPONSORS) {
      expect(sponsor.contacts.length).toBeGreaterThan(0);

      for (const contact of sponsor.contacts) {
        expect(COMPANY_CONTACT_KINDS).toContain(contact.kind);
        expect(contactProblem(contact)).toBeNull();
      }
    }
  });

  it('retires exactly the six placeholder partners of the demo seed', () => {
    expect([...DEMO_PARTNER_SLUGS].sort()).toEqual([
      'atlas-sportswear',
      'bosphorus-arena',
      'caspian-logistics',
      'kfa-federation',
      'meridian-media',
      'vantage-nutrition',
    ]);
  });
});

describe('contact guard', () => {
  it('refuses a value that would not become a working link', () => {
    expect(
      contactProblem({ kind: 'INSTAGRAM', label: null, value: 'https://instagram.com/x' }),
    ).toBe('value pattern for INSTAGRAM');
    expect(contactProblem({ kind: 'WHATSAPP', label: null, value: 'call me' })).toBe(
      'value pattern for WHATSAPP',
    );
    expect(contactProblem({ kind: 'EMAIL', label: null, value: 'not-an-address' })).toBe(
      'value pattern for EMAIL',
    );
  });

  it('refuses markup and control characters in a value or a label', () => {
    expect(contactProblem({ kind: 'FACEBOOK', label: null, value: '<b>page' })).not.toBeNull();
    expect(
      contactProblem({ kind: 'PHONE', label: 'office\u0007', value: '+90 532 000 00 00' }),
    ).toBe('label characters');
  });

  it('reports a sponsor whose slug or website is malformed', () => {
    const [first] = SPONSORS;

    if (first === undefined) throw new Error('fixture missing');

    expect(sponsorProblems({ ...first, slug: 'Not A Slug' })).toContain('slug pattern');
    expect(sponsorProblems({ ...first, websiteUrl: 'http://insecure.example' })).toContain(
      'website url',
    );
  });
});
