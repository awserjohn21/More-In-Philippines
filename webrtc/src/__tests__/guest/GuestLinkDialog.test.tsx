import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import GuestLinkDialog from '../../components/Admin/GuestLinkDialog';
import api from '../../components/Utils/apiClient';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock; delete: jest.Mock };

describe('GuestLinkDialog', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.delete.mockReset();
    mockedApi.get.mockResolvedValue({ data: { links: [] } });
  });

  it('makes a link with the chosen lifetime and shows the full address to copy', async () => {
    mockedApi.post.mockResolvedValue({
      data: { id: 5, token: 'TOK', path: '/join/TOK', expires_at: '2026-11-06T09:00:00Z' },
    });
    const writeText = jest.fn();
    Object.assign(navigator, { clipboard: { writeText } });
    render(<GuestLinkDialog open onClose={() => {}} />);

    await userEvent.click(screen.getByRole('radio', { name: '1 hour' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create link' }));

    expect(mockedApi.post).toHaveBeenCalledWith('/api/guest_links', { expires_in_hours: 1 });
    const link = `${window.location.origin}/join/TOK`;
    expect(await screen.findByDisplayValue(link)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(link);
    expect(screen.getByText(/one person/i)).toBeInTheDocument();
  });

  it('defaults to 24 hours', async () => {
    mockedApi.post.mockResolvedValue({ data: { id: 5, token: 'T', path: '/join/T', expires_at: '2026-11-06T09:00:00Z' } });
    render(<GuestLinkDialog open onClose={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(mockedApi.post).toHaveBeenCalledWith('/api/guest_links', { expires_in_hours: 24 });
  });

  it('lists open links and cancels one', async () => {
    mockedApi.get.mockResolvedValue({
      data: { links: [{ id: 9, created_at: '2026-11-05T08:00:00Z', expires_at: '2026-11-06T08:00:00Z', status: 'unused' }] },
    });
    mockedApi.delete.mockResolvedValue({});
    render(<GuestLinkDialog open onClose={() => {}} />);

    const row = (await screen.findByText('Not used yet')).closest('li') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Cancel link' }));

    expect(mockedApi.delete).toHaveBeenCalledWith('/api/guest_links/9');
  });
});
