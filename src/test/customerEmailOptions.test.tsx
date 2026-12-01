import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const { upsert } = vi.hoisted(() => ({ upsert: vi.fn(async () => ({ error: null })) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { value: { engineer_dispatched: true, certificate_issued: true } } }) }) }), upsert }) } }));
import CustomerStatusEmailSettings from '@/components/CustomerStatusEmailSettings';
afterEach(() => { cleanup(); upsert.mockClear(); });
describe('inactive saved customer email preferences', () => {
  it.each(['engineer dispatched', 'certificate issued'])('cannot change the saved %s preference', async label => {
    render(<CustomerStatusEmailSettings />);
    const control = screen.getByRole('switch', { name: new RegExp(label) });
    await waitFor(() => expect(control).toBeChecked());
    expect(control).toBeDisabled();
    fireEvent.click(control);
    expect(upsert).not.toHaveBeenCalled();
    expect(control).toBeChecked();
  });
  it('changing an active option preserves both inactive saved values', async () => {
    render(<CustomerStatusEmailSettings />);
    const control = screen.getByRole('switch', { name: /completion email/ });
    await waitFor(() => expect(control).toBeEnabled());
    fireEvent.click(control);
    expect(upsert).toHaveBeenCalledWith({ key: 'customer_status_emails', value: { engineer_dispatched: true, certificate_issued: true, job_completed: true } }, { onConflict: 'org_id,key' });
  });
});
