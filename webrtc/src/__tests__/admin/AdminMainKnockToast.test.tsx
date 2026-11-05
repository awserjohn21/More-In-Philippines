import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import AdminMain from '../../components/Admin/AdminMain';
import api from '../../components/Utils/apiClient';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Lawyer Alice' }),
  fetchMetadataMany: jest.fn().mockResolvedValue(new Map()),
  convertToHex: jest.fn((npub: string) => `hex-${npub}`),
}));

jest.mock('../../components/Video/JoinSessionPreview', () => ({
  __esModule: true,
  default: () => null,
  readAlwaysShowPreference: () => false,
}));

const mockedGet = (api as unknown as { get: jest.Mock }).get;
const mockedPost = (api as unknown as { post: jest.Mock }).post;

function mount(waiting: string[]) {
  mockedGet.mockImplementation((url: string) => {
    if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1lawyer', role: 'lawyer' } } });
    if (url === '/db_api/user_room') {
      return Promise.resolve({ data: { room_id: 1, room_name: 'npub1lawyer', active: true, user_count: 0 } });
    }
    return Promise.resolve({ data: [] });
  });
  mockedPost.mockResolvedValue({ data: { waiting: waiting.map((display_name) => ({ display_name })) } });
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<AdminMain />} />
        <Route path="/session/:id" element={<div>In the room</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AdminMain client-waiting notice', () => {
  beforeEach(() => {
    mockedGet.mockReset();
    mockedPost.mockReset();
  });

  it('names the client who is waiting and joins the room from the notice', async () => {
    mount(['Ana']);

    expect(await screen.findByText('Ana is waiting in your room')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Join room' }));

    expect(await screen.findByText('In the room')).toBeInTheDocument();
  });

  it('counts several waiting clients', async () => {
    mount(['Ana', 'Ben']);

    expect(await screen.findByText('2 clients are waiting in your room')).toBeInTheDocument();
  });

  it('shows nothing when no one is waiting', async () => {
    mount([]);

    await screen.findByText(/Room 1/);
    expect(screen.queryByText(/waiting in your room/)).not.toBeInTheDocument();
  });
});
