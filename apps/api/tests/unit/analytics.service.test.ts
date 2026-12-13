import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataSource } from 'typeorm';
import { ExportFormat, OperationalReportType } from '@lrms/shared';

const repo = vi.hoisted(() => ({
  getOverviewKpis: vi.fn(),
  getAdmissionAnalytics: vi.fn(),
  getDeliveryAnalytics: vi.fn(),
  getNewbornAnalytics: vi.fn(),
  getBedUtilizationAnalytics: vi.fn(),
  getAlosAnalytics: vi.fn(),
  getStaffingAnalytics: vi.fn(),
  getClinicalAlertAnalytics: vi.fn(),
  getSystemHealth: vi.fn(),
}));
const exporter = vi.hoisted(() => ({ generateExport: vi.fn() }));
const range = vi.hoisted(() => ({ start: new Date(0), end: new Date(1) }));
const resolveDateRange = vi.hoisted(() => vi.fn(() => range));

vi.mock('../../src/modules/analytics/analytics.repository.js', () => ({
  AnalyticsRepository: vi.fn(function () {
    return repo;
  }),
}));
vi.mock('../../src/modules/analytics/report-export.service.js', () => ({
  ReportExportService: vi.fn(function () {
    return exporter;
  }),
}));
vi.mock('../../src/modules/analytics/analytics.date-range.js', () => ({ resolveDateRange }));

const { AnalyticsService } = await import('../../src/modules/analytics/analytics.service.js');

describe('AnalyticsService', () => {
  const service = new AnalyticsService({} as DataSource);
  const params = { preset: 'LAST_7_DAYS', wardId: 'ward-18' } as never;

  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['getOverview', 'getOverviewKpis'],
    ['getAdmissions', 'getAdmissionAnalytics'],
    ['getDeliveries', 'getDeliveryAnalytics'],
    ['getNewborns', 'getNewbornAnalytics'],
    ['getBeds', 'getBedUtilizationAnalytics'],
    ['getAlos', 'getAlosAnalytics'],
    ['getStaffing', 'getStaffingAnalytics'],
    ['getClinicalAlerts', 'getClinicalAlertAnalytics'],
  ] as const)('%s reads %s for the resolved date range and ward', async (method, repoMethod) => {
    repo[repoMethod].mockResolvedValue({ ok: method });
    await expect(service[method](params)).resolves.toEqual({ ok: method });
    expect(resolveDateRange).toHaveBeenCalledTimes(1);
    expect(repo[repoMethod]).toHaveBeenCalledWith(range, 'ward-18');
  });

  it('passes system health straight through', async () => {
    repo.getSystemHealth.mockResolvedValue({ database: 'up' });
    await expect(service.getSystemHealth()).resolves.toEqual({ database: 'up' });
  });

  it('lists every report type once, each with CSV and print formats', () => {
    const catalog = service.getReportsCatalog();
    const types = catalog.map((r) => r.type);
    expect(new Set(types).size).toBe(types.length);
    expect(types).toEqual(expect.arrayContaining(Object.values(OperationalReportType)));
    for (const report of catalog) {
      expect(report.availableFormats).toEqual([ExportFormat.CSV, ExportFormat.PRINT_PDF]);
      expect(report.name.length).toBeGreaterThan(0);
    }
  });

  it('exports a report for the requesting user and address', async () => {
    exporter.generateExport.mockResolvedValue({
      filename: 'r.csv',
      mimeType: 'text/csv',
      content: 'a',
    });
    const exportParams = {
      ...(params as object),
      reportType: OperationalReportType.BED_UTILIZATION,
      format: ExportFormat.CSV,
    } as never;
    await expect(service.exportReport(exportParams, 'admin-1', '10.0.0.5')).resolves.toMatchObject({
      filename: 'r.csv',
    });
    expect(exporter.generateExport).toHaveBeenCalledWith(
      OperationalReportType.BED_UTILIZATION,
      ExportFormat.CSV,
      range,
      'admin-1',
      'ward-18',
      '10.0.0.5',
    );
  });
});
