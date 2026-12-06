import { describe, expect, it } from 'vitest';
import {
  AlertReceiptState,
  AlertSeverity,
  EscalationPriority,
  EscalationStatus,
  type EscalationFeedItemDto,
} from '@lrms/shared';
import {
  categoryLabel,
  isPendingAlert,
  isTimedOutAlert,
  receiptStateOf,
  severityOf,
} from '../../src/features/alerts/alert-feed.js';

function item(overrides: Partial<EscalationFeedItemDto>): EscalationFeedItemDto {
  return {
    status: EscalationStatus.OPEN,
    acknowledgedAt: null,
    timedOutAt: null,
    priority: EscalationPriority.URGENT,
    alertState: AlertReceiptState.DELIVERED,
    ...overrides,
  } as EscalationFeedItemDto;
}

describe('alert feed', () => {
  it('an open, unacknowledged alert is pending', () => {
    expect(isPendingAlert(item({}))).toBe(true);
    expect(isPendingAlert(item({ acknowledgedAt: '2026-12-06T03:00:00Z' }))).toBe(false);
    expect(isPendingAlert(item({ status: EscalationStatus.RESOLVED }))).toBe(false);
  });

  it('a timed-out alert stays flagged until someone acknowledges it', () => {
    const timedOut = item({ timedOutAt: '2026-12-06T03:02:00Z' });
    expect(isTimedOutAlert(timedOut)).toBe(true);
    expect(isTimedOutAlert({ ...timedOut, acknowledgedAt: '2026-12-06T03:03:00Z' })).toBe(false);
  });

  it('maps priority to severity, defaulting to routine', () => {
    expect(severityOf(item({ priority: EscalationPriority.EMERGENCY }))).toBe(
      AlertSeverity.EMERGENCY,
    );
    expect(severityOf(item({ priority: EscalationPriority.URGENT }))).toBe(AlertSeverity.URGENT);
    expect(severityOf(item({ priority: EscalationPriority.ROUTINE }))).toBe(AlertSeverity.ROUTINE);
  });

  it('shows the receipt state and a readable category', () => {
    expect(receiptStateOf(item({ alertState: AlertReceiptState.ACKNOWLEDGED }))).toBe(
      AlertReceiptState.ACKNOWLEDGED,
    );
    expect(categoryLabel('FETAL_DISTRESS')).toBe('FETAL DISTRESS');
  });
});
