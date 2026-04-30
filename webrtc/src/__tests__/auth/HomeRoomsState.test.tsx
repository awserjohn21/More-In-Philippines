 import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import CHome from '../../components/Client/Home';
import api from '../../components/Utils/apiClient';
import { generateRooms } from '../../components/Utils/RoomUtils';

const mockNavigate = jest.fn();
const mockSetRelays = jest.fn();
const mockSetServers = jest.fn();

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

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchRelays: jest.fn().mockResolvedValue([]),
  fetchServers: jest.fn().mockResolvedValue([]),
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Alice' }),
  convertToHex: jest.fn().mockReturnValue('pubkey-hex'),
}));

jest.mock('../../components/Utils/RoomUtils', () => ({
  generateRooms: jest.fn(),
}));

jest.mock('../../components/States/NostrStates', () => ({
  useNostrState: {
    getState: () => ({
      setRelays: mockSetRelays,
      setServers: mockSetServers,
    }),
  },
}));

const mockedApi = api as unknown as { get: jest.Mock };
const mockedGenerateRooms = generateRooms as unknown as jest.Mock;

describe('Client home room states', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockSetRelays.mockReset();
    mockSetServers.mockReset();
    mockedGenerateRooms.mockReset();
    mockedApi.get.mockResolvedValue({ data: { user: { npub: 'npub1client' } } });
  });

  it('shows loading state before rooms resolve', async () => {
    let resolveRooms: (() => void) | undefined;
    mockedGenerateRooms.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveRooms = resolve;
        })
    );

    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    expect(screen.getByText('Loading rooms...')).toBeInTheDocument();

    await waitFor(() => {
      expect(mockedGenerateRooms).toHaveBeenCalled();
    });

    resolveRooms?.();

    await waitFor(() => {
      expect(screen.queryByText('Loading rooms...')).not.toBeInTheDocument();
    });
  });

  it('shows empty state when no rooms are returned', async () => {
    mockedGenerateRooms.mockImplementation(async (setRooms: (rooms: any[]) => void) => {
      setRooms([]);
    });

    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    expect(await screen.findByText('No rooms available yet')).toBeInTheDocument();
  });

  it('shows error state and allows retry when room loading fails', async () => {
    mockedGenerateRooms.mockRejectedValueOnce(new Error('rooms failure'));
    mockedGenerateRooms.mockImplementationOnce(async (setRooms: (rooms: any[]) => void) => {
      setRooms([
        {
          id: 'room-1',
          roomName: 'room-1',
          host: 'Alice',
          isActive: true,
          userCount: 1,
        },
      ]);
    });

    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    expect(await screen.findByText('We could not load rooms right now. Please try again.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Room: room-1')).toBeInTheDocument();
  });
});
