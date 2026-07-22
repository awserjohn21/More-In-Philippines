import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import CHome from '../../components/Client/Home';
import api from '../../components/Utils/apiClient';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
  },
}));

const mockedApi = api as unknown as { get: jest.Mock };

describe('Client home dashboard', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockedApi.get.mockResolvedValue({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
  });

  it('fetches and displays the user display name', async () => {
    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith('/db_api/user');
    });

    expect(await screen.findByText('Hi, Alice')).toBeInTheDocument();
  });

  it('falls back to a truncated npub when display name is missing', async () => {
    mockedApi.get.mockResolvedValue({ data: { user: { npub: 'npub1clientlonglonglong' } } });

    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    expect(await screen.findByText('Hi, npub1cli')).toBeInTheDocument();
  });

  it('falls back to "User" when the display name request fails', async () => {
    mockedApi.get.mockRejectedValue(new Error('network failure'));

    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    expect(await screen.findByText('Hi, User')).toBeInTheDocument();
  });

  it('shows the full lawyer roster by default', async () => {
    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    const roster = await screen.findByTestId('lawyer-roster');
    expect(within(roster).getByText('Sarah Martinez')).toBeInTheDocument();
    expect(within(roster).getByText('James Chen')).toBeInTheDocument();
    expect(within(roster).getByText('Michelle Williams')).toBeInTheDocument();
    expect(within(roster).getByText('Robert Johnson')).toBeInTheDocument();
    expect(screen.getByText('4 available')).toBeInTheDocument();
  });

  it('filters the roster when a practice-area chip is selected', async () => {
    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    const roster = await screen.findByTestId('lawyer-roster');
    within(roster).getByText('Sarah Martinez');

    await userEvent.click(screen.getByRole('button', { name: 'Litigation' }));

    expect(await screen.findByText('1 available')).toBeInTheDocument();
    expect(within(roster).getByText('James Chen')).toBeInTheDocument();
    expect(within(roster).queryByText('Sarah Martinez')).not.toBeInTheDocument();
  });

  it('shows the upcoming consultation ribbon when a ready consultation exists', async () => {
    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    expect(await screen.findByText('Upcoming video conference')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join now' })).toBeInTheDocument();
  });
});
