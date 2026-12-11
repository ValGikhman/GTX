using GTX.Common;
using GTX.Helpers;
using GTX.Models;
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Authentication;
using System.Web.Mvc;

namespace GTX.Controllers {
    public partial class InventoryManagementController {
        private const string ExportFileNameHeader = "X-Inventory-Export-FileName";
        private static readonly TimeZoneInfo ExportTimeZone = TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time");
        private static readonly Uri PublicInventorySite = new Uri(SitemapWriter.BaseUrl);

        private static DateTime InventoryExportDate() {
            return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, ExportTimeZone).Date;
        }

        private static InventoryExportOption[] InventoryExportOptions() {
            var date = InventoryExportDate();
            return InventoryExports.Formats.Select(entry => new InventoryExportOption {
                Provider = entry.Key,
                Name = entry.Value.DisplayName,
                FileName = entry.Value.GetFileName(date),
                ContentType = entry.Value.ContentType,
                DeliveryAvailable = InventoryExportDelivery.ForProvider(entry.Key) != null
            }).ToArray();
        }

        [HttpPost, ValidateAntiForgeryToken]
        public ActionResult ExportInventory(InventoryExportProvider? provider, string destination) {
            Response.Cache.SetNoStore();
            if (!provider.HasValue || !InventoryExports.Formats.TryGetValue(provider.Value, out var format))
                return ExportError(400, "Choose an inventory export provider.");
            if (destination != "Download" && destination != "Provider")
                return ExportError(400, "Choose an inventory export destination.");

            var delivery = destination == "Provider" ? InventoryExportDelivery.ForProvider(provider.Value) : null;
            if (destination == "Provider" && delivery == null)
                return ExportError(409, "Direct delivery is unavailable. Check the provider settings in Majordome Services.");

            var date = InventoryExportDate();
            var fileName = format.GetFileName(date);
            byte[] content;
            try {
                var inventory = InventoryService.GetInventory(includeHiddenInventory: false, includeDataOneContent: false).vehicles;
                if (inventory == null) return ExportError(503, "Inventory is unavailable. Try the export again.");
                var entryDates = new InventoryEntryDateStore().Read(inventory);
                var vehicles = DecideImages(Models.GTX.ToGTX(inventory));
                var rows = vehicles.Select(vehicle => new InventoryExportVehicle {
                    Vehicle = vehicle,
                    EntryDate = entryDates.TryGetValue((vehicle.Stock ?? string.Empty).Trim(), out var entryDate)
                        ? TimeZoneInfo.ConvertTimeFromUtc(entryDate, ExportTimeZone).Date
                        : (DateTime?)null,
                    PhotoUrls = vehicle.Images
                        .Where(image => image != null && !string.IsNullOrWhiteSpace(image.Source) &&
                            image.Source.IndexOf("no-image", StringComparison.OrdinalIgnoreCase) < 0)
                        .Select(image => new Uri(PublicInventorySite,
                            InventoryImageUrl.Build(image.Source, string.IsNullOrWhiteSpace(image.Stock) ? vehicle.Stock : image.Stock,
                                InventoryImageVariant.Detail)).AbsoluteUri),
                    PublicSiteUrl = new Uri(PublicInventorySite, Url.Action("Details", "Inventory", new { stock = vehicle.Stock?.Trim() })).AbsoluteUri
                });
                var dealerId = ServiceConfiguration.Get(provider.Value + ":InventoryDealerId");
                content = format.Create(dealerId, rows);
            }
            catch (InventoryExportValidationException ex) {
                return ExportError(422, ex.Message);
            }
            catch (Exception ex) {
                Trace.TraceError("Inventory export generation failed: {0}", ex);
                return ExportError(500, "The inventory file could not be created. Please try again.");
            }

            if (delivery == null) {
                Response.AppendHeader(ExportFileNameHeader, fileName);
                return File(content, format.ContentType, fileName);
            }

            try {
                if (!delivery.Send(content, fileName)) {
                    return ExportError(502, format.DisplayName + " accepted " + fileName + ". GTX could not verify the published file.");
                }
                var message = string.Format(CultureInfo.InvariantCulture, "{0} sent to {1} and verified ({2:N0} bytes).",
                    fileName, format.DisplayName, content.LongLength);
                return Json(new { success = true, message });
            }
            catch (Exception ex) when (ex is WebException || ex is IOException || ex is AuthenticationException) {
                var webError = ex as WebException;
                var ftpResponse = webError?.Response as FtpWebResponse;
                Trace.TraceError("Inventory export delivery to {0} failed. Error type: {1}. Network status: {2}. FTP status: {3}.", provider, ex.GetType().Name, webError?.Status, ftpResponse?.StatusCode);
                webError?.Response?.Dispose();
                return ExportError(502, "Delivery could not be confirmed. Check the provider connection and feed permissions.");
            }
        }

        private JsonResult ExportError(int statusCode, string message) {
            Response.StatusCode = statusCode;
            Response.TrySkipIisCustomErrors = true;
            return Json(new { success = false, message });
        }
    }
}
