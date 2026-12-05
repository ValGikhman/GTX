using GTX.Helpers;
using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web;
using Vehicle = GTX.Models.GTX;

namespace GTX.Common
{
    public enum InventoryExportProvider
    {
        AutoRaptor
    }

    public sealed class InventoryExportVehicle
    {
        public Vehicle Vehicle { get; set; }
        public DateTime? EntryDate { get; set; }
        public IEnumerable<string> PhotoUrls { get; set; }
        public string PublicSiteUrl { get; set; }
    }

    public interface IInventoryExportFormat
    {
        string DisplayName { get; }
        string ContentType { get; }
        string GetFileName(DateTime date);
        byte[] Create(string dealerId, IEnumerable<InventoryExportVehicle> vehicles);
    }

    public sealed class InventoryExportValidationException : Exception
    {
        public InventoryExportValidationException(string message) : base(message) { }
    }

    public static class InventoryExports
    {
        public static IReadOnlyDictionary<InventoryExportProvider, IInventoryExportFormat> Formats { get; } =
            new ReadOnlyDictionary<InventoryExportProvider, IInventoryExportFormat>(
                new Dictionary<InventoryExportProvider, IInventoryExportFormat>
                {
                    { InventoryExportProvider.AutoRaptor, new AutoRaptorInventoryExport() }
                });
    }

    internal sealed class AutoRaptorInventoryExport : IInventoryExportFormat
    {
        private static readonly CultureInfo FeedCulture = CultureInfo.InvariantCulture;
        private static readonly string[] Headers =
        {
            "dealer_id", "vin", "stock_number", "year", "make", "model", "trim", "model_number", "mileage",
            "exterior_color", "interior_color", "options", "list_price", "balance", "base_retail_price",
            "invoice_price", "destination_charge", "new_or_used", "is_new", "is_used", "description",
            "transmission", "entry_date", "days_in_inventory", "status", "lot", "photo_urls", "public_site_url"
        };
        private static readonly string[] ArrivalDateFormats = { "M/d/yy", "M/d/yyyy", "yyyy-MM-dd", "yyyyMMdd" };
        private static readonly char[] CsvSpecialCharacters = { ',', '"', '\r', '\n' };
        private static readonly Regex VinPattern = new Regex(@"\A[A-Za-z0-9]{1,17}\z");
        private static readonly Regex SafeStockLabel = new Regex(@"\A[A-Za-z0-9_-]+\z");
        private static readonly Regex HtmlTags = new Regex(@"<!--[\s\S]*?-->|<(?:[^<>""']|""[^""]*""|'[^']*')+>");
        private static readonly Regex RepeatedSpaces = new Regex(" {2,}");
        private static readonly Regex DescriptionSentenceEnd = new Regex(@"[.!?]+[""')\]]*(?= |$)");
        private static readonly Regex DescriptionAbbreviation = new Regex(
            @"\b(?:(?:Mr|Mrs|Ms|Dr|St|No|vs)\.|(?:[A-Za-z]\.){2,})\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        public string DisplayName => "AutoRaptor";
        public string ContentType => "text/csv; charset=us-ascii";

        public string GetFileName(DateTime date)
        {
            return "vehicles.csv";
        }

        public byte[] Create(string dealerId, IEnumerable<InventoryExportVehicle> vehicles)
        {
            dealerId = (dealerId ?? string.Empty).Trim();
            if (!IsRequiredAsciiText(dealerId, 50))
            {
                throw new InventoryExportValidationException("Enter an AutoRaptor dealer ID of 1 to 50 ASCII characters.");
            }

            if (vehicles == null)
            {
                throw new InventoryExportValidationException("Inventory is unavailable. Try the export again.");
            }

            var csv = new StringBuilder();
            WriteRow(csv, Headers);
            var vehicleNumber = 0;
            foreach (var item in vehicles)
            {
                vehicleNumber++;
                WriteRow(csv, MapVehicle(dealerId, item, vehicleNumber));
            }

            return Encoding.ASCII.GetBytes(csv.ToString());
        }

        private static string[] MapVehicle(string dealerId, InventoryExportVehicle item, int vehicleNumber)
        {
            var vehicle = item?.Vehicle;
            var stock = (vehicle?.Stock ?? string.Empty).Trim();
            var vin = (vehicle?.VIN ?? string.Empty).Trim();
            var vehicleLabel = SafeStockLabel.IsMatch(stock) && stock.Length <= 25
                ? "Stock " + stock
                : "Vehicle " + vehicleNumber.ToString(FeedCulture);

            if (!IsRequiredAsciiText(stock, 25))
            {
                throw new InventoryExportValidationException(vehicleLabel + " needs a stock number of 1 to 25 ASCII characters.");
            }

            if (!VinPattern.IsMatch(vin))
            {
                throw new InventoryExportValidationException(vehicleLabel + " needs a VIN of 1 to 17 letters or digits.");
            }

            var listedPrice = vehicle.InternetPrice > 0 ? vehicle.InternetPrice : vehicle.RetailPrice;
            var options = string.Join(", ", (vehicle.Features ?? string.Empty)
                .Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(option => option.Trim())
                .Where(option => option.Length > 0)
                .Distinct(StringComparer.OrdinalIgnoreCase));
            var photos = (item.PhotoUrls ?? Enumerable.Empty<string>())
                .Select(PublicUrl)
                .Where(url => !string.IsNullOrEmpty(url))
                .Distinct(StringComparer.Ordinal);

            return new[]
            {
                dealerId,
                vin.ToUpperInvariant(),
                stock,
                vehicle.Year > 0 ? vehicle.Year.ToString(FeedCulture) : string.Empty,
                FeedText(vehicle.Make, 50),
                FeedText(vehicle.Model, 100),
                FeedText(vehicle.VehicleStyle, 25),
                string.Empty, // model_number
                vehicle.Mileage >= 0 ? vehicle.Mileage.ToString(FeedCulture) : string.Empty,
                FeedText(vehicle.Color, 100),
                FeedText(vehicle.Color2, 100),
                FeedText(options, 500),
                listedPrice > 0 ? listedPrice.ToString("0.00", FeedCulture) : string.Empty,
                string.Empty, // balance
                string.Empty, // base_retail_price (MSRP)
                string.Empty, // invoice_price
                string.Empty, // destination_charge
                "used", // new_or_used
                string.Empty, // is_new
                string.Empty, // is_used
                Description(vehicle.Story?.HtmlContent),
                Transmission(vehicle),
                EntryDate(item.EntryDate, vehicle.ArrivalDate),
                string.Empty, // days_in_inventory
                string.Empty, // status
                FeedText(vehicle.LocationCode, 20),
                string.Join(" ", photos),
                PublicUrl(item.PublicSiteUrl)
            };
        }

        private static bool IsRequiredAsciiText(string value, int maxLength)
        {
            return value.Length > 0 && value.Length <= maxLength && value.All(character => character >= ' ' && character <= '~');
        }

        private static string EntryDate(DateTime? entryDate, string arrivalDate)
        {
            if (entryDate.HasValue && entryDate.Value != DateTime.MinValue)
            {
                return entryDate.Value.ToString("MM/dd/yyyy", FeedCulture);
            }

            return DateTime.TryParseExact(arrivalDate?.Trim(), ArrivalDateFormats, FeedCulture, DateTimeStyles.None, out var parsed)
                ? parsed.ToString("MM/dd/yyyy", FeedCulture)
                : string.Empty;
        }

        private static string Description(string html)
        {
            const int maxLength = 255;
            var safeHtml = SecuritySanitizer.SanitizeRichHtml(html);
            var description = NormalizeFeedText(HttpUtility.HtmlDecode(HtmlTags.Replace(safeHtml, " ")));
            if (description.Length <= maxLength) return description;

            var sentenceEnd = 0;
            foreach (Match match in DescriptionSentenceEnd.Matches(description))
            {
                var end = match.Index + match.Length;
                if (end > maxLength) break;
                if (match.Value == "." && DescriptionAbbreviation.IsMatch(description.Substring(0, end))) continue;
                sentenceEnd = end;
            }

            if (sentenceEnd > 0) return description.Substring(0, sentenceEnd);
            var wordEnd = description.LastIndexOf(' ', maxLength);
            return description.Substring(0, wordEnd > 0 ? wordEnd : maxLength);
        }

        private static string Transmission(Vehicle vehicle)
        {
            var code = (vehicle.Transmission ?? string.Empty).Trim();
            var name = code.Equals("C", StringComparison.OrdinalIgnoreCase) ? "CVT" : Vehicle.WordIt(code.ToUpperInvariant());
            if (string.IsNullOrEmpty(name)) return string.Empty;

            return FeedText(vehicle.TransmissionSpeed > 0
                ? vehicle.TransmissionSpeed.ToString(FeedCulture) + "-Speed " + name
                : name, 25);
        }

        private static string FeedText(string value, int maxLength)
        {
            var result = NormalizeFeedText(value);
            return result.Length > maxLength ? result.Substring(0, maxLength).TrimEnd() : result;
        }

        private static string NormalizeFeedText(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return string.Empty;

            var normalized = value.Normalize(NormalizationForm.FormD)
                .Replace('\u2018', '\'').Replace('\u2019', '\'')
                .Replace('\u201c', '"').Replace('\u201d', '"')
                .Replace('\u2013', '-').Replace('\u2014', '-')
                .Replace("\u2026", "...");
            var text = new StringBuilder(normalized.Length);
            foreach (var character in normalized)
            {
                if (char.GetUnicodeCategory(character) == UnicodeCategory.NonSpacingMark) continue;
                if (char.IsWhiteSpace(character)) text.Append(' ');
                else if (!char.IsControl(character)) text.Append(character);
            }

            return RepeatedSpaces.Replace(text.ToString(), " ").Trim();
        }

        private static string PublicUrl(string value)
        {
            if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
                (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp) ||
                !string.IsNullOrEmpty(uri.UserInfo))
            {
                return string.Empty;
            }

            return new UriBuilder(uri) { Host = uri.IdnHost }.Uri.AbsoluteUri;
        }

        private static void WriteRow(StringBuilder csv, IEnumerable<string> fields)
        {
            csv.Append(string.Join(",", fields.Select(EscapeCsv)));
            csv.Append("\r\n");
        }

        private static string EscapeCsv(string value)
        {
            return value.IndexOfAny(CsvSpecialCharacters) >= 0
                ? "\"" + value.Replace("\"", "\"\"") + "\""
                : value;
        }
    }
}
