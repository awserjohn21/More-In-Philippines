import { render, screen, fireEvent, act } from '@testing-library/react';
import ServerUnavailable from '../../components/Misc/ServerUnavailable';
import { useServerStatusState } from '../../components/States/ServerStatusState';
import { ThemeProvider } from '@mui/material';
import { darkTheme } from '../../theme';
import api from '../../components/Utils/apiClient';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));
const mockedGet = (api as unknown as { get: jest.Mock }).get;

describe('ServerUnavailable', () => {
  beforeEach(() => {
    mockedGet.mockReset();
    useServerStatusState.setState({ unavailable: false });
  });

  it('renders nothing while the server answers', () => {
    const { container } = render(<ServerUnavailable />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the 503 page once the server stops answering', () => {
    render(<ServerUnavailable />);
    act(() => useServerStatusState.getState().setUnavailable(true));
    expect(screen.getByRole('heading', { name: "Can't reach the server" })).toBeInTheDocument();
    expect(screen.getByText('Error 503')).toBeInTheDocument();
  });

  it('stays up when Try again still fails', async () => {
    mockedGet.mockRejectedValue(new Error('down'));
    useServerStatusState.setState({ unavailable: true });
    render(<ServerUnavailable />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(screen.getByRole('heading', { name: "Can't reach the server" })).toBeInTheDocument();
  });

  it('clears once Try again succeeds', async () => {
    mockedGet.mockImplementation(async () => {
      useServerStatusState.getState().setUnavailable(false);
      return { data: {} };
    });
    useServerStatusState.setState({ unavailable: true });
    render(<ServerUnavailable />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(screen.queryByText('Error 503')).not.toBeInTheDocument();
  });

  it('sets its own text colour so a dark theme never inherits the page\'s light-mode ink', () => {
    useServerStatusState.setState({ unavailable: true });
    render(<ThemeProvider theme={darkTheme}><ServerUnavailable /></ThemeProvider>);
    expect(getComputedStyle(screen.getByRole('alert')).color).toBe('rgb(242, 236, 228)');
  });
});
