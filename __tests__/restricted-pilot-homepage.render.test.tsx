/**
 * @jest-environment jsdom
 *
 * Restricted pilot mode on the homepage (plan item A3). With `restrictedPilot` the page
 * renders without the paused offers: no Family Concierge section or price, no caregiver
 * or affiliate tab, no caregiver sign-up button, and planner buttons go to /request.
 * With it off (the default) the page is unchanged.
 */
import { render } from '@testing-library/react';
import React from 'react';
import HomePageClient from '@/app/HomePageClient';

jest.mock('framer-motion', () => {
  const React = require('react');
  const strip = ({ initial, animate, exit, transition, whileHover, whileTap, whileInView, variants, viewport, layout, ...rest }: any) => rest;
  const motion = new Proxy({}, { get: (_t, tag: string) => React.forwardRef(function MotionStub(p: any, ref: any) { return React.createElement(tag, { ...strip(p), ref }); }) });
  return { motion, AnimatePresence: ({ children }: any) => React.createElement(React.Fragment, null, children), useInView: () => true };
});
jest.mock('@/hooks/usePaidFeatures', () => ({ usePaidFeature: () => ({ enabled: false, loading: false }) }));
jest.mock('next/image', () => function Image(p: any) { return require('react').createElement('img', { alt: p.alt, src: typeof p.src === 'string' ? p.src : '' }); });

beforeAll(() => {
  window.matchMedia = window.matchMedia || ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent() { return false; } })) as any;
});

const hrefs = (c: HTMLElement) => Array.from(c.querySelectorAll('a')).map((a) => a.getAttribute('href'));
const tabLabels = (c: HTMLElement) => Array.from(c.querySelectorAll('#benefits button')).map((b) => (b.textContent ?? '').trim());

describe('homepage with restricted pilot mode ON', () => {
  it('hides the paused offers', () => {
    const { container } = render(<HomePageClient restrictedPilot />);
    expect(container.querySelector('[data-testid="home-concierge-section"]')).toBeNull();
    expect(container.textContent).not.toContain('$399');
    const tabs = tabLabels(container).join(' | ');
    expect(tabs).not.toMatch(/Caregivers|Affiliates/);
    expect(tabs).toMatch(/Families/);
    expect(hrefs(container)).not.toContain('/auth/register?role=caregiver');
    expect(hrefs(container)).not.toContain('/auth/register?role=affiliate');
    expect(container.textContent).not.toContain('Can operators hire caregivers directly from the marketplace?');
    expect(container.textContent).not.toContain('How does the affiliate referral program work?');
  });

  it('sends planners to the pilot request form, never to sign-up', () => {
    const { container } = render(<HomePageClient restrictedPilot />);
    expect(hrefs(container)).not.toContain('/auth/register?role=discharge_planner');
    expect(hrefs(container)).toContain('/request');
    // The older referral form is closed in this mode, so nothing links to it.
    expect(hrefs(container)).not.toContain('/discharge-planner/concierge');
  });

  it('counts the how-it-works cards it actually renders', () => {
    const { container } = render(<HomePageClient restrictedPilot />);
    const row = container.querySelector('[data-testid="how-it-works-cards"]')!;
    expect(row.getAttribute('data-cards')).toBe('3');
    expect(row.children.length).toBe(3);
  });
});

describe('homepage with restricted pilot mode OFF (default)', () => {
  it('is unchanged: the concierge section, both tabs and the sign-up links are there', () => {
    const { container } = render(<HomePageClient />);
    expect(container.querySelector('[data-testid="home-concierge-section"]')).not.toBeNull();
    expect(tabLabels(container).join(' | ')).toMatch(/Caregivers/);
    expect(tabLabels(container).join(' | ')).toMatch(/Affiliates/);
    expect(hrefs(container)).toContain('/auth/register?role=caregiver');
    expect(hrefs(container)).toContain('/auth/register?role=discharge_planner');
    const row = container.querySelector('[data-testid="how-it-works-cards"]')!;
    expect(row.getAttribute('data-cards')).toBe('4');
    expect(row.children.length).toBe(4);
  });
});
