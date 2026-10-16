import { render, screen } from '@testing-library/react';
import StatusPage from '../../components/Misc/StatusPage';

describe('StatusPage', () => {
  it('shows the code, title, body, actions and an accessible mascot', () => {
    render(
      <StatusPage
        code={404}
        face="notFound"
        title="Page not found"
        body="It moved."
        actions={<button type="button">Go to home</button>}
      />,
    );
    expect(screen.getByText('Error 404')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByText('It moved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to home' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /paper mascot/i })).toBeInTheDocument();
  });

  it.each(['notFound', 'crashed', 'forbidden', 'offline'] as const)('draws the %s mascot', (face) => {
    render(<StatusPage code={500} face={face} title="t" body="b" />);
    expect(screen.getByRole('img', { name: /paper mascot/i })).toBeInTheDocument();
  });
});
