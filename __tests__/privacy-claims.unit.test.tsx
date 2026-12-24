/**
 * Restricted-pilot plan, item A2 — the privacy policy only states safeguards the
 * product can show. Claims that need outside evidence (HIPAA compliance, storage
 * encryption strength, monitoring, penetration tests, staff training) stay out
 * until someone can substantiate them.
 */

import { renderToStaticMarkup } from 'react-dom/server';

import PrivacyPolicyPage from '@/app/privacy/page';

describe('/privacy claims', () => {
  const html = renderToStaticMarkup(<PrivacyPolicyPage />);

  it('makes no compliance or security claim that the code cannot back up', () => {
    expect(html).not.toMatch(/HIPAA|SOC ?2|AES-256|at rest|penetration|intrusion|continuous(ly)? monitor|Compliance Officer/i);
    expect(html).not.toMatch(/GDPR (&amp;|and) CCPA Aware/i);
    expect(html).not.toMatch(/security awareness training/i);
    expect(html).not.toMatch(/standard contractual clauses/i);
  });

  it('states the safeguards that exist', () => {
    expect(html).toContain('Encryption in transit:');
    expect(html).toContain('Access controls:');
    expect(html).toContain('Audit logs:');
    expect(html).toContain('We do not use advertising or marketing trackers.');
  });

  it('tells discharge planners not to submit patient-identifying information', () => {
    expect(html).toContain('Please do not submit patient-identifying information.');
  });

  it('names a privacy contact instead of a compliance officer', () => {
    expect(html).toContain('Privacy contact: Chris Tolliver, Founder');
  });

  it('publishes only the confirmed company mailbox', () => {
    // privacy@getcarelinkai.com comes back once that mailbox is confirmed to receive mail.
    expect(html).not.toContain('privacy@getcarelinkai.com');
  });
});
