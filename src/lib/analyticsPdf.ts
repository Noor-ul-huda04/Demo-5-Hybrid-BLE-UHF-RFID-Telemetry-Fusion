import { PageSizes, PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type { DashboardSnapshot, DecisionActivity } from '../types/telemetry.ts';
import { formatPercent, percentage } from './fusionMetrics.ts';
import type { buildAnalyticsBreakdowns } from './fusionMetrics.ts';

const counts = new Intl.NumberFormat('en-GB');
const fullDate = new Intl.DateTimeFormat('en-GB', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});
const intervalDate = new Intl.DateTimeFormat('en-GB', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const ink = rgb(0.08, 0.14, 0.24);
const muted = rgb(0.30, 0.37, 0.47);
const line = rgb(0.86, 0.89, 0.94);
const pale = rgb(0.95, 0.97, 0.99);
const blue = rgb(0.05, 0.21, 0.56);
const outcomeColors = [rgb(0.09, 0.49, 0.47), rgb(0.71, 0.27, 0.35), rgb(0.72, 0.47, 0.12)];

export async function createAnalyticsPdf({
  activity,
  rangeLabel,
  snapshotTime,
  source,
  responseTimes,
  antennas,
  breakdowns,
}: {
  activity?: DecisionActivity;
  rangeLabel: string;
  snapshotTime: number;
  source: 'Live' | 'Demo';
  responseTimes: ReadonlyArray<{ label: string; value: string }>;
  antennas: DashboardSnapshot['antennaDistribution'];
  breakdowns?: ReturnType<typeof buildAnalyticsBreakdowns>;
}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Warehouse analytics');
  pdf.setAuthor('Aperture Venture Studio');
  const [regular, bold] = await Promise.all([
    pdf.embedFont(StandardFonts.Helvetica),
    pdf.embedFont(StandardFonts.HelveticaBold),
  ]);
  const characters = new Set(regular.getCharacterSet());
  const [width, height] = PageSizes.A4;
  const margin = 38;
  const contentWidth = width - margin * 2;
  const sectionHeadingHeight = 18;
  const tableRowHeight = 18;
  const tableGap = 27;
  let page = pdf.addPage(PageSizes.A4);
  let y = height - 52;

  function drawText(value: string, x: number, baseline: number, size = 10, font: PDFFont = regular, color = ink, maxWidth = contentWidth) {
    const normalized = value.trim().replace(/\s+/g, ' ').replace(/[\u2010-\u2015]/g, '-');
    let text = Array.from(normalized, (char) => characters.has(char.codePointAt(0)!) ? char : '-').join('');
    if (font.widthOfTextAtSize(text, size) > maxWidth) {
      while (text && font.widthOfTextAtSize(text + '...', size) > maxWidth) text = text.slice(0, -1);
      text += '...';
    }
    page.drawText(text, { x, y: baseline, size, font, color });
  }

  function keepRoom(required: number) {
    if (y - required >= 52) return;
    page = pdf.addPage(PageSizes.A4);
    y = height - 56;
    drawText('Warehouse analytics', margin, y, 14, bold, blue);
    y -= 27;
  }

  function section(title: string, subtitle?: string) {
    keepRoom(subtitle ? 70 : 55);
    drawText(title, margin, y, 14, bold);
    y -= sectionHeadingHeight;
    if (subtitle) {
      drawText(subtitle, margin, y, 9, regular, muted);
      y -= 14;
    }
  }

  function table(columns: Array<{ label: string; width: number }>, rows: string[][]) {
    const rowHeight = tableRowHeight;
    const drawRow = (row: string[], header = false) => {
      if (header) page.drawRectangle({ x: margin, y: y - rowHeight, width: contentWidth, height: rowHeight, color: pale });
      let x = margin + 8;
      row.forEach((cell, index) => {
        drawText(cell, x, y - 12, 9, header ? bold : regular, header ? muted : ink, columns[index].width - 15);
        x += columns[index].width;
      });
      y -= rowHeight;
      if (!header) page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5, color: line });
    };
    keepRoom(rowHeight * Math.min(2, rows.length + 1));
    drawRow(columns.map(({ label }) => label), true);
    if (!rows.length) drawRow(['No data available']);
    for (const row of rows) {
      if (y - rowHeight < 52) {
        keepRoom(rowHeight * 2);
        drawRow(columns.map(({ label }) => label), true);
      }
      drawRow(row);
    }
    y -= tableGap;
  }

  drawText('APERTURE VENTURE STUDIO', margin, y, 10, bold, blue);
  y -= 32;
  drawText('Warehouse analytics', margin, y, 26, bold);
  y -= 20;
  drawText(`${source} readings  |  ${rangeLabel}`, margin, y, 11, bold);
  y -= 15;
  if (Number.isFinite(snapshotTime)) drawText(`Snapshot: ${fullDate.format(snapshotTime)}`, margin, y, 9, regular, muted);
  y -= 28;

  const total = activity?.summary.total ?? 0;
  const outcomes = [
    { label: 'Accepted', count: activity?.summary.accepted ?? 0 },
    { label: 'Rejected', count: activity?.summary.rejected ?? 0 },
    { label: 'Needs review', count: activity?.summary.review ?? 0 },
  ];
  section('Decision trend', `${counts.format(total)} recent ${total === 1 ? 'decision' : 'decisions'} in the selected range`);
  const cardWidth = (contentWidth - 20) / 3;
  outcomes.forEach(({ label, count }, index) => {
    const x = margin + index * (cardWidth + 10);
    page.drawRectangle({ x, y: y - 46, width: cardWidth, height: 46, color: pale });
    page.drawRectangle({ x, y: y - 46, width: 3, height: 46, color: outcomeColors[index] });
    drawText(label, x + 12, y - 16, 10, bold);
    drawText(counts.format(count), x + 12, y - 34, 13, bold);
    drawText(formatPercent(percentage(count, total)), x + cardWidth - 54, y - 33, 10, regular, muted, 46);
  });
  y -= 57;

  const trend = activity?.buckets ?? [];
  table(
    [{ label: 'Time interval', width: 259 }, { label: 'Accepted', width: 63 }, { label: 'Rejected', width: 63 }, { label: 'Needs review', width: 76 }, { label: 'Total', width: 57 }],
    trend.map((bucket) => [
      intervalDate.formatRange(bucket.start, bucket.end),
      ...[bucket.ACCEPTED, bucket.REJECTED, bucket.REVIEW_REQUIRED, bucket.all].map((count) => counts.format(count)),
    ]),
  );

  if (responseTimes.length) {
    section('Response times');
    table([{ label: 'Measure', width: 397 }, { label: 'Time', width: 121 }], responseTimes.map(({ label, value }) => [label, value]));
  }

  section('Reads by antenna', 'Latest antenna snapshot');
  table(
    [{ label: 'Antenna', width: 229 }, { label: 'Moving', width: 61 }, { label: 'Stationary', width: 72 }, { label: 'Total', width: 49 }, { label: 'Avg. signal', width: 107 }],
    antennas.map((antenna) => [
      antenna.label.startsWith(antenna.antennaId) ? antenna.label : `${antenna.antennaId} ${antenna.label}`,
      ...[antenna.movingReads, antenna.stationaryStrayReads, antenna.movingReads + antenna.stationaryStrayReads].map((count) => counts.format(count)),
      antenna.avgRssiDbm === null ? 'N/A' : `${antenna.avgRssiDbm} dBm`,
    ]),
  );

  if (breakdowns && total > 0) {
    const reviewRows = breakdowns.reviewsByTote.map(({ label, count }) => [label, counts.format(count)]);
    if (breakdowns.otherReviews > 0) reviewRows.push(['Other totes', counts.format(breakdowns.otherReviews)]);
    const rows = breakdowns.directions.length + Math.max(1, reviewRows.length) + 2;
    keepRoom(2 * (sectionHeadingHeight + tableGap) + rows * tableRowHeight);
    section('Crossings by direction');
    table(
      [{ label: 'Direction', width: 397 }, { label: 'Crossings', width: 121 }],
      breakdowns.directions.map(({ label, count }) => [label, counts.format(count)]),
    );

    section('Totes sent for review');
    table([{ label: 'Tote', width: 397 }, { label: 'Review events', width: 121 }], reviewRows);
  }

  const pages = pdf.getPages();
  for (const [index, footerPage] of pages.entries()) {
    footerPage.drawLine({ start: { x: margin, y: 42 }, end: { x: width - margin, y: 42 }, thickness: 0.5, color: line });
    footerPage.drawText(`Page ${index + 1} of ${pages.length}`, { x: margin, y: 27, size: 9, font: regular, color: muted });
  }
  return pdf.save();
}
