using GTX.Common;
using GTX.Models;
using System;
using System.Data.SqlClient;
using System.Diagnostics;
using System.Globalization;
using System.Threading.Tasks;
using System.Web.Mvc;
using NodaTime;

namespace GTX.Controllers
{
    public partial class MajordomeController
    {
        [HttpGet]
        public async Task<ActionResult> SessionAcquisition(string startDate, string endDate, string trafficChannel = null,
            string browser = null, string deviceType = null, string country = null, string timeZone = null)
        {
            ViewBag.Title = "Session Acquisition";
            Response.Cache.SetNoStore();

            browser = string.IsNullOrWhiteSpace(browser) ? null : browser.Trim();
            country = string.IsNullOrWhiteSpace(country) ? null : country.Trim();
            var filtered = trafficChannel != null || browser != null || deviceType != null || country != null;
            var reportTimeZone = SessionAcquisitionReportStore.ResolveTimeZone(timeZone);
            var today = SystemClock.Instance.GetCurrentInstant().InZone(reportTimeZone).Date.ToDateTimeUnspecified();
            var hasEnd = TryReadAcquisitionDate(endDate, today, out var end);
            var hasStart = TryReadAcquisitionDate(startDate, today.AddDays(-29), out var start);
            var model = new SessionAcquisitionReportModel
            {
                StartDate = start,
                EndDate = end,
                TimeZoneId = reportTimeZone.Id
            };

            if (!hasStart || !hasEnd || start > end || end == DateTime.MaxValue.Date)
            {
                if (filtered) return new HttpStatusCodeResult(400);
                model.Error = "Enter a valid date range. The start date must be on or before the end date.";
                return SessionAcquisitionError(model, 400);
            }
            if (trafficChannel != null && trafficChannel != "google_ads" && trafficChannel != "meta" && trafficChannel != "other")
                return new HttpStatusCodeResult(400);
            if (!ValidAcquisitionFacets(browser, deviceType, country)) return new HttpStatusCodeResult(400);

            try
            {
                var report = await new SessionAcquisitionReportStore().GetAsync(start, end, trafficChannel, browser, deviceType, country, reportTimeZone.Id);
                if (filtered) return PartialView("_SessionAcquisitionRows", report);
                return View(report);
            }
            catch (Exception ex) when (ex is SqlException || ex is InvalidOperationException)
            {
                var errorNumber = (ex as SqlException)?.Number;
                Trace.TraceWarning("Unable to load session acquisition ({0}, SQL error {1}).", ex.GetType().Name, errorNumber);
                if (filtered) return new HttpStatusCodeResult(503);
                if (errorNumber == 208) model.Error = "Session logging needs to be set up in this database.";
                else if (errorNumber == 207) model.Error = "Session logging needs a database update.";
                else model.Error = "The session report is temporarily unavailable. Try again shortly.";
                return SessionAcquisitionError(model, 503);
            }
        }

        [HttpGet, RequireAdminRole(RequireMajordome = true)]
        public async Task<ActionResult> SessionAcquisitionDetails(Guid? eventId, int page = 1,
            string browser = null, string deviceType = null, string country = null, string timeZone = null)
        {
            Response.Cache.SetNoStore();
            browser = string.IsNullOrWhiteSpace(browser) ? null : browser.Trim();
            country = string.IsNullOrWhiteSpace(country) ? null : country.Trim();
            if (!ModelState.IsValid || !eventId.HasValue || eventId.Value == Guid.Empty || page < 1 ||
                !ValidAcquisitionFacets(browser, deviceType, country))
                return new HttpStatusCodeResult(400);

            try
            {
                var details = await new SessionAcquisitionReportStore().GetDetailsAsync(eventId.Value, page, browser, deviceType, country, timeZone);
                if (details == null) return HttpNotFound();
                return PartialView("_SessionAcquisitionDetails", details);
            }
            catch (Exception ex) when (ex is SqlException || ex is InvalidOperationException)
            {
                var errorNumber = (ex as SqlException)?.Number;
                Trace.TraceWarning("Unable to load session acquisition details ({0}, SQL error {1}).", ex.GetType().Name, errorNumber);
                return new HttpStatusCodeResult(503);
            }
        }

        private static bool ValidAcquisitionFacets(string browser, string deviceType, string country)
        {
            return (browser == null || browser.Length <= 64) && (country == null || country.Length <= 128) &&
                (deviceType == null || deviceType == "Mobile" ||
                deviceType == "Desktop" || deviceType == "Tablet" || deviceType == "Unknown");
        }

        private ActionResult SessionAcquisitionError(SessionAcquisitionReportModel model, int statusCode)
        {
            Response.StatusCode = statusCode;
            Response.TrySkipIisCustomErrors = true;
            return View(model);
        }

        private static bool TryReadAcquisitionDate(string value, DateTime defaultDate, out DateTime result)
        {
            result = defaultDate;
            if (string.IsNullOrEmpty(value)) return true;
            if (!DateTime.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed)) return false;
            result = parsed;
            return true;
        }
    }
}
