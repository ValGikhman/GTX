using Common;
using Services;
using System;
using System.Collections.Generic;
using System.Data.Linq.Mapping;
using System.Linq;

namespace GTX {
    internal sealed class InventoryEntryDateStore : BaseService {
        [Table(Name = "dbo.InventoryVehicles")]
        internal sealed class EntryEvent {
            [Column(IsPrimaryKey = true)] public long Id { get; set; }
            [Column] public string Stock { get; set; }
            [Column] public string VIN { get; set; }
            [Column] public int Status { get; set; }
            [Column] public DateTime DateCreated { get; set; }
        }

        internal Dictionary<string, DateTime> Read(IEnumerable<GTXDTO> vehicles) {
            if (vehicles == null) throw new ArgumentNullException(nameof(vehicles));

            var vinsByStock = vehicles
                .Where(vehicle => vehicle != null && !string.IsNullOrWhiteSpace(vehicle.Stock) && !string.IsNullOrWhiteSpace(vehicle.VIN))
                .GroupBy(vehicle => StockKey(vehicle.Stock), StringComparer.OrdinalIgnoreCase)
                .Where(group => group.Select(vehicle => vehicle.VIN.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).Count() == 1)
                .ToDictionary(group => group.Key, group => group.First().VIN.Trim(), StringComparer.OrdinalIgnoreCase);
            var stocks = vinsByStock.Keys.ToArray();
            var dates = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
            if (stocks.Length == 0) return dates;

            using (var db = new gtxDataContext(connectionString)) {
                const int batchSize = 500;
                var history = db.GetTable<EntryEvent>();
                for (var offset = 0; offset < stocks.Length; offset += batchSize) {
                    var batch = stocks.Skip(offset).Take(batchSize).ToArray();
                    // Unchanged inventory imports cannot start a new inventory stint.
                    var rows = history.Where(row => row.Stock != null && row.Status != (int)InventoryUploadStatus.Current &&
                            batch.Contains(row.Stock.Trim().ToUpper()))
                        .ToArray();

                    foreach (var group in rows.GroupBy(row => StockKey(row.Stock))) {
                        if (!vinsByStock.TryGetValue(group.Key, out var vin)) continue;

                        var date = SelectEntryDate(group, vin);
                        if (date.HasValue) dates[group.Key] = date.Value;
                    }
                }
            }
            return dates;
        }

        internal static DateTime? SelectEntryDate(IEnumerable<EntryEvent> events, string vin) {
            DateTime? firstMatchingUpdate = null;
            // Audit row IDs also order manual changes appended to an existing batch.
            foreach (var row in events.OrderByDescending(row => row.Id)) {
                if (row.Status == (int)InventoryUploadStatus.Remove || string.IsNullOrWhiteSpace(row.VIN)) return null;

                if (!string.Equals(row.VIN.Trim(), vin, StringComparison.OrdinalIgnoreCase)) {
                    // A VIN change can introduce a different vehicle under the same stock number.
                    return firstMatchingUpdate;
                }

                var recordedAt = row.DateCreated == DateTime.MinValue
                    ? (DateTime?)null
                    : DateTime.SpecifyKind(row.DateCreated, DateTimeKind.Utc);
                if (row.Status == (int)InventoryUploadStatus.Insert) return recordedAt;
                if (row.Status == (int)InventoryUploadStatus.Update) firstMatchingUpdate = recordedAt;
            }

            return null;
        }

        private static string StockKey(string stock) {
            return stock.Trim().ToUpperInvariant();
        }
    }
}
