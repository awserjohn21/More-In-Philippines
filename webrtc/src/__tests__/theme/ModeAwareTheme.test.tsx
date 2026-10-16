import { render, screen } from '@testing-library/react';
import { useTheme } from '@mui/material/styles';
import ModeAwareTheme from '../../components/Routes/ModeAwareTheme';
import { useThemeState } from '../../components/States/ThemeState';
import { useTokenState } from '../../components/States/AuthStates';

function Mode() {
  return <div data-testid="mode">{useTheme().palette.mode}</div>;
}

const renderMode = () => render(<ModeAwareTheme><Mode /></ModeAwareTheme>);

describe('ModeAwareTheme', () => {
  afterEach(() => {
    useThemeState.setState({ mode: 'light' });
    useTokenState.setState({ accessToken: null });
  });

  it('follows the dark choice for a signed-in user', () => {
    useThemeState.setState({ mode: 'dark' });
    useTokenState.setState({ accessToken: 'token' });
    renderMode();
    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
  });

  it('stays light when nobody is signed in, whatever the stored choice', () => {
    useThemeState.setState({ mode: 'dark' });
    useTokenState.setState({ accessToken: null });
    renderMode();
    expect(screen.getByTestId('mode')).toHaveTextContent('light');
  });

  it('stays light for a signed-in user who chose light', () => {
    useThemeState.setState({ mode: 'light' });
    useTokenState.setState({ accessToken: 'token' });
    renderMode();
    expect(screen.getByTestId('mode')).toHaveTextContent('light');
  });
});
