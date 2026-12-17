using System;
using System.Data;
using System.Data.SqlClient;
using System.Threading;
using System.Threading.Tasks;
using Services;

namespace GTX.Common
{
    internal sealed class SessionAcquisitionStore : BaseService
    {
        internal async Task InsertAsync(SessionAcquisition entry, CancellationToken cancellationToken)
        {
            var ipInfo = SessionAcquisitionIpInfo.Lookup(entry.ClientIp);
            using (var connection = new SqlConnection(connectionString))
            using (var command = connection.CreateCommand())
            {
                command.CommandTimeout = 5;
                command.CommandText = @"INSERT dbo.SessionAcquisition
    (EventId, StartedUtc, LandingPath, LandingStock, ReferrerHost, [Source], Medium, Campaign, CampaignId, Content, Term,
     Evidence, Browser, BrowserMajorVersion, OperatingSystem, DeviceType, [Language], ClientIp, CountryCode, Region, City, NetworkProvider)
VALUES
    (@eventId, @startedUtc, @landingPath, @landingStock, @referrerHost, @source, @medium, @campaign, @campaignId, @content, @term,
     @evidence, @browser, @browserMajorVersion, @operatingSystem, @deviceType, @language, @clientIp, @countryCode, @region, @city, @networkProvider);";

                command.Parameters.Add("@eventId", SqlDbType.UniqueIdentifier).Value = entry.EventId;
                command.Parameters.Add("@startedUtc", SqlDbType.DateTime2).Value = entry.StartedUtc;
                AddText(command, "@landingPath", 512, entry.LandingPath);
                AddText(command, "@landingStock", 50, entry.LandingStock);
                AddText(command, "@referrerHost", 253, entry.ReferrerHost);
                AddText(command, "@source", 253, entry.Source);
                AddText(command, "@medium", 64, entry.Medium);
                AddText(command, "@campaign", 128, entry.Campaign);
                AddText(command, "@campaignId", 128, entry.CampaignId);
                AddText(command, "@content", 128, entry.Content);
                AddText(command, "@term", 128, entry.Term);
                AddText(command, "@evidence", 32, entry.Evidence);
                AddText(command, "@browser", 64, entry.Browser);
                AddText(command, "@browserMajorVersion", 12, entry.BrowserMajorVersion);
                AddText(command, "@operatingSystem", 64, entry.OperatingSystem);
                AddText(command, "@deviceType", 16, entry.DeviceType);
                AddText(command, "@language", 32, entry.Language);
                command.Parameters.Add("@clientIp", SqlDbType.VarChar, 45).Value = (object)entry.ClientIp ?? DBNull.Value;
                command.Parameters.Add("@countryCode", SqlDbType.VarChar, 2).Value = (object)ipInfo?.CountryCode ?? DBNull.Value;
                AddText(command, "@region", 100, ipInfo?.Region);
                AddText(command, "@city", 120, ipInfo?.City);
                AddText(command, "@networkProvider", 200, ipInfo?.NetworkProvider);

                await connection.OpenAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
                }
                catch (SqlException ex) when (ex.Number == 2601 || ex.Number == 2627)
                {
                    // The earlier attempt for this event committed before its result reached the app.
                }
            }
        }

        private static void AddText(SqlCommand command, string name, int size, string value)
        {
            command.Parameters.Add(name, SqlDbType.NVarChar, size).Value = (object)value ?? DBNull.Value;
        }
    }
}
