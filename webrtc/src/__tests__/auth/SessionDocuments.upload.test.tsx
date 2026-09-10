import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import SessionDocuments from '../../components/Video/SessionDocuments';

// The Yjs provider opens a real WebSocket; the panel's own effects are not under test here.
jest.mock('../../components/Utils/yjsProvider', () => ({
  __esModule: true,
  createAuthedProvider: () => ({
    on: jest.fn(),
    off: jest.fn(),
    destroy: jest.fn(),
    disconnect: jest.fn(),
    awareness: {},
  }),
}));

jest.mock('../../components/Utils/sessionEvents', () => ({
  __esModule: true,
  logSessionEvent: jest.fn(),
}));

// jspdf is ESM-only and unparseable by Jest; pdfDocument is the only module that loads it,
// so stubbing that boundary keeps this suite off the whole graph.
jest.mock("../../components/Utils/pdfDocument", () => ({
	__esModule: true,
	createPdfDoc: () => ({}),
	pdfToBlob: () => new Blob(),
}));

function renderPanel(canAuthor: boolean) {
  return render(
    <MemoryRouter initialEntries={['/session/42']}>
      <Routes>
        <Route
          path="/session/:room"
          element={<SessionDocuments userName="Test" sessionEpoch={1} canAuthor={canAuthor} />}
        />
      </Routes>
    </MemoryRouter>
  );
}

describe('SessionDocuments upload affordance', () => {
  it('offers upload to a client, who cannot author documents', () => {
    // The client is `canAuthor={false}` — the flag that hides authoring. Upload is
    // deliberately outside it: bringing a file to the consultation is the point.
    renderPanel(false);

    expect(screen.getByText('Upload a file')).toBeInTheDocument();
    expect(screen.queryByText('Create a document')).not.toBeInTheDocument();
  });

  it('offers both to the lawyer', () => {
    renderPanel(true);

    expect(screen.getByText('Upload a file')).toBeInTheDocument();
    expect(screen.getByText('Create a document')).toBeInTheDocument();
  });

  it('accepts text-shaped files only, which is the documented limit', () => {
    // Bodies are Quill deltas in a CRDT synced to every participant, so a PDF or scan does
    // not fit this path — it belongs in the S3-compatible storage the app already uses for
    // sensitive documents. This asserts the limit rather than leaving it implicit.
    const { container } = renderPanel(false);

    const input = container.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    expect(input?.getAttribute('accept')).toBe('.txt,.md,.markdown,.html,.htm');
  });
});
