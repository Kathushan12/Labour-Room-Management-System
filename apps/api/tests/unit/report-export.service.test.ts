import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsDateRangePreset, ExportFormat, OperationalReportType } from '@lrms/shared';
import { resolveDateRange } from '../../src/modules/analytics/analytics.date-range.js';
import { ReportExportService } from '../../src/modules/analytics/report-export.service.js';
import { AnalyticsService } from '../../src/modules/analytics/analytics.service.js';
import type { AnalyticsRepository } from '../../src/modules/analytics/analytics.repository.js';
import type { DataSource } from 'typeorm';

const NOW = new Date('2026-12-06T08:00:00Z'); // 13:30 Sunday in Colombo

describe('resolveDateRange (Asia/Colombo days)', () => {
  it('today starts at Colombo midnight', () => {
    const { current, previous } = resolveDateRange(
      AnalyticsDateRangePreset.TODAY,
      undefined,
      undefined,
      NOW,
    );
    expect(current.startDate.toISOString()).toBe('2026-12-05T18:30:00.000Z');
    expect(current.endDate.toISOString()).toBe('2026-12-06T18:30:00.000Z');
    expect(previous.endDate).toEqual(current.startDate);
  });

  it('this week starts on Monday', () => {
    const { current } = resolveDateRange(
      AnalyticsDateRangePreset.THIS_WEEK,
      undefined,
      undefined,
      NOW,
    );
    expect(current.startDate.toISOString()).toBe('2026-11-29T18:30:00.000Z');
  });

  it('last month in January rolls back to December of the year before', () => {
    const { current } = resolveDateRange(
      AnalyticsDateRangePreset.LAST_MONTH,
      undefined,
      undefined,
      new Date('2027-01-15T06:00:00Z'),
    );
    expect(current.startDate.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(current.endDate.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });

  it('a picked custom range covers whole Colombo days, end day included', () => {
    const { current, previous } = resolveDateRange(
      AnalyticsDateRangePreset.CUSTOM,
      '2026-12-06',
      '2026-12-06',
      NOW,
    );
    expect(current.startDate.toISOString()).toBe('2026-12-05T18:30:00.000Z');
    expect(current.endDate.toISOString()).toBe('2026-12-06T18:30:00.000Z');
    expect(previous.startDate.toISOString()).toBe('2026-12-04T18:30:00.000Z');
  });

  it('full timestamps are used as given', () => {
    const { current } = resolveDateRange(
      AnalyticsDateRangePreset.CUSTOM,
      '2026-12-01T00:00:00Z',
      '2026-12-02T00:00:00Z',
      NOW,
    );
    expect(current.startDate.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(current.endDate.toISOString()).toBe('2026-12-02T00:00:00.000Z');
  });
});

describe('ReportExportService', () => {
  let auditSave: ReturnType<typeof vi.fn>;
  let repo: Record<string, ReturnType<typeof vi.fn>>;
  let service: ReportExportService;
  const range = resolveDateRange(AnalyticsDateRangePreset.TODAY, undefined, undefined, NOW);

  beforeEach(() => {
    auditSave = vi.fn(async (row: object) => row);
    const dataSource = {
      getRepository: () => ({ create: (row: object) => row, save: auditSave }),
    } as unknown as DataSource;
    repo = {
      getAdmissionAnalytics: vi.fn(async () => ({
        admissionsByCategory: [{ category: 'LABOUR', count: 3, percentage: 75 }],
        dailyTrends: [{ date: '2026-12-06', admissions: 3 }],
      })),
      getStaffingAnalytics: vi.fn(async () => ({
        doctorWorkload: [
          {
            staffName: '=HYPERLINK("http://x")',
            staffRegistrationId: 'SLMC 1234',
            activeAssignedAdmissions: 2,
            completedAssignedAdmissions: 5,
            scheduledShiftsCount: 4,
          },
        ],
        nurseWorkload: [
          {
            staffName: '<img src=x onerror=alert(1)>, RN',
            staffRegistrationId: null,
            activeAssignedAdmissions: 1,
            completedAssignedAdmissions: 0,
            scheduledShiftsCount: 3,
          },
        ],
      })),
    };
    service = new ReportExportService(dataSource, repo as unknown as AnalyticsRepository);
  });

  it('neutralises spreadsheet formulas but keeps negative numbers as numbers', () => {
    expect(service.sanitizeCsvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(service.sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(service.sanitizeCsvCell(-12.5)).toBe('-12.5');
    expect(service.sanitizeCsvCell('Ward 18, Kalubowila')).toBe('"Ward 18, Kalubowila"');
    expect(service.sanitizeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(service.sanitizeCsvCell(null)).toBe('');
  });

  it('builds a CSV with a BOM and Windows line endings', () => {
    const csv = service.buildCsv(['A', 'B'], [[1, 'x']]);
    expect(csv).toBe('﻿A,B\r\n1,x');
  });

  it('exports a CSV and records the export in the audit log', async () => {
    const result = await service.generateExport(
      OperationalReportType.ADMISSION_STATISTICS,
      ExportFormat.CSV,
      range,
      'admin-1',
      undefined,
      '10.0.0.2',
    );
    expect(result.filename).toBe('LRMS_ADMISSION_STATISTICS_2026-12-05.csv');
    expect(result.mimeType).toContain('text/csv');
    expect(result.content).toContain('LABOUR,3,75');
    expect(auditSave).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'REPORT_EXPORTED',
        userId: 'admin-1',
        ipAddress: '10.0.0.2',
      }),
    );
  });

  it('the print view escapes HTML and keeps cells with commas in one column', async () => {
    const result = await service.generateExport(
      OperationalReportType.STAFF_WORKLOAD,
      ExportFormat.PRINT_PDF,
      range,
      'admin-1',
    );
    expect(result.mimeType).toContain('text/html');
    expect(result.content).not.toContain('<img src=x');
    expect(result.content).toContain('&lt;img src=x onerror=alert(1)&gt;, RN</td>');
    expect(result.content).toContain('=HYPERLINK(&quot;http://x&quot;)</td>');
    expect(result.content).toMatch(/Generated At:<\/strong> \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}/);
  });

  it('still exports when the audit write fails', async () => {
    auditSave.mockRejectedValueOnce(new Error('db down'));
    await expect(
      service.generateExport(
        OperationalReportType.ADMISSION_STATISTICS,
        ExportFormat.CSV,
        range,
        'admin-1',
      ),
    ).resolves.toMatchObject({ filename: expect.stringContaining('.csv') });
  });
});

describe('AnalyticsService', () => {
  it('lists every report type once, each with CSV and print formats', () => {
    const service = new AnalyticsService({
      getRepository: vi.fn(),
    } as unknown as DataSource);
    const catalog = service.getReportsCatalog();
    const types = catalog.map((r) => r.type);
    expect(new Set(types).size).toBe(types.length);
    expect(types.sort()).toEqual(Object.values(OperationalReportType).sort());
    for (const report of catalog) {
      expect(report.availableFormats).toEqual([ExportFormat.CSV, ExportFormat.PRINT_PDF]);
    }
  });
});
