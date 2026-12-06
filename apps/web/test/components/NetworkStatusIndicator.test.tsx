import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NetworkStatusIndicator } from '../../src/components/status/NetworkStatusIndicator.js';

describe('NetworkStatusIndicator', () => {
  it.each([
    ['LIVE', 'Live'],
    ['RECONNECTING', 'Reconnecting'],
    ['OFFLINE', 'Offline'],
  ] as const)('shows %s as text, not colour alone', (state, text) => {
    render(<NetworkStatusIndicator state={state} />);
    expect(screen.getByRole('status')).toHaveTextContent(text);
  });
});
