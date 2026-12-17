using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.Threading.Tasks;
using GTX.Models;
using Services;

namespace GTX.Common
{
    internal sealed class SessionAcquisitionReportStore : BaseService
    {
        private const int RowLimit = 500;
        private const int DetailPageSize = 20;

        internal async Task<SessionAcquisitionReportModel> GetAsync(DateTime startDate, DateTime endDate, string evidence = null)
        {
            var report = new SessionAcquisitionReportModel
            {
                StartDate = startDate.Date,
                EndDate = endDate.Date
            };

            using (var connection = new SqlConnection(connectionString))
            using (var command = connection.CreateCommand())
            {
                command.CommandTimeout = 15;
                command.CommandText = @"SET NOCOUNT ON;

SELECT CONVERT(date, StartedUtc) AS DateUtc, [Source], Medium, Campaign, CampaignId, LandingPath, Evidence,
    COUNT_BIG(*) AS Sessions, MIN(EventId) AS ExampleEventId
INTO #GroupedSessionAcquisition
FROM dbo.SessionAcquisition
WHERE StartedUtc >= @startDate AND StartedUtc < @endDateExclusive"
                    + (evidence == null ? "" : " AND Evidence = @evidence") + @"
GROUP BY CONVERT(date, StartedUtc), [Source], Medium, Campaign, CampaignId, LandingPath, Evidence;

SELECT TOP (@rowLimit) DateUtc, [Source], Medium, Campaign, CampaignId, LandingPath, Evidence, Sessions,
    SUM(Sessions) OVER () AS TotalSessions, COUNT_BIG(*) OVER () AS TotalGroups, ExampleEventId
FROM #GroupedSessionAcquisition
ORDER BY DateUtc DESC, Sessions DESC, [Source], Medium, Campaign, CampaignId, LandingPath, Evidence;

IF @evidence IS NULL
BEGIN
    SELECT DateUtc, Evidence, SUM(Sessions) AS Sessions
    FROM #GroupedSessionAcquisition
    GROUP BY DateUtc, Evidence
    ORDER BY DateUtc, Evidence;
END;

DROP TABLE #GroupedSessionAcquisition;";
                command.Parameters.Add("@startDate", SqlDbType.Date).Value = report.StartDate;
                command.Parameters.Add("@endDateExclusive", SqlDbType.Date).Value = report.EndDate.AddDays(1);
                command.Parameters.Add("@evidence", SqlDbType.NVarChar, 32).Value = (object)evidence ?? DBNull.Value;
                command.Parameters.Add("@rowLimit", SqlDbType.Int).Value = RowLimit;

                await connection.OpenAsync().ConfigureAwait(false);
                using (var reader = await command.ExecuteReaderAsync().ConfigureAwait(false))
                {
                    await ReadRowsAsync(reader, report).ConfigureAwait(false);
                    if (evidence == null && await reader.NextResultAsync().ConfigureAwait(false))
                        await ReadTrendAsync(reader, report).ConfigureAwait(false);
                }
            }

            return report;
        }

        internal async Task<SessionAcquisitionDetailsModel> GetDetailsAsync(Guid eventId, int page)
        {
            if (page < 1) throw new ArgumentOutOfRangeException(nameof(page));

            using (var connection = new SqlConnection(connectionString))
            using (var command = connection.CreateCommand())
            {
                command.CommandTimeout = 15;
                command.CommandText = @"WITH Anchor AS (
    SELECT CONVERT(date, StartedUtc) AS DateUtc, [Source], Medium, Campaign, CampaignId, LandingPath, Evidence
    FROM dbo.SessionAcquisition
    WHERE EventId = @eventId
)
SELECT page.StartedUtc, page.ReferrerHost, page.Browser, page.BrowserMajorVersion, page.OperatingSystem,
    page.DeviceType, page.[Language], page.ClientIp, page.CountryCode, page.Region, page.City, page.Content, page.Term
FROM Anchor AS anchor
OUTER APPLY (
    SELECT visit.StartedUtc, visit.EventId, visit.ReferrerHost, visit.Browser, visit.BrowserMajorVersion,
        visit.OperatingSystem, visit.DeviceType, visit.[Language], visit.ClientIp, visit.CountryCode,
        visit.Region, visit.City, visit.Content, visit.Term
    FROM dbo.SessionAcquisition AS visit
    WHERE visit.StartedUtc >= anchor.DateUtc
        AND visit.StartedUtc < DATEADD(day, 1, anchor.DateUtc)
        AND visit.[Source] = anchor.[Source] AND visit.Medium = anchor.Medium
        AND visit.LandingPath = anchor.LandingPath AND visit.Evidence = anchor.Evidence
        AND (visit.Campaign = anchor.Campaign OR (visit.Campaign IS NULL AND anchor.Campaign IS NULL))
        AND (visit.CampaignId = anchor.CampaignId OR (visit.CampaignId IS NULL AND anchor.CampaignId IS NULL))
    ORDER BY visit.StartedUtc DESC, visit.EventId DESC
    OFFSET @offset ROWS FETCH NEXT @take ROWS ONLY
) AS page
ORDER BY page.StartedUtc DESC, page.EventId DESC;";
                command.Parameters.Add("@eventId", SqlDbType.UniqueIdentifier).Value = eventId;
                command.Parameters.Add("@offset", SqlDbType.BigInt).Value = (page - 1L) * DetailPageSize;
                command.Parameters.Add("@take", SqlDbType.Int).Value = DetailPageSize + 1;

                await connection.OpenAsync().ConfigureAwait(false);
                using (var reader = await command.ExecuteReaderAsync().ConfigureAwait(false))
                {
                    if (!await reader.ReadAsync().ConfigureAwait(false)) return null;

                    var details = new SessionAcquisitionDetailsModel { ExampleEventId = eventId, Page = page };
                    if (reader.IsDBNull(0)) return details;

                    var visits = new List<SessionAcquisitionVisit>();
                    do
                    {
                        if (visits.Count == DetailPageSize)
                        {
                            details.HasNext = true;
                            break;
                        }

                        visits.Add(new SessionAcquisitionVisit
                        {
                            StartedUtc = DateTime.SpecifyKind(reader.GetDateTime(0), DateTimeKind.Utc),
                            ReferrerHost = ReadNullableString(reader, 1),
                            Browser = ReadNullableString(reader, 2),
                            BrowserMajorVersion = ReadNullableString(reader, 3),
                            OperatingSystem = ReadNullableString(reader, 4),
                            DeviceType = ReadNullableString(reader, 5),
                            Language = ReadNullableString(reader, 6),
                            ClientIp = ReadNullableString(reader, 7),
                            CountryCode = ReadNullableString(reader, 8),
                            Region = ReadNullableString(reader, 9),
                            City = ReadNullableString(reader, 10),
                            Content = ReadNullableString(reader, 11),
                            Term = ReadNullableString(reader, 12)
                        });
                    }
                    while (await reader.ReadAsync().ConfigureAwait(false));

                    details.Visits = visits;
                    return details;
                }
            }
        }

        private static string ReadNullableString(SqlDataReader reader, int ordinal)
        {
            return reader.IsDBNull(ordinal) ? null : reader.GetString(ordinal);
        }

        private static async Task ReadRowsAsync(SqlDataReader reader, SessionAcquisitionReportModel report)
        {
            if (!await reader.ReadAsync().ConfigureAwait(false)) return;

            report.TotalSessions = reader.GetInt64(8);
            report.HasMore = reader.GetInt64(9) > RowLimit;
            var rows = new List<SessionAcquisitionReportRow>();
            do
            {
                rows.Add(new SessionAcquisitionReportRow
                {
                    DateUtc = reader.GetDateTime(0),
                    Source = reader.GetString(1),
                    Medium = reader.GetString(2),
                    Campaign = reader.IsDBNull(3) ? null : reader.GetString(3),
                    CampaignId = reader.IsDBNull(4) ? null : reader.GetString(4),
                    LandingPath = reader.GetString(5),
                    Evidence = reader.GetString(6),
                    Sessions = reader.GetInt64(7),
                    ExampleEventId = reader.GetGuid(10)
                });
            }
            while (await reader.ReadAsync().ConfigureAwait(false));

            report.Rows = rows;
        }

        private static async Task ReadTrendAsync(SqlDataReader reader, SessionAcquisitionReportModel report)
        {
            var trend = new List<SessionAcquisitionTrendPoint>();
            while (await reader.ReadAsync().ConfigureAwait(false))
            {
                trend.Add(new SessionAcquisitionTrendPoint
                {
                    DateUtc = reader.GetDateTime(0),
                    Evidence = reader.GetString(1),
                    Sessions = reader.GetInt64(2)
                });
            }
            report.Trend = trend;
        }
    }
}
