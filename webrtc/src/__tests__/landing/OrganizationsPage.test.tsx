/** /organizations lists the organizations this firm verified; the public nav links there instead of /lawyers. */

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import OrganizationsPage from '../../components/Organizations/OrganizationsPage';
import PublicNav from '../../components/Misc/PublicNav';
import api from '../../components/Utils/apiClient';

const mockedApi = api as unknown as { get: jest.Mock };

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiError: jest.fn(() => 'failed'),
}));

function Where() {
  return <div data-testid="path">{useLocation().pathname}</div>;
}

describe('organizations page', () => {
  it('shows the organizations this firm verified from the federation summary', async () => {
    mockedApi.get.mockResolvedValue({
      data: {
        host: { name: 'main-dev Law', url: null, picture: null, coord: null },
        orgs: [
          { coord: 'c', slug: 'main-dev', name: 'main-dev Law', url: 'https://main-org.com', picture: null, verified_by_count: 0, verified_by_us: true, is_self: true },
        ],
      },
    });

    render(
      <MemoryRouter>
        <OrganizationsPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Organizations' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Verified by main-dev Law' });
    expect(await within(list).findByText('main-dev Law')).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenCalledWith('/api/federation/summary');
  });

  it('nav links to /organizations', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<PublicNav />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByText('Browse Attorneys')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Organizations' }));
    expect(screen.getByTestId('path')).toHaveTextContent('/organizations');
  });
});
