/**
 * The two document lanes render differently, which nothing could assert before
 * `src/test/yjsProviderMock.ts` existed — the old provider mock never fired `sync`, so the
 * list stayed empty in every test.
 */
import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import SessionDocuments from '../../components/Video/SessionDocuments';
import {
  createAuthedProvider,
  emitSync,
  seedSessionDocs,
  resetYjsProviderMock,
} from '../../test/yjsProviderMock';

jest.mock('../../components/Utils/yjsProvider', () => ({
  __esModule: true,
  createAuthedProvider: (room: string, doc: unknown) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createAuthedProvider(room, doc as any),
}));

jest.mock('../../components/Utils/sessionEvents', () => ({
  __esModule: true,
  logSessionEvent: jest.fn(),
}));

jest.mock('../../components/Utils/pdfDocument', () => ({
  __esModule: true,
  createPdfDoc: () => ({}),
  pdfToBlob: () => new Blob(),
}));

// The list effect fetches the DB-backed rows; no row is needed to prove lane rendering.
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue({ data: [] }), post: jest.fn() },
  extractApiError: () => 'error',
}));

const ROOM = '42';
const EPOCH = 1;
const ROOM_DOC = `${ROOM}-${EPOCH}`;

function renderPanel() {
  const view = render(
    <MemoryRouter initialEntries={[`/session/${ROOM}`]}>
      <Routes>
        <Route
          path="/session/:room"
          element={<SessionDocuments userName="Test" sessionEpoch={EPOCH} canAuthor />}
        />
      </Routes>
    </MemoryRouter>
  );
  act(() => { emitSync(ROOM_DOC); });
  return view;
}

afterEach(() => resetYjsProviderMock());

describe('SessionDocuments lanes', () => {
  it('renders a seeded document at all — the assertion that was impossible before', async () => {
    seedSessionDocs(ROOM_DOC, [{ id: 1, title: 'Engagement memo', author: 'Atty', kind: 'authored' }]);
    renderPanel();
    await waitFor(() => expect(screen.getByText('Engagement memo')).toBeInTheDocument());
  });

  it('gives a text upload the format menu and a Present button', async () => {
    seedSessionDocs(ROOM_DOC, [{ id: 2, title: 'Notes', author: 'Client', kind: 'upload' }]);
    renderPanel();
    await waitFor(() => expect(screen.getByText('Notes')).toBeInTheDocument());
    // A body-bearing row can be presented and converted.
    expect(screen.getByRole('button', { name: /present/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/download as/i)).toBeInTheDocument();
  });

  it('gives a stored binary a Present button too — the stage fetches the bytes', async () => {
    seedSessionDocs(ROOM_DOC, [
      { id: 3, title: 'contract.pdf', author: 'Shared file', kind: 'file', sizeBytes: 2048 },
    ]);
    renderPanel();
    await waitFor(() => expect(screen.getByText('contract.pdf')).toBeInTheDocument());
    // This previously asserted the opposite, on the grounds that a binary has no HTML to put
    // on the stage. True, and beside the point: it is now presented by reference, and each
    // viewer fetches the bytes — which the broadcast could never have carried anyway, since
    // the presence socket caps a frame at 64 KiB.
    expect(screen.getByRole('button', { name: /present/i })).toBeInTheDocument();
  });

  it('shows a file row its size, so the two lanes are distinguishable without a badge', async () => {
    seedSessionDocs(ROOM_DOC, [
      { id: 4, title: 'scan.pdf', author: 'Shared file', kind: 'file', sizeBytes: 2048 },
    ]);
    renderPanel();
    await waitFor(() => expect(screen.getByText(/2\.0 KB/)).toBeInTheDocument());
  });

  it('keeps authored and file ids apart, so a collision cannot drop a document', async () => {
    // Both id 5: authored ids are Date.now(), file ids are DB identities. A bare-id merge
    // would render one row; the composite key must render two.
    seedSessionDocs(ROOM_DOC, [
      { id: 5, title: 'Authored five', author: 'Atty', kind: 'authored' },
      { id: 5, title: 'file-five.pdf', author: 'Shared file', kind: 'file', sizeBytes: 1024 },
    ]);
    renderPanel();
    await waitFor(() => expect(screen.getByText('Authored five')).toBeInTheDocument());
    expect(screen.getByText('file-five.pdf')).toBeInTheDocument();
  });
});
