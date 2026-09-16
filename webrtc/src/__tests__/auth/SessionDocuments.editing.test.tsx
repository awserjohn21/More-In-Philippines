import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

const mockPost = jest.fn();
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn().mockResolvedValue({ data: [] }),
    post: (...args: unknown[]) => mockPost(...args),
  },
  extractApiError: () => 'error',
}));

jest.mock('../../components/Utils/AlertContext', () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn().mockResolvedValue(true),
}));

// jsdom ships no Blob.prototype.arrayBuffer, and the binary path reads the first 16 bytes to
// check the file's magic number against its extension. Without this the upload dies inside
// `handleBinaryUpload` — which does prove the routing, but stops short of the assertion.
if (!Blob.prototype.arrayBuffer) {
  Object.defineProperty(Blob.prototype, 'arrayBuffer', {
    configurable: true,
    value(this: Blob) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    },
  });
}

const ROOM = '42';
const EPOCH = 1;
const ROOM_DOC = `${ROOM}-${EPOCH}`;

function renderPanel(canAuthor: boolean) {
  const view = render(
    <MemoryRouter initialEntries={[`/session/${ROOM}`]}>
      <Routes>
        <Route
          path="/session/:room"
          element={<SessionDocuments userName="Test" sessionEpoch={EPOCH} canAuthor={canAuthor} />}
        />
      </Routes>
    </MemoryRouter>
  );
  act(() => { emitSync(ROOM_DOC); });
  return view;
}

afterEach(() => resetYjsProviderMock());

/**
 * Editing had no coverage at all: the existing suites prove documents *render* and which
 * buttons each lane gets, never that a body can be opened and changed. That gap is why "only
 * the title is editable" was plausible — `saveDraft` does only rewrite the title, because the
 * body is already live through the Yjs binding and needs no save.
 */
describe('SessionDocuments editing', () => {
  it('opens an existing document in the compose sheet, title and body together', async () => {
    const user = userEvent.setup();
    seedSessionDocs(ROOM_DOC, [{ id: 1, title: 'Engagement memo', author: 'Atty', kind: 'authored' }]);
    renderPanel(true);

    await waitFor(() => expect(screen.getByText('Engagement memo')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /edit/i }));

    // The title arrives in the sheet's field, so this is an edit of that document rather
    // than a new one that happens to open.
    expect(await screen.findByDisplayValue('Engagement memo')).toBeInTheDocument();
    // The body editor is mounted alongside it — the part "only titles are editable" denies.
    await waitFor(() =>
      expect(document.querySelector('.ql-editor')).not.toBeNull()
    );
  });

  it('gives the lawyer a writable body', async () => {
    const user = userEvent.setup();
    seedSessionDocs(ROOM_DOC, [{ id: 1, title: 'Engagement memo', author: 'Atty', kind: 'authored' }]);
    renderPanel(true);

    await waitFor(() => expect(screen.getByText('Engagement memo')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /edit/i }));

    const editor = await waitFor(() => {
      const el = document.querySelector('.ql-editor');
      if (!el) throw new Error('editor not mounted');
      return el as HTMLElement;
    });
    expect(editor.getAttribute('contenteditable')).toBe('true');
  });

  it('offers no Edit to a client — the button is gated on canAuthor', async () => {
    seedSessionDocs(ROOM_DOC, [{ id: 1, title: 'Engagement memo', author: 'Atty', kind: 'authored' }]);
    renderPanel(false);

    await waitFor(() => expect(screen.getByText('Engagement memo')).toBeInTheDocument());
    // Deliberate today, and the reason a client cannot edit even a text file they uploaded
    // themselves — the Yjs server's `participantMayWrite` would allow the `-updoc-` write.
    expect(screen.queryByRole('button', { name: /edit/i })).toBeNull();
  });

  it('offers no Edit for a stored binary — there is no CRDT body to open', async () => {
    seedSessionDocs(ROOM_DOC, [
      { id: 3, title: 'scan.pdf', author: 'Client', kind: 'file', sizeBytes: 2048, uploaderId: 9 },
    ]);
    renderPanel(true);

    await waitFor(() => expect(screen.getByText('scan.pdf')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /edit/i })).toBeNull();
  });
});


/**
 * The question people keep asking: a .docx is an editable document everywhere else, so why not
 * here. Because the text lane is `.txt .md .markdown .html .htm` — a .docx is bytes, stored
 * and served back as uploaded, with no CRDT body to open. This pins that, so the day someone
 * adds DOCX import the test says plainly what changed.
 */
describe('SessionDocuments — an uploaded .docx', () => {
  it('takes the binary lane, so it is stored rather than parsed into the editor', async () => {
    const user = userEvent.setup();
    mockPost.mockResolvedValue({
      data: {
        id: 77, uploader_user_id: 5, filename: 'contract.docx',
        mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size_bytes: 4096,
      },
    });
    renderPanel(true);

    // Magic bytes matter: the picker validates the signature, and a .docx is a ZIP (PK\x03\x04).
    const docx = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])], 'contract.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, docx);

    // The binary endpoint, not the CRDT: routed by extension before the file is ever read.
    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith(
        expect.stringContaining('/api/session_documents/'),
        expect.anything(),
        expect.anything(),
      )
    );
  });

  it('gets no Edit button once stored — there is no body to open', async () => {
    seedSessionDocs(ROOM_DOC, [
      { id: 77, title: 'contract.docx', author: 'Shared file', kind: 'file', sizeBytes: 4096, uploaderId: 5 },
    ]);
    renderPanel(true);

    await waitFor(() => expect(screen.getByText('contract.docx')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /edit/i })).toBeNull();
  });
});
