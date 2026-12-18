using GTX.Common;
using GTX.Helpers;
using GTX.Models;
using System;
using System.Configuration;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using System.Web.Hosting;
using System.Web.Mvc;

namespace GTX.Controllers {
    public partial class InventoryManagementController {
        private const string ExportFileNameHeader = "X-Inventory-Export-FileName";
        private static readonly TimeZoneInfo ExportTimeZone = TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time");
        private static readonly Uri PublicInventorySite = new Uri(SitemapWriter.BaseUrl);

        protected override void OnActionExecuting(ActionExecutingContext filterContext) {
            var action = filterContext.ActionDescriptor.ActionName;
            if (action != nameof(ExportInventory) && action != nameof(InventoryDeliveryStatus))
                base.OnActionExecuting(filterContext);
        }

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
        public ActionResult ExportInventory(InventoryExportProvider? provider, string destination, Guid? deliveryId = null) {
            Response.Cache.SetNoStore();
            if (!provider.HasValue || !InventoryExports.Formats.TryGetValue(provider.Value, out var format))
                return ExportError(400, "Choose an inventory export provider.");
            if (destination != "Download" && destination != "Provider")
                return ExportError(400, "Choose an inventory export destination.");
            var sendToProvider = destination == "Provider";
            if (sendToProvider && (!ModelState.IsValidField(nameof(deliveryId)) || deliveryId == Guid.Empty))
                return ExportError(400, "A valid delivery ID is required.");

            var owner = sendToProvider ? DeliveryOwner() : null;
            if (sendToProvider && deliveryId.HasValue) {
                var existing = InventoryDeliveryJobs.ReadForStart(deliveryId.Value, owner, provider.Value);
                if (existing.Found) return DeliveryStartStatus(existing.Receipt, existing.Step);
            }

            InventoryExportDelivery delivery;
            try {
                ServiceConfiguration.Read();
                delivery = sendToProvider ? InventoryExportDelivery.ForProvider(provider.Value) : null;
            }
            catch (Exception ex) when (ex is ConfigurationErrorsException || ex is IOException || ex is UnauthorizedAccessException) {
                Trace.TraceError("Inventory export service settings are temporarily unavailable.");
                return ExportError(503, "Service settings are temporarily unavailable.");
            }
            if (sendToProvider && delivery == null)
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

            var providerName = format.DisplayName;
            Func<Action<string>, InventoryDeliveryReceipt> send = reportProgress =>
                DeliverInventory(delivery, content, fileName, providerName, reportProgress);
            if (deliveryId.HasValue) {
                var receipt = InventoryDeliveryJobs.Start(deliveryId.Value, owner, provider.Value,
                    HostingEnvironment.QueueBackgroundWorkItem, send);
                return DeliveryStartStatus(receipt);
            }

            var completed = InventoryDeliveryJobs.Start(Guid.NewGuid(), owner, provider.Value,
                work => work(CancellationToken.None), send);
            return completed != null && !completed.Success ? ExportError(502, completed.Message) : DeliveryStatus(completed);
        }

        [HttpPost, ValidateAntiForgeryToken]
        public ActionResult InventoryDeliveryStatus(Guid? deliveryId) {
            Response.Cache.SetNoStore();
            if (!deliveryId.HasValue || deliveryId.Value == Guid.Empty)
                return ExportError(400, "A delivery ID is required.");

            var status = InventoryDeliveryJobs.Read(deliveryId.Value, DeliveryOwner());
            return status.Found ? DeliveryStatus(status.Receipt, status.Step) : Json(new { pending = false, missing = true });
        }

        private string DeliveryOwner() => Session.SessionID + ":" + SiteAccess.Current(Request)?.Id;

        private JsonResult DeliveryStartStatus(InventoryDeliveryReceipt receipt, string step = null) {
            if (receipt == null) Response.StatusCode = 202;
            return DeliveryStatus(receipt, step);
        }

        private JsonResult DeliveryStatus(InventoryDeliveryReceipt receipt, string step = null) {
            return receipt == null
                ? Json(new { pending = true, message = step })
                : Json(new { pending = false, success = receipt.Success, message = receipt.Message });
        }

        private static InventoryDeliveryReceipt DeliverInventory(InventoryExportDelivery delivery, byte[] content, string fileName, string providerName, Action<string> reportProgress) {
            switch (delivery.Send(content, fileName, reportProgress)) {
                case InventoryDeliveryResult.AlreadyPublished:
                    return new InventoryDeliveryReceipt(true, string.Format(CultureInfo.InvariantCulture,
                        "{0} is already current at {1} and verified ({2:N0} bytes).", fileName, providerName, content.LongLength));
                case InventoryDeliveryResult.Published:
                    return new InventoryDeliveryReceipt(true, string.Format(CultureInfo.InvariantCulture,
                        "{0} sent to {1} and verified ({2:N0} bytes).", fileName, providerName, content.LongLength));
                case InventoryDeliveryResult.PublishedNotVerified:
                    return new InventoryDeliveryReceipt(true, providerName + " accepted " + fileName + ". GTX could not retrieve it for verification.");
                case InventoryDeliveryResult.PublishedFileMismatch:
                    return new InventoryDeliveryReceipt(false, providerName + " accepted " + fileName + ". The file read back from the provider differs from the exported inventory.");
                case InventoryDeliveryResult.UploadFailed:
                    return new InventoryDeliveryReceipt(false, "The temporary upload to " + providerName + " failed. Check the provider connection and feed permissions.");
                case InventoryDeliveryResult.StagingVerificationFailed:
                    return new InventoryDeliveryReceipt(false, "GTX could not verify the temporary upload. Delivery stopped before publishing " + fileName + ".");
                default:
                    return new InventoryDeliveryReceipt(false, "Publishing " + fileName + " could not be confirmed. Check the provider feed before sending again.");
            }
        }

        private JsonResult ExportError(int statusCode, string message) {
            Response.StatusCode = statusCode;
            Response.TrySkipIisCustomErrors = true;
            return Json(new { success = false, message });
        }
    }
}
