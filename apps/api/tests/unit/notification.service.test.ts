import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FindOperator, type DataSource } from 'typeorm';
import { NotificationPriority, NotificationType, UserRole } from '@lrms/shared';
import { Notification, NotificationDeliveryAttempt } from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));

import { NotificationService } from '../../src/modules/realtime/notification.service.js';

const nurse = { id: 'nurse-1', role: UserRole.NURSE_STAFF } as unknown as RequestUser;
const other = { id: 'nurse-9', role: UserRole.NURSE_STAFF } as unknown as RequestUser;

function notification(id: string, minutesAgo: number, readAt: Date | null = null) {
  return Object.assign(new Notification(), {
    id,
    recipientUserId: 'nurse-1',
    outboxEventId: null,
    notificationType: NotificationType.CARE_PLAN_APPROVED,
    priority: NotificationPriority.ROUTINE,
    title: 'Care plan approved',
    safeMessage: 'Care plan approved and active',
    resourceType: 'ClinicalCarePlan',
    resourceId: 'plan-1',
    admissionId: 'adm-1',
    readAt,
    expiresAt: null,
    createdAt: new Date(Date.UTC(2026, 11, 6, 3, 0) - minutesAgo * 60000),
  });
}

let rows: Notification[];
let countWhere: Record<string, unknown> | undefined;
let andWheres: string[];
let take: number | undefined;
let rawCounts: { priority: string; count: string }[];
let saved: object[];

function makeDataSource(): DataSource {
  const repo = (target: unknown) => {
    if (target === NotificationDeliveryAttempt || target === Notification) {
      return {
        create: (data: object) =>
          Object.assign(
            target === Notification ? new Notification() : new NotificationDeliveryAttempt(),
            data,
          ),
        save: async (row: { id?: string }) => {
          row.id ??= `gen-${saved.length + 1}`;
          saved.push(row);
          return row;
        },
        findOne: async ({ where }: { where: { id: string } }) =>
          rows.find((r) => r.id === where.id) ?? null,
        count: async ({ where }: { where: Record<string, unknown> }) => {
          countWhere = where;
          return rows.filter((r) => r.readAt === null).length;
        },
        createQueryBuilder: () => {
          const qb = {
            where: () => qb,
            andWhere: (sql: string) => {
              andWheres.push(sql);
              return qb;
            },
            orderBy: () => qb,
            take: (n: number) => {
              take = n;
              return qb;
            },
            getMany: async () => rows.slice(0, take),
            select: () => qb,
            addSelect: () => qb,
            groupBy: () => qb,
            getRawMany: async () => rawCounts,
            update: () => qb,
            set: () => qb,
            execute: async () => ({ affected: 2 }),
          };
          return qb;
        },
      };
    }
    throw new Error('unexpected repository');
  };
  return { getRepository: repo, manager: { getRepository: repo } } as unknown as DataSource;
}

let service: NotificationService;

beforeEach(() => {
  rows = [notification('n1', 1), notification('n2', 5, new Date()), notification('n3', 10)];
  countWhere = undefined;
  andWheres = [];
  take = undefined;
  rawCounts = [];
  saved = [];
  service = new NotificationService(makeDataSource());
});

describe('getNotifications', () => {
  it('counts only unread notifications', async () => {
    const result = await service.getNotifications(nurse, {});
    expect(countWhere?.readAt).toBeInstanceOf(FindOperator);
    expect((countWhere?.readAt as FindOperator<unknown>).type).toBe('isNull');
    expect(result.unreadCount).toBe(2);
  });

  it('pages with a cursor and caps the page size at 100', async () => {
    const page = await service.getNotifications(nurse, { limit: 2 });
    expect(page.items.map((n) => n.id)).toEqual(['n1', 'n2']);
    expect(page.nextCursor).toBe('n2');

    await service.getNotifications(nurse, { limit: 500, cursor: 'n2', unreadOnly: true });
    expect(take).toBe(101);
    expect(andWheres).toEqual(['n.readAt IS NULL', 'n.createdAt < :cursorTime']);
  });

  it('returns times as UTC ISO strings', async () => {
    const page = await service.getNotifications(nurse, {});
    expect(page.items[0].createdAt).toBe('2026-12-06T02:59:00.000Z');
    expect(page.items[1].readAt).toMatch(/Z$/);
  });
});

describe('getUnreadCount', () => {
  it('splits unread into emergency and urgent', async () => {
    rawCounts = [
      { priority: NotificationPriority.EMERGENCY, count: '2' },
      { priority: NotificationPriority.URGENT, count: '3' },
      { priority: NotificationPriority.ROUTINE, count: '4' },
    ];
    expect(await service.getUnreadCount(nurse)).toEqual({
      unreadCount: 9,
      emergencyCount: 2,
      urgentCount: 3,
    });
  });
});

describe('reading notifications', () => {
  it("never shows or marks another user's notification", async () => {
    await expect(service.getNotificationById(other, 'n1')).rejects.toMatchObject({
      code: 'NOTIFICATION_ACCESS_DENIED',
    });
    await expect(service.markAsRead(other, 'n1')).rejects.toMatchObject({
      code: 'NOTIFICATION_ACCESS_DENIED',
    });
    expect(rows[0].readAt).toBeNull();
    await expect(service.markAsRead(nurse, 'missing')).rejects.toMatchObject({
      code: 'NOTIFICATION_NOT_FOUND',
    });
  });

  it('marking read sets the time once', async () => {
    const first = await service.markAsRead(nurse, 'n1');
    expect(first.readAt).not.toBeNull();
    const again = await service.markAsRead(nurse, 'n1');
    expect(again.readAt).toBe(first.readAt);
    expect(saved).toHaveLength(1);
  });

  it('mark all as read reports how many changed', async () => {
    expect(await service.markAllAsRead(nurse)).toEqual({ count: 2 });
  });
});

describe('createNotification', () => {
  it('stores the notification and a dispatched delivery attempt', async () => {
    const created = await service.createNotification({
      recipientUserId: 'doc-1',
      notificationType: NotificationType.SURGICAL_REVIEW_REQUESTED,
      priority: NotificationPriority.URGENT,
      title: 'Surgical review requested',
      safeMessage: 'Review requested for ADM-2026-0042',
      resourceType: 'SurgicalReview',
      resourceId: 'sr-1',
    });
    expect(created).toMatchObject({ admissionId: null, readAt: null, outboxEventId: null });
    expect(saved[1]).toMatchObject({
      notificationId: created.id,
      deliveryChannel: 'SOCKET_IO',
      status: 'DISPATCHED',
    });
  });
});
