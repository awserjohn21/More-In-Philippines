import { render, screen, fireEvent } from '@testing-library/react';
import ErrorBoundary from '../../components/ErrorHandling/ErrorBoundary';
import { recordBoundaryError } from '../../components/ErrorHandling/clientLogBuffer';
import { goHomeHard, reloadPage } from '../../components/ErrorHandling/pageNavigation';

jest.mock('../../components/ErrorHandling/clientLogBuffer', () => ({
  recordBoundaryError: jest.fn(),
}));

jest.mock('../../components/ErrorHandling/pageNavigation', () => ({
  reloadPage: jest.fn(),
  goHomeHard: jest.fn(),
}));

function Boom(): never {
  throw new Error('render failed');
}

describe('ErrorBoundary fallback', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('shows the mascot page and records the error', () => {
    render(<ErrorBoundary><Boom /></ErrorBoundary>);
    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument();
    expect(screen.getByText('Error 500')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /paper mascot/i })).toBeInTheDocument();
    expect(recordBoundaryError).toHaveBeenCalledTimes(1);
  });

  it('reloads and goes home with a hard navigation', () => {
    render(<ErrorBoundary><Boom /></ErrorBoundary>);
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reloadPage).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Go to home' }));
    expect(goHomeHard).toHaveBeenCalled();
  });

  it('renders children when nothing throws', () => {
    render(<ErrorBoundary><div>fine</div></ErrorBoundary>);
    expect(screen.getByText('fine')).toBeInTheDocument();
  });
});
