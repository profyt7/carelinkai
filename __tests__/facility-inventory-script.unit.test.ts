/**
 * scripts/report-facility-inventory.ts, run end to end against a mocked client:
 * the three output modes, the flags, and that a run touches findMany and
 * $disconnect and nothing else.
 */

const calls: string[] = [];
const DAY = 86_400_000;

jest.mock('@/lib/prisma', () => {
  const sentinel = 'directory-unclaimed@carelinkai.system';
  const base = {
    status: 'ACTIVE',
    isDemo: false,
    careLevel: ['ASSISTED'],
    phone: '+12165550100',
    doNotCall: false,
    odhLicenseNumber: null,
    availabilityCount: null,
    availabilityVerifiedAt: null,
    startingPriceMonthly: null,
    priceRangeLow: null,
    priceSource: null,
    priceUpdatedAt: null,
    medicaidWaiverStatus: 'UNKNOWN',
    operator: { user: { email: sentinel } },
    availabilityContact: null,
  };
  const homes = [
    { ...base, id: 'h1', name: 'Heritage Test Home', address: { city: 'Lyndhurst', zipCode: '44124' }, availabilityCount: 2, availabilityVerifiedAt: new Date(Date.now() - 2 * 86_400_000) },
    { ...base, id: 'h2', name: 'Mentor Test Home', address: { city: 'Mentor', zipCode: '44060' }, careLevel: ['MEMORY_CARE'] },
    { ...base, id: 'h3', name: 'Draft Test Home', address: { city: 'Parma', zipCode: '44129' }, status: 'DRAFT' },
  ];
  // Any method other than the two readers and $disconnect throws, so a write would fail the test.
  const guard = (model: string, allowed: Record<string, unknown>) =>
    new Proxy(allowed, {
      get(target, prop: string) {
        if (prop in target) return (target as Record<string, unknown>)[prop];
        throw new Error(`unexpected prisma.${model}.${prop}`);
      },
    });
  const prisma = new Proxy(
    {
      assistedLivingHome: guard('assistedLivingHome', { findMany: jest.fn(async () => { calls.push('assistedLivingHome.findMany'); return homes; }) }),
      emailSuppression: guard('emailSuppression', { findMany: jest.fn(async () => { calls.push('emailSuppression.findMany'); return []; }) }),
      $disconnect: jest.fn(async () => { calls.push('$disconnect'); }),
    } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        if (prop === 'then' || typeof prop === 'symbol') return undefined;
        throw new Error(`unexpected prisma.${prop}`);
      },
    },
  );
  return { prisma };
});
jest.mock('@/lib/sentry', () => ({ captureError: jest.fn() }));
jest.mock('@/lib/email', () => ({ sendAvailabilityPingEmail: jest.fn() }));

async function run(args: string[]): Promise<{ out: string; err: string; exitCode: number | null }> {
  calls.length = 0;
  let out = '';
  let err = '';
  let exitCode: number | null = null;
  const argv = process.argv;
  process.argv = ['node', 'report-facility-inventory.ts', ...args];
  const write = jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => { out += String(chunk); return true; }) as never);
  const error = jest.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { err += a.join(' ') + '\n'; });
  const exit = jest.spyOn(process, 'exit').mockImplementation(((code?: number) => { exitCode = code ?? 0; return undefined as never; }) as never);
  try {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../scripts/report-facility-inventory');
    });
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  } finally {
    write.mockRestore();
    error.mockRestore();
    exit.mockRestore();
    process.argv = argv;
  }
  return { out, err, exitCode };
}

describe('report-facility-inventory script', () => {
  it('prints the summary by default and only reads', async () => {
    const { out, exitCode } = await run([]);
    expect(exitCode).toBeNull();
    expect(out).toContain('CareLinkAI facility inventory (read-only)');
    expect(out).toMatch(/Facilities in the database\s+3/);
    expect(out).toMatch(/Public listings \(live, not demo\)\s+2/);
    expect(out).toMatch(/public with Assisted living\s+1/);
    expect(out).toMatch(/public with Memory care\s+1/);
    expect(out).toMatch(/Confirmed open beds, total\s+2/);
    expect(out).toMatch(/Cuyahoga\s+1/);
    expect(out).toMatch(/Lake\s+1/);
    expect(calls).toEqual(['assistedLivingHome.findMany', '$disconnect']);
  });

  it('--csv prints the call list, narrowed by --county', async () => {
    const all = await run(['--csv']);
    const lines = all.out.trimEnd().split('\n');
    expect(lines[0]?.startsWith('priority,priorityLabel,facility,phone,city,county,zip,')).toBe(true);
    expect(lines).toHaveLength(3);
    expect(all.out).not.toContain('Draft Test Home');
    const lake = await run(['--csv', '--county', 'Lake']);
    expect(lake.out.trimEnd().split('\n')).toHaveLength(2);
    expect(lake.out).toContain('Mentor Test Home');
    const cities = await run(['--csv', '--cities', 'Lyndhurst, Beachwood']);
    expect(cities.out).toContain('Heritage Test Home');
    expect(cities.out).not.toContain('Mentor Test Home');
  });

  it('--json prints the whole report, and --as-of moves the freshness line', async () => {
    const today = JSON.parse((await run(['--json'])).out);
    expect(today.summary.availability.confirmed_openings).toBe(1);
    expect(today.callList).toHaveLength(2);
    expect(typeof today.generatedAt).toBe('string');
    const future = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
    const later = JSON.parse((await run(['--json', '--as-of', future])).out);
    expect(later.asOf).toBe(`${future}T12:00:00.000Z`);
    expect(later.summary.availability.confirmed_openings).toBe(0);
    expect(later.summary.availability.stale).toBe(1);
  });

  it('rejects a malformed --as-of without reading anything', async () => {
    for (const args of [['--as-of', 'next-week'], ['--as-of']]) {
      const { out, err, exitCode } = await run(args);
      expect(exitCode).toBe(1);
      expect(out).toBe('');
      expect(err).toContain('--as-of takes a date like 2027-01-19');
      expect(calls).toEqual(['$disconnect']);
    }
  });
});
