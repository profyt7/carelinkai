/**
 * @jest-environment jsdom
 *
 * /availability/ping reply UI:
 *  - a link carrying a NUMBER is submitted on load (one tap);
 *  - a STOP link is NOT submitted on load: opting out takes a tap on the
 *    confirm button, so software that opens every link cannot unsubscribe a home;
 *  - "No, keep them" leaves the contact subscribed and shows the number form.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PingReplyClient from '@/app/availability/ping/PingReplyClient';

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  (global as unknown as { fetch: unknown }).fetch = fetchMock;
});

const ok = (body: unknown) => ({ json: async () => body });
const sentBodies = () => fetchMock.mock.calls.map((c) => JSON.parse((c[1] as { body: string }).body));

describe('PingReplyClient', () => {
  it('submits a number carried by the link as soon as the page loads', async () => {
    fetchMock.mockResolvedValue(ok({ ok: true, kind: 'count', count: 3, facilityName: 'Maple Grove' }));
    render(<PingReplyClient token="tok" facilityName="Maple Grove" initialReply="3" />);
    await waitFor(() => expect(screen.getByTestId('ping-result').getAttribute('data-kind')).toBe('count'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/availability/ping');
    expect(sentBodies()).toEqual([{ token: 'tok', reply: '3' }]);
  });

  it.each(['STOP', 'stop', 'Stop.', 'unsubscribe', 'opt out'])('does not submit %p on load; it asks first', async (reply) => {
    render(<PingReplyClient token="tok" facilityName="Maple Grove" initialReply={reply} />);
    await act(async () => { await Promise.resolve(); });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ping-stop-confirm-view')).not.toBeNull();
    expect(screen.queryByTestId('ping-result')).toBeNull();
  });

  it.each(['3 beds', '-1', 'maybe', '1234'])('does not submit %p on load; it shows the number form', async (reply) => {
    render(<PingReplyClient token="tok" facilityName="Maple Grove" initialReply={reply} />);
    await act(async () => { await Promise.resolve(); });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ping-form')).not.toBeNull();
    expect(screen.queryByTestId('ping-stop-confirm-view')).toBeNull();
  });

  it('opts out only after the confirm button is tapped', async () => {
    fetchMock.mockResolvedValue(ok({ ok: true, kind: 'stop', facilityName: 'Maple Grove' }));
    render(<PingReplyClient token="tok" facilityName="Maple Grove" initialReply="STOP" />);
    await waitFor(() => expect((screen.getByTestId('ping-stop-confirm') as HTMLButtonElement).disabled).toBe(false));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ping-stop-confirm'));
    await waitFor(() => expect(screen.getByTestId('ping-result').getAttribute('data-kind')).toBe('stop'));
    expect(sentBodies()).toEqual([{ token: 'tok', reply: 'STOP' }]);
  });

  it('"No, keep them" sends nothing and shows the number form', async () => {
    render(<PingReplyClient token="tok" facilityName="Maple Grove" initialReply="STOP" />);
    fireEvent.click(screen.getByTestId('ping-stop-cancel'));
    expect(screen.queryByTestId('ping-form')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the stop link under the number buttons asks first too', async () => {
    fetchMock.mockResolvedValue(ok({ ok: true, kind: 'stop', facilityName: 'Maple Grove' }));
    render(<PingReplyClient token="tok" facilityName="Maple Grove" initialReply={null} />);
    await waitFor(() => expect((screen.getByTestId('ping-stop') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('ping-stop'));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ping-stop-confirm'));
    await waitFor(() => expect(screen.getByTestId('ping-result').getAttribute('data-kind')).toBe('stop'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
