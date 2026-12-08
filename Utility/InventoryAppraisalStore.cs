using Services;
using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.Threading.Tasks;

namespace GTX {
    internal sealed class InventoryAppraisal {
        public long Id { get; set; }
        public DateTime AppraisedAtUtc { get; set; }
        public decimal? EstimatedPrice { get; set; }
        public decimal SuggestedPrice { get; set; }
        public int Miles { get; set; }
        public string Zip { get; set; }
        public int Radius { get; set; }
        public string ReportJson { get; set; }
    }

    internal sealed class InventoryAppraisalStore : BaseService {
        internal HashSet<(string Stock, string Vin)> ReadSavedVehicleKeys() {
            using (var connection = new SqlConnection(connectionString))
            using (var command = new SqlCommand("SELECT DISTINCT Stock, Vin FROM dbo.InventoryAppraisals;", connection)) {
                connection.Open();
                using (var reader = command.ExecuteReader()) {
                    var keys = new HashSet<(string Stock, string Vin)>();
                    while (reader.Read()) keys.Add((reader.GetString(0), reader.GetString(1)));
                    return keys;
                }
            }
        }

        internal async Task<InventoryAppraisal> ReadSavedAsync(string stock, string vin, long? appraisalId) {
            NormalizeVehicleKey(ref stock, ref vin);
            const string select = @"
SELECT TOP (1) Id, AppraisedAtUtc, EstimatedPrice, SuggestedPrice, Miles, Zip, Radius, ReportJson
FROM dbo.InventoryAppraisals
WHERE Stock = @stock AND Vin = @vin";
            var sql = select + (appraisalId.HasValue ? " AND Id = @id;" : " ORDER BY AppraisedAtUtc DESC, Id DESC;");
            using (var connection = new SqlConnection(connectionString))
            using (var command = new SqlCommand(sql, connection)) {
                await connection.OpenAsync();
                AddVehicleParameters(command, stock, vin);
                if (appraisalId.HasValue) command.Parameters.Add("@id", SqlDbType.BigInt).Value = appraisalId.Value;
                return await ReadSingleReportAsync(command);
            }
        }

        public async Task<InventoryAppraisal[]> GetOrCreateAsync(string stock, string vin, bool requested, long? latestId, Func<Task<InventoryAppraisal>> quote) {
            NormalizeVehicleKey(ref stock, ref vin);
            if (quote == null) throw new ArgumentNullException(nameof(quote));

            using (var connection = new SqlConnection(connectionString)) {
                await connection.OpenAsync();
                var history = await ReadAsync(connection, stock, vin);
                if (!requested || LatestAppraisal(history)?.Id != latestId) return history.ToArray();

                return await WithVehicleLockAsync(connection, stock, vin, async () => {
                    // Another request may have saved the quote while this request waited.
                    var refreshedHistory = await ReadAsync(connection, stock, vin);
                    var latest = LatestAppraisal(refreshedHistory);
                    if (latest?.Id != latestId) return refreshedHistory.ToArray();

                    var appraisal = await quote();
                    if (appraisal != null && (latest == null || AppraisalChanged(latest, appraisal))) {
                        var saved = await InsertAsync(connection, stock, vin, appraisal);
                        refreshedHistory.Insert(0, saved);
                    }
                    return refreshedHistory.ToArray();
                }, waitForLock: !latestId.HasValue);
            }
        }

        internal async Task<InventoryAppraisal> GetOrCreateReportAsync(string stock, string vin, int miles, string zip, int radius, Func<Task<InventoryAppraisal>> quote) {
            NormalizeVehicleKey(ref stock, ref vin);
            if (quote == null) throw new ArgumentNullException(nameof(quote));

            using (var connection = new SqlConnection(connectionString)) {
                await connection.OpenAsync();
                var saved = await ReadReportAsync(connection, stock, vin, miles, zip, radius);
                if (saved != null) return saved;

                return await WithVehicleLockAsync(connection, stock, vin, async () => {
                    var report = await ReadReportAsync(connection, stock, vin, miles, zip, radius);
                    if (report != null) return report;

                    var appraisal = await quote();
                    if (string.IsNullOrWhiteSpace(appraisal?.ReportJson)) return null;
                    if (appraisal.Miles != miles || appraisal.Zip != zip || appraisal.Radius != radius)
                        throw new InvalidOperationException("The appraisal report does not match the requested scope.");

                    report = await InsertAsync(connection, stock, vin, appraisal);
                    report.ReportJson = appraisal.ReportJson;
                    return report;
                });
            }
        }

        private static void NormalizeVehicleKey(ref string stock, ref string vin) {
            stock = (stock ?? string.Empty).Trim().ToUpperInvariant();
            vin = (vin ?? string.Empty).Trim().ToUpperInvariant();
            if (stock.Length == 0 || stock.Length > 10) throw new ArgumentException("Invalid inventory stock.", nameof(stock));
            if (vin.Length != 17) throw new ArgumentException("Invalid inventory VIN.", nameof(vin));
        }

        private static InventoryAppraisal LatestAppraisal(List<InventoryAppraisal> history) {
            return history.Count == 0 ? null : history[0];
        }

        private static bool AppraisalChanged(InventoryAppraisal latest, InventoryAppraisal appraisal) {
            return latest.EstimatedPrice != RoundPrice(appraisal.EstimatedPrice)
                || latest.SuggestedPrice != RoundPrice(appraisal.SuggestedPrice)
                || latest.Miles != appraisal.Miles || latest.Zip != appraisal.Zip || latest.Radius != appraisal.Radius;
        }

        private static async Task<T> WithVehicleLockAsync<T>(SqlConnection connection, string stock, string vin, Func<Task<T>> action, bool waitForLock = true) {
            var resource = "GTX.InventoryAppraisals:" + stock + ":" + vin;
            await AcquireLockAsync(connection, resource, waitForLock);
            try {
                return await action();
            } finally {
                using (var release = new SqlCommand("EXEC sys.sp_releaseapplock @Resource = @resource, @LockOwner = N'Session';", connection)) {
                    release.Parameters.Add("@resource", SqlDbType.NVarChar, 255).Value = resource;
                    await release.ExecuteNonQueryAsync();
                }
            }
        }

        private static async Task AcquireLockAsync(SqlConnection connection, string resource, bool waitForLock) {
            using (var command = new SqlCommand(@"
DECLARE @result INT;
EXEC @result = sys.sp_getapplock @Resource = @resource, @LockMode = N'Exclusive',
    @LockOwner = N'Session', @LockTimeout = @lockTimeout;
SELECT @result;", connection)) {
                if (waitForLock) command.CommandTimeout = 80;
                command.Parameters.Add("@resource", SqlDbType.NVarChar, 255).Value = resource;
                command.Parameters.Add("@lockTimeout", SqlDbType.Int).Value = waitForLock ? 75000 : 0;
                if ((int)await command.ExecuteScalarAsync() < 0) {
                    throw new TimeoutException("Another appraisal is in progress for this inventory vehicle. Try again shortly.");
                }
            }
        }

        private static async Task<List<InventoryAppraisal>> ReadAsync(SqlConnection connection, string stock, string vin) {
            using (var command = new SqlCommand(@"
SELECT Id, AppraisedAtUtc, EstimatedPrice, SuggestedPrice, Miles, Zip, Radius
FROM dbo.InventoryAppraisals
WHERE Stock = @stock AND Vin = @vin
ORDER BY AppraisedAtUtc DESC, Id DESC;", connection)) {
                AddVehicleParameters(command, stock, vin);
                using (var reader = await command.ExecuteReaderAsync()) {
                    var history = new List<InventoryAppraisal>();
                    while (await reader.ReadAsync()) history.Add(ReadAppraisal(reader));
                    return history;
                }
            }
        }

        private static async Task<InventoryAppraisal> ReadReportAsync(SqlConnection connection, string stock, string vin, int miles, string zip, int radius) {
            using (var command = new SqlCommand(@"
SELECT TOP (1) Id, AppraisedAtUtc, EstimatedPrice, SuggestedPrice, Miles, Zip, Radius, ReportJson
FROM dbo.InventoryAppraisals
WHERE Stock = @stock AND Vin = @vin AND Miles = @miles AND Zip = @zip AND Radius = @radius AND ReportJson IS NOT NULL
ORDER BY AppraisedAtUtc DESC, Id DESC;", connection)) {
                AddVehicleParameters(command, stock, vin);
                AddScopeParameters(command, miles, zip, radius);
                return await ReadSingleReportAsync(command);
            }
        }

        private static async Task<InventoryAppraisal> ReadSingleReportAsync(SqlCommand command) {
            using (var reader = await command.ExecuteReaderAsync(CommandBehavior.SingleRow)) {
                if (!await reader.ReadAsync()) return null;
                var report = ReadAppraisal(reader);
                report.ReportJson = reader.IsDBNull(7) ? null : reader.GetString(7);
                return report;
            }
        }

        private static async Task<InventoryAppraisal> InsertAsync(SqlConnection connection, string stock, string vin, InventoryAppraisal appraisal) {
            using (var command = new SqlCommand(@"
INSERT dbo.InventoryAppraisals (Stock, Vin, EstimatedPrice, SuggestedPrice, Miles, Zip, Radius, ReportJson)
OUTPUT INSERTED.Id, INSERTED.AppraisedAtUtc, INSERTED.EstimatedPrice, INSERTED.SuggestedPrice,
    INSERTED.Miles, INSERTED.Zip, INSERTED.Radius
VALUES (@stock, @vin, @estimatedPrice, @suggestedPrice, @miles, @zip, @radius, @reportJson);", connection)) {
                AddVehicleParameters(command, stock, vin);
                AddPriceParameter(command, "@estimatedPrice", appraisal.EstimatedPrice);
                AddPriceParameter(command, "@suggestedPrice", appraisal.SuggestedPrice);
                AddScopeParameters(command, appraisal.Miles, appraisal.Zip, appraisal.Radius);
                command.Parameters.Add("@reportJson", SqlDbType.NVarChar, -1).Value = (object)appraisal.ReportJson ?? DBNull.Value;
                using (var reader = await command.ExecuteReaderAsync(CommandBehavior.SingleRow)) {
                    if (!await reader.ReadAsync()) throw new InvalidOperationException("The inventory appraisal could not be saved.");
                    return ReadAppraisal(reader);
                }
            }
        }

        private static void AddVehicleParameters(SqlCommand command, string stock, string vin) {
            command.Parameters.Add("@stock", SqlDbType.NVarChar, 10).Value = stock;
            command.Parameters.Add("@vin", SqlDbType.VarChar, 17).Value = vin;
        }

        private static void AddScopeParameters(SqlCommand command, int miles, string zip, int radius) {
            command.Parameters.Add("@miles", SqlDbType.Int).Value = miles;
            command.Parameters.Add("@zip", SqlDbType.VarChar, 5).Value = zip;
            command.Parameters.Add("@radius", SqlDbType.Int).Value = radius;
        }

        private static void AddPriceParameter(SqlCommand command, string name, decimal? price) {
            var parameter = command.Parameters.Add(name, SqlDbType.Decimal);
            parameter.Precision = 18;
            parameter.Scale = 2;
            parameter.Value = (object)RoundPrice(price) ?? DBNull.Value;
        }

        private static decimal? RoundPrice(decimal? price) {
            return price.HasValue ? decimal.Round(price.Value, 2, MidpointRounding.AwayFromZero) : (decimal?)null;
        }

        private static InventoryAppraisal ReadAppraisal(SqlDataReader reader) {
            return new InventoryAppraisal {
                Id = reader.GetInt64(0),
                AppraisedAtUtc = DateTime.SpecifyKind(reader.GetDateTime(1), DateTimeKind.Utc),
                EstimatedPrice = reader.IsDBNull(2) ? (decimal?)null : reader.GetDecimal(2),
                SuggestedPrice = reader.GetDecimal(3),
                Miles = reader.GetInt32(4),
                Zip = reader.GetString(5),
                Radius = reader.GetInt32(6)
            };
        }
    }
}
