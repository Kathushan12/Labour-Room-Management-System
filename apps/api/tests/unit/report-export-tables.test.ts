import { describe, expect, it, vi } from 'vitest';
import { AnalyticsDateRangePreset, ExportFormat, OperationalReportType } from '@lrms/shared';
import type { DataSource } from 'typeorm';
import { resolveDateRange } from '../../src/modules/analytics/analytics.date-range.js';
import { ReportExportService } from '../../src/modules/analytics/report-export.service.js';
import type { AnalyticsRepository } from '../../src/modules/analytics/analytics.repository.js';

const range = resolveDateRange(
  AnalyticsDateRangePreset.TODAY,
  undefined,
  undefined,
  new Date('2026-12-06T08:00:00Z'),
);

const kpi = (currentValue: number, previousValue: number, percentageChange: number | null) => ({
  currentValue,
  previousValue,
  percentageChange,
});

function fullRepo(empty = false) {
  return {
    getOverviewKpis: vi.fn(async () => ({
      totalAdmissions: kpi(12, 10, empty ? null : 20),
      currentActiveAdmissions: 7,
      totalDeliveries: kpi(5, 4, empty ? null : 25),
      totalNewborns: kpi(6, 4, empty ? null : 50),
      totalFunctioningBeds: 20,
      currentlyOccupiedBeds: 9,
      availableBeds: 8,
      cleaningBeds: 3,
      currentOccupancyRate: empty ? null : 45,
      timeWeightedOccupancyRate: empty ? null : 41.5,
      averageBedCleaningTurnaroundMins: empty ? null : 22,
      maternalAlosDays: empty ? null : 2.4,
      newbornAlosDays: empty ? null : 2.1,
      alertProofOfReceiptLatencySeconds: empty ? null : 14,
    })),
    getDeliveryAnalytics: vi.fn(async () => ({
      deliveriesByMode: [{ mode: 'NORMAL_VAGINAL', count: 4, percentage: 80 }],
      totalDeliveries: 5,
      multipleBirthDeliveriesCount: 1,
      multipleBirthRatioPercentage: 20,
      averageBloodLossMl: empty ? null : 310,
    })),
    getNewbornAnalytics: vi.fn(async () => ({
      outcomeDistribution: [{ outcome: 'LIVE_BIRTH', count: 6, percentage: 100 }],
      sexDistribution: [{ sex: 'FEMALE', count: 4, percentage: 66.7 }],
      weightBrackets: [{ bracket: '2500-3999 g', count: 5, percentage: 83.3 }],
    })),
    getBedUtilizationAnalytics: vi.fn(async () => ({
      bedUtilizationList: [
        {
          bedNumber: 'B-01',
          isActive: true,
          currentStatus: 'OCCUPIED',
          totalAllocationsInPeriod: 2,
          occupiedHours: 11,
          occupancyPercentage: 45.8,
        },
        {
          bedNumber: 'B-02',
          isActive: false,
          currentStatus: 'MAINTENANCE',
          totalAllocationsInPeriod: 0,
          occupiedHours: 0,
          occupancyPercentage: 0,
        },
      ],
    })),
    getAlosAnalytics: vi.fn(async () => ({
      completedMaternalAdmissionsCount: 4,
      maternalAlosDays: empty ? null : 2.4,
      maternalMedianLosDays: empty ? null : 2,
      completedNewbornStaysCount: 3,
      newbornAlosDays: empty ? null : 2.1,
      newbornMedianLosDays: empty ? null : 2,
      ongoingMaternalStaysCount: 7,
      ongoingMaternalAvgDays: empty ? null : 1.2,
      ongoingNewbornStaysCount: 5,
      maternalAlosByCategory: [{ category: 'LABOUR', count: 4, alosDays: empty ? null : 2.4 }],
    })),
    getClinicalAlertAnalytics: vi.fn(async () => ({
      totalEmergencyAlerts: 2,
      totalClinicalEscalations: 6,
      acknowledgedAlertsCount: 7,
      averageAcknowledgementLatencySeconds: empty ? null : 48,
      medianAcknowledgementLatencySeconds: empty ? null : 40,
      slaUnder3MinutesPercentage: empty ? null : 87.5,
      alertReceipts: {
        totalAlerts: 6,
        deliveredCount: 6,
        averageSecondsToDelivered: empty ? null : 2,
        acknowledgedCount: 5,
        averageSecondsToAcknowledged: empty ? null : 41,
        timedOutCount: 1,
        alerts: [
          {
            escalationReferenceId: 'ESC-0001',
            admissionReferenceId: 'ADM-0001',
            reason: empty ? null : 'Fetal heart rate below 110',
            dispatchedAt: '2026-12-06T04:00:00Z',
            deliveredAt: '2026-12-06T04:00:02Z',
            acknowledgedAt: empty ? null : '2026-12-06T04:00:41Z',
            timedOutAt: null,
            secondsToDelivered: 2,
            secondsToAcknowledged: empty ? null : 41,
          },
        ],
      },
    })),
  };
}

function exporter(empty = false) {
  const dataSource = {
    getRepository: () => ({ create: (row: object) => row, save: vi.fn() }),
  } as unknown as DataSource;
  return new ReportExportService(dataSource, fullRepo(empty) as unknown as AnalyticsRepository);
}

async function csvLines(reportType: OperationalReportType, empty = false) {
  const { content } = await exporter(empty).generateExport(
    reportType,
    ExportFormat.CSV,
    range,
    'admin-1',
  );
  return content.replace('﻿', '').split('\r\n');
}

describe('Report export tables', () => {
  it.each([
    OperationalReportType.DAILY_OPERATIONAL_SUMMARY,
    OperationalReportType.WEEKLY_OPERATIONAL_REPORT,
    OperationalReportType.MONTHLY_HOSPITAL_REPORT,
  ])('builds the %s summary from the overview figures', async (reportType) => {
    const lines = await csvLines(reportType);

    expect(lines[0]).toBe(
      'Metric Category,Metric Indicator,Current Value,Previous Period Value,Percentage Change,Unit',
    );
    expect(lines).toContain('Admissions,Total Patient Admissions,12,10,20,Patients');
    expect(lines).toContain('Emergency,Alert Proof-of-Receipt Latency,14,N/A,N/A,Seconds');
    expect(lines).toHaveLength(15);
  });

  it('shows N/A where a summary figure has no value yet', async () => {
    const lines = await csvLines(OperationalReportType.DAILY_OPERATIONAL_SUMMARY, true);

    expect(lines).toContain('Admissions,Total Patient Admissions,12,10,N/A,Patients');
    expect(lines).toContain('Occupancy,Current Bed Occupancy Rate,N/A,N/A,N/A,%');
  });

  it('lists delivery modes with the total, multiple births and blood loss', async () => {
    const lines = await csvLines(OperationalReportType.DELIVERY_OUTCOMES);

    expect(lines).toContain('NORMAL_VAGINAL,4,80');
    expect(lines).toContain('Total Finalized Deliveries,5,100');
    expect(lines).toContain('Multiple Birth Deliveries,1,20');
    expect(lines).toContain('Average Estimated Blood Loss,310 ml,N/A');
    expect(await csvLines(OperationalReportType.DELIVERY_OUTCOMES, true)).toContain(
      'Average Estimated Blood Loss,N/A,N/A',
    );
  });

  it('groups newborn outcomes, sex and birth weight', async () => {
    const lines = await csvLines(OperationalReportType.NEWBORN_REGISTRATIONS);

    expect(lines).toEqual([
      'Metric / Outcome,Count,Percentage (%)',
      'LIVE_BIRTH,6,100',
      'Sex Attribution,,',
      'FEMALE,4,66.7',
      'Birth Weight Categories,,',
      '2500-3999 g,5,83.3',
    ]);
  });

  it.each([OperationalReportType.BED_UTILIZATION, OperationalReportType.BED_TURNOVER])(
    'lists each bed for %s, marking beds out of service',
    async (reportType) => {
      const lines = await csvLines(reportType);

      expect(lines).toContain('B-01,Active,OCCUPIED,2,11,45.8');
      expect(lines).toContain('B-02,Out of Service,MAINTENANCE,0,0,0');
    },
  );

  it.each([OperationalReportType.MATERNAL_ALOS, OperationalReportType.NEWBORN_ALOS])(
    'gives length of stay figures for %s',
    async (reportType) => {
      const lines = await csvLines(reportType);

      expect(lines).toContain('Completed Maternal Admissions,4,2.4,2');
      expect(lines).toContain('Ongoing Newborns in Care,5,N/A,N/A');
      expect(lines).toContain('LABOUR,4,2.4,N/A');
    },
  );

  it('shows N/A for length of stay before any stay has finished', async () => {
    const lines = await csvLines(OperationalReportType.MATERNAL_ALOS, true);

    expect(lines).toContain('Completed Maternal Admissions,4,N/A,N/A');
    expect(lines).toContain('Ongoing Maternal Inpatients,7,N/A,N/A');
    expect(lines).toContain('LABOUR,4,N/A,N/A');
  });

  it('lists alert response figures and each doctor alert in Colombo time', async () => {
    const lines = await csvLines(OperationalReportType.CLINICAL_ALERT_RESPONSE);

    expect(lines).toContain('Average Acknowledgement Latency,N/A,48s');
    expect(lines).toContain('Alerts within 3-Min SLA,87.5%,Target: < 180s');
    expect(lines).toContain('Timed Out (doctor phoned),1,N/A');
    expect(lines).toContain(
      'ESC-0001,ADM-0001,Fetal heart rate below 110,"06/12/2026, 09:30:00","06/12/2026, 09:30:02","06/12/2026, 09:30:41",,2,41',
    );
  });

  it('fills empty alert figures without breaking the row layout', async () => {
    const lines = await csvLines(OperationalReportType.CLINICAL_ALERT_RESPONSE, true);

    expect(lines).toContain('Average Acknowledgement Latency,N/A,N/A');
    expect(lines).toContain('Median Acknowledgement Latency,N/A,N/A');
    expect(lines).toContain('Alerts within 3-Min SLA,0%,Target: < 180s');
    expect(lines).toContain(
      'ESC-0001,ADM-0001,,"06/12/2026, 09:30:00","06/12/2026, 09:30:02",,,2,',
    );
  });

  it('prints any report as a dated A4 page with a table', async () => {
    const { filename, content } = await exporter().generateExport(
      OperationalReportType.BED_UTILIZATION,
      ExportFormat.PRINT_PDF,
      range,
      'admin-1',
      'ward-18',
    );

    expect(filename).toBe('LRMS_BED_UTILIZATION_2026-12-05.html');
    expect(content).toContain('<strong>Report Title:</strong> BED UTILIZATION');
    expect(content).toContain('<td>B-02</td><td>Out of Service</td>');
    expect(content).toContain('@page { size: A4 portrait');
  });
});
