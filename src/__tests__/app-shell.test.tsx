import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from '../App';

describe('Grist Nimi Native Shell UI', () => {
  it('mounts the real upstream Grist Core workspace iframe immediately without a sign-in wall', async () => {
    render(
      <App
        loadRuntimeInfo={async () => ({
          ok: true,
          serverUrl: 'http://127.0.0.1:18499/login?next=/',
          origin: 'http://127.0.0.1:18499',
          port: 18499,
          dataDir: 'C:/tmp/grist-data',
          sandboxFlavor: 'pyodide',
        })}
      />,
    );

    const iframe = await waitFor(() =>
      screen.getByTitle('Grist Core Relational Spreadsheet Workspace'),
    );
    expect(iframe).toHaveAttribute('src', 'http://127.0.0.1:18499/login?next=/');

    fireEvent.click(screen.getByRole('button', { name: /AI Formula Copilot/i }));
    expect(screen.getByLabelText('Grist AI Formula Copilot Drawer')).toBeInTheDocument();
  });
});
