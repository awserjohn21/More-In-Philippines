import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import PreviousAccountCard from '../../components/ProfileSettings/components/PreviousAccountCard';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => 'server said no'),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

const candidate = {
  npub: 'npub1old',
  name: 'Atty Old',
  verification_status: 'revoked',
  revoked_at: '2026-10-01T08:00:00Z',
};

function renderCard() {
  return render(
    <MemoryRouter initialEntries={['/profile']}>
      <Routes>
        <Route path="/profile" element={<PreviousAccountCard />} />
        <Route path="/admin" element={<div>login page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('PreviousAccountCard', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
  });

  it('renders nothing without a candidate', async () => {
    mockedApi.get.mockResolvedValue({ data: { candidate: null, eligible: false, reason_code: 'NO_PREVIOUS_ACCOUNT' } });
    const { container } = renderCard();
    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith('/api/lawyer/previous_account'));
    expect(container).toBeEmptyDOMElement();
  });

  it('says why when the previous account is not eligible', async () => {
    mockedApi.get.mockResolvedValue({ data: { candidate, eligible: false, reason_code: 'ACCOUNT_NOT_EMPTY' } });
    renderCard();
    expect(await screen.findByText(/already has activity/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Link previous account' })).not.toBeInTheDocument();
  });

  it('links after confirming, then signs out to the login page', async () => {
    mockedApi.get.mockResolvedValue({ data: { candidate, eligible: true, reason_code: null } });
    mockedApi.post.mockResolvedValue({ data: { status: 'linked', reauth_required: true } });
    renderCard();
    expect(await screen.findByText(/We found your previous account \(Atty Old, revoked on/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Link previous account' }));
    expect(screen.getByText(/old key stays\s+retired/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Link account' }));

    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(mockedApi.post).toHaveBeenCalledWith('/api/lawyer/previous_account/link', { old_npub: 'npub1old' });
    expect(mockedApi.post).toHaveBeenCalledWith('/api/logout', {}, { withCredentials: true });
  });

  it('shows the server error and stays put when linking fails', async () => {
    mockedApi.get.mockResolvedValue({ data: { candidate, eligible: true, reason_code: null } });
    mockedApi.post.mockRejectedValue(new Error('nope'));
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Link previous account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Link account' }));
    expect(await screen.findByText('server said no')).toBeInTheDocument();
  });
});
