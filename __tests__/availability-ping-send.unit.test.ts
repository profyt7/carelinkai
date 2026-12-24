/**
 * sendAvailabilityPingEmail tells the truth about what happened:
 *  - 'sent' only when the provider accepted the message;
 *  - 'suppressed' when the suppression list or the blocked-domain guard dropped
 *    the recipient (nothing was handed over);
 *  - 'failed' on a provider error; 'skipped_no_resend' with no provider key;
 *  - test-recipient mode marks the subject.
 */

import { jest } from '@jest/globals';

const mockSend = jest.fn();
jest.mock('resend', () => ({ Resend: jest.fn().mockImplementation(() => ({ emails: { send: mockSend } })) }));
jest.mock('@/lib/prisma', () => ({
  prisma: { emailSuppression: { findUnique: jest.fn(), findMany: jest.fn(), upsert: jest.fn(), count: jest.fn() } },
}));
jest.mock('@/lib/sentry', () => ({ captureError: jest.fn() }));

import { sendAvailabilityPingEmail } from '@/lib/email';
import { prisma } from '@/lib/prisma';

const suppressions = prisma.emailSuppression.findMany as jest.Mock;
const args = { toEmail: 'admissions@maple-home.example', contactName: 'Pat Lee', facilityName: 'Maple Grove', token: 'tok', appUrl: 'https://getcarelinkai.com', postalAddress: '1 Main St, Canton, OH' };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.RESEND_API_KEY = 're_test';
  suppressions.mockResolvedValue([] as never);
  mockSend.mockResolvedValue({ data: { id: 'msg_1' }, error: null } as never);
});

describe('sendAvailabilityPingEmail', () => {
  it("'sent' when the provider accepts the message", async () => {
    expect(await sendAvailabilityPingEmail(args)).toBe('sent');
    expect(mockSend).toHaveBeenCalledTimes(1);
    const sent = mockSend.mock.calls[0]?.[0] as { subject: string; to: string[] };
    expect(sent.subject).toBe('Open beds this week at Maple Grove?');
    expect(sent.to).toEqual(['admissions@maple-home.example']);
  });

  it.each(['bounce', 'unsubscribe', 'complaint'])("'suppressed', and nothing handed to the provider, when the address is on the list for %s", async (reason) => {
    suppressions.mockResolvedValue([{ email: 'admissions@maple-home.example', reason }] as never);
    expect(await sendAvailabilityPingEmail(args)).toBe('suppressed');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("'suppressed' for a domain the send guard never emails (demo and seed accounts)", async () => {
    expect(await sendAvailabilityPingEmail({ ...args, toEmail: 'demo-contact@seed.test' })).toBe('suppressed');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("'failed' when the provider returns an error", async () => {
    mockSend.mockResolvedValue({ data: null, error: { message: 'rate limited' } } as never);
    expect(await sendAvailabilityPingEmail(args)).toBe('failed');
  });

  it("'failed' when the send throws, and without a postal address", async () => {
    mockSend.mockRejectedValue(new Error('network') as never);
    expect(await sendAvailabilityPingEmail(args)).toBe('failed');
    mockSend.mockClear();
    expect(await sendAvailabilityPingEmail({ ...args, postalAddress: '' })).toBe('failed');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("'skipped_no_resend' with no provider key", async () => {
    delete process.env.RESEND_API_KEY;
    expect(await sendAvailabilityPingEmail(args)).toBe('skipped_no_resend');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('marks a test-recipient email in the subject', async () => {
    expect(await sendAvailabilityPingEmail({ ...args, testMode: true })).toBe('sent');
    expect((mockSend.mock.calls[0]?.[0] as { subject: string }).subject).toBe('[TEST] Open beds this week at Maple Grove?');
  });
});
