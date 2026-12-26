using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.Linq;
using System.Threading.Tasks;
using System.Xml.Linq;
using GTX.Models;
using NodaTime;
using Services;

namespace GTX.Common
{
    internal sealed class SessionAcquisitionReportStore : BaseService
    {
        private const int RowLimit = 500;
        private const int TrafficChannelCount = 3;
        private const int DetailPageSize = 20;
        private const string UnknownCountry = "Unknown";
        private const string DatePredicate = "visit.StartedUtc >= @startUtc AND visit.StartedUtc < @endUtcExclusive";
        private const string OffsetWindowJoin = @"
JOIN (
    SELECT span.value('(@start)[1]', 'datetime2(3)') AS StartUtc,
        span.value('(@end)[1]', 'datetime2(3)') AS EndUtc,
        span.value('(@seconds)[1]', 'int') AS OffsetSeconds
    FROM @zoneOffsets.nodes('/offsets/span') AS intervalRows(span)
) AS zone ON visit.StartedUtc >= zone.StartUtc AND visit.StartedUtc < zone.EndUtc";
        private const string LocalDateColumn = @"
CROSS APPLY (VALUES (CONVERT(date, DATEADD(second, zone.OffsetSeconds, visit.StartedUtc)))) AS calendar(LocalDate)";
        private const string CountryPredicate = @"
    AND ((@includeMissingCountryIp = 1 AND visit.ClientIp IS NULL) OR EXISTS (
        SELECT 1 FROM #SessionCountryMatch AS countryMatch WHERE countryMatch.ClientIp = visit.ClientIp
    ))";
        private const string DetailAnchorSql = @"WITH Anchor AS (
    SELECT TrafficChannel
    FROM dbo.SessionAcquisition
    WHERE EventId = @eventId
)";
        private const string DetailPredicate = DatePredicate + " AND visit.TrafficChannel = anchor.TrafficChannel";
        private const string FacetValuesSql = @"
CROSS APPLY (VALUES (
    COALESCE(NULLIF(LTRIM(RTRIM(visit.Browser)), N''), N'Unknown'),
    CASE LOWER(LTRIM(RTRIM(visit.DeviceType)))
        WHEN N'mobile' THEN N'Mobile'
        WHEN N'desktop' THEN N'Desktop'
        WHEN N'tablet' THEN N'Tablet'
        ELSE N'Unknown'
    END
)) AS facet(Browser, DeviceType)";
        private static readonly Instant EarliestStoredInstant = Instant.FromUtc(1, 1, 1, 0, 0);

        internal static DateTimeZone ResolveTimeZone(string timeZoneId)
        {
            return string.IsNullOrEmpty(timeZoneId) ? DateTimeZone.Utc :
                DateTimeZoneProviders.Tzdb.GetZoneOrNull(timeZoneId) ?? DateTimeZone.Utc;
        }

        internal async Task<SessionAcquisitionReportModel> GetAsync(DateTime startDate, DateTime endDate,
            string trafficChannel = null, string browser = null, string deviceType = null, string country = null,
            string timeZoneId = null)
        {
            var timeZone = ResolveTimeZone(timeZoneId);
            var filtered = trafficChannel != null || browser != null || deviceType != null || country != null;
            var dayLimit = trafficChannel == null ? RowLimit / TrafficChannelCount : RowLimit;
            var report = new SessionAcquisitionReportModel
            {
                StartDate = startDate.Date,
                EndDate = endDate.Date,
                TimeZoneId = timeZone.Id
            };
            using (var connection = new SqlConnection(connectionString))
            using (var command = connection.CreateCommand())
            {
                command.CommandTimeout = 15;
                if (!AddDateRange(command, timeZone, LocalDate.FromDateTime(report.StartDate),
                    LocalDate.FromDateTime(report.EndDate).PlusDays(1))) return report;
                command.Parameters.Add("@trafficChannel", SqlDbType.VarChar, 10).Value = (object)trafficChannel ?? DBNull.Value;
                command.Parameters.Add("@dayLimit", SqlDbType.Int).Value = dayLimit;
                AddFacetParameters(command, browser, deviceType);

                var visitSource = "\nFROM dbo.SessionAcquisition AS visit" + OffsetWindowJoin + FacetJoin(browser, deviceType);
                var visitFilter = "\nWHERE " + DatePredicate + (trafficChannel == null ? "" : " AND TrafficChannel = @trafficChannel")
                    + FacetPredicates(browser, deviceType);
                await connection.OpenAsync().ConfigureAwait(false);
                if (country != null)
                    await PrepareCountryMatchesAsync(command, country,
                        "SELECT DISTINCT visit.ClientIp" + visitSource + visitFilter + " AND visit.ClientIp IS NOT NULL;").ConfigureAwait(false);

                command.CommandText = @"SET NOCOUNT ON;

SELECT calendar.LocalDate, TrafficChannel,
    COUNT_BIG(*) AS Sessions, MIN(EventId) AS ExampleEventId,
    COUNT_BIG(CASE WHEN TrafficChannel = 'meta' AND (
        [Source] IN (N'meta_ads', N'facebook_ads', N'instagram_ads', N'meta ads', N'facebook ads', N'instagram ads',
                     N'meta-ads', N'facebook-ads', N'instagram-ads')
        OR (Evidence = N'utm' AND Medium IN (N'paid_social', N'paid-social', N'paid social', N'paidsocial',
                     N'paid', N'cpc', N'ppc', N'cpm', N'cpa', N'cpv', N'cpl'))
        ) THEN 1 END) AS MetaAdsSessions
INTO #GroupedSessionAcquisition" + visitSource + LocalDateColumn + visitFilter + (country == null ? "" : CountryPredicate) + @"
GROUP BY calendar.LocalDate, TrafficChannel;

WITH VisibleDates AS (
    SELECT TOP (@dayLimit) LocalDate
    FROM #GroupedSessionAcquisition
    GROUP BY LocalDate
    ORDER BY LocalDate DESC
), TrafficChannels AS (
    SELECT TrafficChannel, SortOrder
    FROM (VALUES ('google_ads', 0), ('meta', 1), ('other', 2)) AS channel(TrafficChannel, SortOrder)
    WHERE @trafficChannel IS NULL OR TrafficChannel = @trafficChannel
), Totals AS (
    SELECT SUM(Sessions) AS TotalSessions, COUNT(DISTINCT LocalDate) AS TotalDays
    FROM #GroupedSessionAcquisition
)
SELECT reportDate.LocalDate, channel.TrafficChannel, COALESCE(grouped.Sessions, 0), grouped.ExampleEventId,
    totals.TotalSessions, totals.TotalDays
FROM VisibleDates AS reportDate
CROSS JOIN TrafficChannels AS channel
CROSS JOIN Totals AS totals
LEFT JOIN #GroupedSessionAcquisition AS grouped
    ON grouped.LocalDate = reportDate.LocalDate AND grouped.TrafficChannel = channel.TrafficChannel
ORDER BY reportDate.LocalDate DESC, channel.SortOrder;

" + (filtered ? "" : @"
    SELECT LocalDate, TrafficChannel, Sessions, MetaAdsSessions
    FROM #GroupedSessionAcquisition
    ORDER BY LocalDate, TrafficChannel;

    SELECT GROUPING(facet.Browser) AS IsDevice,
        COALESCE(facet.Browser, facet.DeviceType) AS Label, COUNT_BIG(*) AS Sessions
    FROM dbo.SessionAcquisition AS visit" + OffsetWindowJoin + FacetValuesSql + @"
    WHERE " + DatePredicate + @"
    GROUP BY GROUPING SETS ((facet.Browser), (facet.DeviceType))
    ORDER BY IsDevice, Sessions DESC, Label;

    SELECT visit.ClientIp, COUNT_BIG(*) AS Sessions
    FROM dbo.SessionAcquisition AS visit" + OffsetWindowJoin + @"
    WHERE " + DatePredicate + @"
    GROUP BY visit.ClientIp;") + @"

DROP TABLE #GroupedSessionAcquisition;";

                using (var reader = await command.ExecuteReaderAsync().ConfigureAwait(false))
                {
                    await ReadRowsAsync(reader, report, dayLimit).ConfigureAwait(false);
                    if (!filtered && await reader.NextResultAsync().ConfigureAwait(false))
                    {
                        await ReadTrendAsync(reader, report).ConfigureAwait(false);
                        if (await reader.NextResultAsync().ConfigureAwait(false))
                            await ReadFacetsAsync(reader, report).ConfigureAwait(false);
                        if (await reader.NextResultAsync().ConfigureAwait(false))
                            await ReadCountriesAsync(reader, report).ConfigureAwait(false);
                    }
                }
            }

            return report;
        }

        internal async Task<SessionAcquisitionDetailsModel> GetDetailsAsync(Guid eventId, int page,
            string browser = null, string deviceType = null, string country = null, string timeZoneId = null)
        {
            if (page < 1) throw new ArgumentOutOfRangeException(nameof(page));
            var timeZone = ResolveTimeZone(timeZoneId);

            using (var connection = new SqlConnection(connectionString))
            using (var command = connection.CreateCommand())
            {
                command.CommandTimeout = 15;
                command.Parameters.Add("@eventId", SqlDbType.UniqueIdentifier).Value = eventId;
                command.Parameters.Add("@offset", SqlDbType.BigInt).Value = (page - 1L) * DetailPageSize;
                command.Parameters.Add("@take", SqlDbType.Int).Value = DetailPageSize + 1;
                AddFacetParameters(command, browser, deviceType);

                var visitSource = "dbo.SessionAcquisition AS visit" + OffsetWindowJoin + FacetJoin(browser, deviceType);
                var visitPredicate = DetailPredicate + FacetPredicates(browser, deviceType);
                await connection.OpenAsync().ConfigureAwait(false);
                command.CommandText = "SELECT StartedUtc FROM dbo.SessionAcquisition WHERE EventId = @eventId;";
                if (!(await command.ExecuteScalarAsync().ConfigureAwait(false) is DateTime startedUtc)) return null;
                var localDate = ToLocalTime(startedUtc, timeZone).Date;
                var details = new SessionAcquisitionDetailsModel { ExampleEventId = eventId, Page = page, TimeZoneId = timeZone.Id };
                if (!AddDateRange(command, timeZone, localDate, localDate.PlusDays(1))) return details;

                if (country != null)
                    await PrepareCountryMatchesAsync(command, country, DetailAnchorSql + @"
SELECT DISTINCT visit.ClientIp
FROM Anchor AS anchor CROSS JOIN " + visitSource + "\nWHERE " + visitPredicate +
                        " AND visit.ClientIp IS NOT NULL;").ConfigureAwait(false);

                command.CommandText = DetailAnchorSql + @"
SELECT page.StartedUtc, page.ReferrerHost, page.Browser, page.BrowserMajorVersion, page.OperatingSystem,
    page.DeviceType, page.[Language], page.ClientIp,
    page.Content, page.Term, page.NetworkProvider, page.Medium, page.Campaign, page.CampaignId, page.Evidence,
    page.[Source], page.LandingPath, page.LandingStock
FROM Anchor AS anchor
OUTER APPLY (
    SELECT visit.StartedUtc, visit.EventId, visit.ReferrerHost, visit.Browser, visit.BrowserMajorVersion,
        visit.OperatingSystem, visit.DeviceType, visit.[Language], visit.ClientIp,
        visit.Content, visit.Term, visit.NetworkProvider,
        visit.Medium, visit.Campaign, visit.CampaignId, visit.Evidence, visit.[Source], visit.LandingPath, visit.LandingStock
    FROM " + visitSource + "\n    WHERE " + visitPredicate + (country == null ? "" : CountryPredicate) + @"
    ORDER BY visit.StartedUtc DESC, visit.[Source] ASC, visit.Campaign ASC, visit.LandingPath ASC, visit.EventId DESC
    OFFSET @offset ROWS FETCH NEXT @take ROWS ONLY
) AS page
ORDER BY page.StartedUtc DESC, page.[Source] ASC, page.Campaign ASC, page.LandingPath ASC, page.EventId DESC;";
                using (var reader = await command.ExecuteReaderAsync().ConfigureAwait(false))
                {
                    if (!await reader.ReadAsync().ConfigureAwait(false)) return null;

                    if (reader.IsDBNull(0)) return details;

                    var visits = new List<SessionAcquisitionVisit>();
                    do
                    {
                        if (visits.Count == DetailPageSize)
                        {
                            details.HasNext = true;
                            break;
                        }

                        var clientIp = ReadNullableString(reader, 7);
                        visits.Add(new SessionAcquisitionVisit
                        {
                            StartedLocal = ToLocalTime(reader.GetDateTime(0), timeZone).ToDateTimeOffset(),
                            ReferrerHost = ReadNullableString(reader, 1),
                            Browser = ReadNullableString(reader, 2),
                            BrowserMajorVersion = ReadNullableString(reader, 3),
                            OperatingSystem = ReadNullableString(reader, 4),
                            DeviceType = ReadNullableString(reader, 5),
                            Language = ReadNullableString(reader, 6),
                            ClientIp = clientIp,
                            Country = SessionAcquisitionIpInfo.LookupCountry(clientIp),
                            Content = ReadNullableString(reader, 8),
                            Term = ReadNullableString(reader, 9),
                            NetworkProvider = ReadNullableString(reader, 10),
                            Medium = reader.GetString(11),
                            Campaign = ReadNullableString(reader, 12),
                            CampaignId = ReadNullableString(reader, 13),
                            Evidence = reader.GetString(14),
                            Source = reader.GetString(15),
                            LandingPath = reader.GetString(16),
                            LandingStock = ReadNullableString(reader, 17)
                        });
                    }
                    while (await reader.ReadAsync().ConfigureAwait(false));

                    details.Visits = visits;
                    return details;
                }
            }
        }

        private static ZonedDateTime ToLocalTime(DateTime utc, DateTimeZone timeZone)
        {
            return Instant.FromDateTimeUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc)).InZone(timeZone);
        }

        private static bool AddDateRange(SqlCommand command, DateTimeZone timeZone, LocalDate start, LocalDate endExclusive)
        {
            // A local date can skip or repeat midnight. Intersect its range with each UTC offset span.
            var startAsUtc = start.AtMidnight().InUtc().ToInstant();
            var endAsUtc = endExclusive.AtMidnight().InUtc().ToInstant();
            var earliestUtc = Instant.Max(EarliestStoredInstant, startAsUtc - Duration.FromSeconds(timeZone.MaxOffset.Seconds));
            var latestUtc = endAsUtc - Duration.FromSeconds(timeZone.MinOffset.Seconds);
            var spans = new XElement("offsets");
            Instant? firstUtc = null;
            Instant lastUtc = default;
            foreach (var interval in timeZone.GetZoneIntervals(earliestUtc, latestUtc))
            {
                var offset = Duration.FromSeconds(interval.WallOffset.Seconds);
                var spanStart = Instant.Max(earliestUtc, startAsUtc - offset);
                var spanEnd = endAsUtc - offset;
                if (interval.HasStart) spanStart = Instant.Max(spanStart, interval.Start);
                if (interval.HasEnd) spanEnd = Instant.Min(spanEnd, interval.End);
                if (spanStart >= spanEnd) continue;

                firstUtc = firstUtc ?? spanStart;
                lastUtc = spanEnd;
                spans.Add(new XElement("span", new XAttribute("start", spanStart.ToDateTimeUtc()),
                    new XAttribute("end", spanEnd.ToDateTimeUtc()), new XAttribute("seconds", interval.WallOffset.Seconds)));
            }

            if (!firstUtc.HasValue) return false;
            command.Parameters.Add("@startUtc", SqlDbType.DateTime2).Value = firstUtc.Value.ToDateTimeUtc();
            command.Parameters.Add("@endUtcExclusive", SqlDbType.DateTime2).Value = lastUtc.ToDateTimeUtc();
            command.Parameters.Add("@zoneOffsets", SqlDbType.Xml).Value = spans.ToString(SaveOptions.DisableFormatting);
            return true;
        }

        private static string CountryLabel(string clientIp)
        {
            var country = SessionAcquisitionIpInfo.LookupCountry(clientIp);
            return string.IsNullOrWhiteSpace(country) ? UnknownCountry : country.Trim();
        }

        private static async Task PrepareCountryMatchesAsync(SqlCommand command, string country, string candidatesSql)
        {
            using (var matches = new DataTable())
            {
                matches.Columns.Add("ClientIp", typeof(string));
                command.CommandText = candidatesSql;
                using (var reader = await command.ExecuteReaderAsync().ConfigureAwait(false))
                {
                    while (await reader.ReadAsync().ConfigureAwait(false))
                    {
                        var clientIp = reader.GetString(0);
                        if (CountryLabel(clientIp) == country) matches.Rows.Add(clientIp);
                    }
                }

                using (var createTable = command.Connection.CreateCommand())
                {
                    createTable.CommandTimeout = command.CommandTimeout;
                    createTable.CommandText = @"CREATE TABLE #SessionCountryMatch (
    ClientIp varchar(45) COLLATE DATABASE_DEFAULT NOT NULL PRIMARY KEY
);";
                    await createTable.ExecuteNonQueryAsync().ConfigureAwait(false);
                }
                if (matches.Rows.Count != 0)
                {
                    using (var bulkCopy = new SqlBulkCopy(command.Connection))
                    {
                        bulkCopy.DestinationTableName = "#SessionCountryMatch";
                        bulkCopy.BulkCopyTimeout = command.CommandTimeout;
                        bulkCopy.ColumnMappings.Add("ClientIp", "ClientIp");
                        await bulkCopy.WriteToServerAsync(matches).ConfigureAwait(false);
                    }
                }
            }
            command.Parameters.Add("@includeMissingCountryIp", SqlDbType.Bit).Value = country == UnknownCountry;
        }

        private static string FacetJoin(string browser, string deviceType)
        {
            return browser == null && deviceType == null ? "" : FacetValuesSql;
        }

        private static string FacetPredicates(string browser, string deviceType)
        {
            return (browser == null ? "" : " AND facet.Browser = @browser")
                + (deviceType == null ? "" : " AND facet.DeviceType = @deviceType");
        }

        private static void AddFacetParameters(SqlCommand command, string browser, string deviceType)
        {
            if (browser != null) command.Parameters.Add("@browser", SqlDbType.NVarChar, 64).Value = browser;
            if (deviceType != null) command.Parameters.Add("@deviceType", SqlDbType.NVarChar, 16).Value = deviceType;
        }

        private static string ReadNullableString(SqlDataReader reader, int ordinal)
        {
            return reader.IsDBNull(ordinal) ? null : reader.GetString(ordinal);
        }

        private static async Task ReadRowsAsync(SqlDataReader reader, SessionAcquisitionReportModel report, int dayLimit)
        {
            if (!await reader.ReadAsync().ConfigureAwait(false)) return;

            report.TotalSessions = reader.GetInt64(4);
            report.HasMore = reader.GetInt32(5) > dayLimit;
            var rows = new List<SessionAcquisitionReportRow>();
            do
            {
                rows.Add(new SessionAcquisitionReportRow
                {
                    LocalDate = reader.GetDateTime(0),
                    TrafficChannel = reader.GetString(1),
                    Sessions = reader.GetInt64(2),
                    ExampleEventId = reader.IsDBNull(3) ? Guid.Empty : reader.GetGuid(3)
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
                var point = new SessionAcquisitionTrendPoint
                {
                    LocalDate = reader.GetDateTime(0),
                    TrafficChannel = reader.GetString(1),
                    Sessions = reader.GetInt64(2)
                };
                trend.Add(point);
                if (point.TrafficChannel == "google_ads") report.GoogleAdsSessions += point.Sessions;
                report.MetaAdsSessions += reader.GetInt64(3);
            }
            report.Trend = trend;
        }

        private static async Task ReadFacetsAsync(SqlDataReader reader, SessionAcquisitionReportModel report)
        {
            var browsers = new List<SessionAcquisitionFacetCount>();
            var devices = new List<SessionAcquisitionFacetCount>();
            while (await reader.ReadAsync().ConfigureAwait(false))
            {
                var counts = reader.GetByte(0) == 0 ? browsers : devices;
                counts.Add(new SessionAcquisitionFacetCount { Label = reader.GetString(1), Sessions = reader.GetInt64(2) });
            }
            report.BrowserTotals = browsers;
            report.DeviceTotals = devices;
        }

        private static async Task ReadCountriesAsync(SqlDataReader reader, SessionAcquisitionReportModel report)
        {
            var counts = new Dictionary<string, long>(StringComparer.Ordinal);
            while (await reader.ReadAsync().ConfigureAwait(false))
            {
                var country = CountryLabel(ReadNullableString(reader, 0));
                counts.TryGetValue(country, out var sessions);
                counts[country] = sessions + reader.GetInt64(1);
            }

            report.CountryTotals = counts.OrderByDescending(count => count.Value)
                .ThenBy(count => count.Key, StringComparer.Ordinal)
                .Select(count => new SessionAcquisitionFacetCount { Label = count.Key, Sessions = count.Value }).ToArray();
        }
    }
}
