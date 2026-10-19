import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import api from '../../components/Utils/apiClient';
import ErrorBoundary from '../../components/ErrorHandling/ErrorBoundary';
import BugTestingPage from '../../components/BugTesting/BugTestingPage';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { post: jest.fn() },
  extractApiError: (err: { message?: string }) => err?.message ?? 'unexpected',
  extractApiErrorCode: (err: { code?: string }) => err?.code,
}));
const mockedPost = (api as unknown as { post: jest.Mock }).post;

describe('BugTestingPage', () => {
  beforeEach(() => mockedPost.mockReset());

  it('crashing the page lands on the error boundary fallback', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <BugTestingPage />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: /crash this page/i }));
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });

  it('the server button calls the Host-only endpoint and shows the returned code', async () => {
    mockedPost.mockRejectedValue({ message: 'Internal server error', code: 'INTERNAL_ERROR' });
    render(
      <ErrorBoundary>
        <BugTestingPage />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: /trigger a server error/i }));
    await waitFor(() => expect(screen.getByText(/INTERNAL_ERROR/)).toBeInTheDocument());
    expect(mockedPost).toHaveBeenCalledWith('/api/superadmin/bug-testing/server-error');
    expect(screen.getByText(/\[bug\]/)).toBeInTheDocument();
  });
});
