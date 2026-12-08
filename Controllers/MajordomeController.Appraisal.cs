using GTX.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System;
using System.Data.SqlClient;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web;
using System.Web.Mvc;

namespace GTX.Controllers
{
    public partial class MajordomeController
    {
        public static string AppraisalDefaultZip => SiteProfileStore.Current.ZipCode;
        public static string AppraisalDefaultRadius => SiteProfileStore.Current.ResearchRadiusMiles.ToString(System.Globalization.CultureInfo.InvariantCulture);

        private static readonly HttpClient AppraisalClient = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
        {
            Timeout = TimeSpan.FromSeconds(70)
        };

        [HttpGet]
        public ActionResult Appraisal()
        {
            if (!CanUseAppraisal()) return new HttpStatusCodeResult(403);
            Response.Cache.SetNoStore();
            return View();
        }

        [HttpGet]
        public ActionResult Apprisal()
        {
            return RedirectToAction(nameof(Appraisal));
        }

        [HttpPost, AsyncTimeout(230000)]
        public async Task<ActionResult> AppraisalResearch(string vin, int? miles, string zip, int? radius,
            string stock = null, bool savedOnly = false, long? appraisalId = null)
        {
            var error = ValidateAppraisalRequest();
            if (error != null) return error;
            if (appraisalId.HasValue && (!savedOnly || appraisalId.Value <= 0))
                return AppraisalJson(400, new { message = "Select a valid saved appraisal." });

            var stockKey = (stock ?? "").Trim().ToUpperInvariant();
            var normalizedVin = (vin ?? "").Trim().ToUpperInvariant();
            if (savedOnly || stockKey.Length > 0)
            {
                if (!SiteAccess.Can(SiteAccess.Current(Request), MajordomeItem.Inventory))
                    return AppraisalJson(403, new { message = "Sign in with a role that has Inventory access." });
                var vehicle = stockKey.Length <= 10 ? FindCachedVehicleForStock(stockKey) : null;
                if (vehicle == null || !string.Equals(vehicle.VIN?.Trim(), normalizedVin, StringComparison.OrdinalIgnoreCase))
                    return AppraisalJson(404, new { message = "The selected stock and VIN no longer match. Reopen the vehicle and try again." });
            }

            if (savedOnly)
            {
                if (!Regex.IsMatch(normalizedVin, @"\A[A-HJ-NPR-Z0-9]{17}\z"))
                    return AppraisalJson(400, new { message = "This vehicle needs a valid VIN for an appraisal." });
                return await LoadSavedAppraisalResearchAsync(stockKey, normalizedVin, appraisalId);
            }

            var actualZip = string.IsNullOrWhiteSpace(zip) ? AppraisalDefaultZip : zip.Trim();
            var actualRadius = radius ?? SiteProfileStore.Current.ResearchRadiusMiles;
            var payload = new JObject { ["vin"] = vin, ["miles"] = miles, ["zip"] = actualZip, ["radius"] = actualRadius };
            if (stockKey.Length == 0) return await RequestAppraisalAsync("", payload, HttpMethod.Post);
            if (!Regex.IsMatch(normalizedVin, @"\A[A-HJ-NPR-Z0-9]{17}\z") || !miles.HasValue || miles < 0 || miles > 2000000
                || !Regex.IsMatch(actualZip, @"\A[0-9]{5}\z") || actualRadius < 1 || actualRadius > 500)
                return AppraisalJson(400, new { message = "Check the VIN, odometer mileage, ZIP and radius." });

            try
            {
                ActionResult upstreamResponse = null;
                var saved = await new InventoryAppraisalStore().GetOrCreateReportAsync(stockKey, normalizedVin, miles.Value, actualZip, actualRadius, async () =>
                {
                    var outcome = await FetchInventoryAppraisalAsync(normalizedVin, miles.Value, actualZip, actualRadius, includeMarketReport: true);
                    upstreamResponse = outcome.Response;
                    return outcome.Quote;
                });
                if (upstreamResponse != null) return upstreamResponse;
                if (saved == null) return AppraisalJson(502, new { message = "The appraisal report could not be loaded." });

                return SavedAppraisalResearchResponse(saved, JObject.Parse(saved.ReportJson));
            }
            catch (Exception ex) when (ex is SqlException || ex is TimeoutException || ex is JsonException)
            {
                return InventoryAppraisalStorageError(ex);
            }
        }

        private async Task<ActionResult> LoadSavedAppraisalResearchAsync(string stock, string vin, long? appraisalId)
        {
            try
            {
                var saved = await new InventoryAppraisalStore().ReadSavedAsync(stock, vin, appraisalId);
                if (saved == null)
                    return AppraisalJson(404, new { message = appraisalId.HasValue
                        ? "The selected saved appraisal is unavailable for this vehicle."
                        : "No saved appraisal is available for this vehicle." });

                var report = string.IsNullOrWhiteSpace(saved.ReportJson) ? new JObject() : JObject.Parse(saved.ReportJson);
                if (!(report["data"] is JObject))
                {
                    var data = new JObject { ["marketcheck_price"] = saved.SuggestedPrice };
                    if (saved.EstimatedPrice.HasValue) data["savedEstimatedPrice"] = saved.EstimatedPrice.Value;
                    report["data"] = data;
                }
                report["request"] = new JObject
                {
                    ["vin"] = vin, ["miles"] = saved.Miles, ["zip"] = saved.Zip,
                    ["radius"] = saved.Radius, ["dealer_type"] = "independent"
                };
                return SavedAppraisalResearchResponse(saved, report);
            }
            catch (Exception ex) when (ex is SqlException || ex is TimeoutException || ex is JsonException)
            {
                System.Diagnostics.Trace.TraceWarning("The saved appraisal could not be loaded: {0}", ex);
                return AppraisalJson(503, new { message = "The saved appraisal history is unavailable. Try again shortly." });
            }
        }

        private ActionResult SavedAppraisalResearchResponse(InventoryAppraisal saved, JObject report)
        {
            if (report["demand"] == null)
                report["demand"] = new JObject { ["status"] = "unavailable", ["message"] = "Local market demand is unavailable for this saved appraisal." };
            report["appraisedAtUtc"] = saved.AppraisedAtUtc;
            return AppraisalJson(200, report);
        }

        [HttpGet]
        public async Task<ActionResult> AppraisalQuota()
        {
            if (!CanUseAppraisal()) return AppraisalJson(403, new { message = "Sign in with a role that has Appraisal access." });
            var result = await MarketCheckQuotaReader.GetAsync();
            return AppraisalJson(200, new { result.Status, result.Quota });
        }

        [HttpPost]
        public async Task<ActionResult> AppraisalQuotaRefresh()
        {
            var error = ValidateAppraisalRequest();
            if (error != null) return error;
            var result = await MarketCheckQuotaReader.CheckLiveAsync();
            return AppraisalJson(200, new { result.Status, result.Quota });
        }

        [HttpPost, AsyncTimeout(155000)]
        public async Task<ActionResult> AppraisalEstimate(string stock, bool requested = false, long? latestId = null, string confirmedVin = null)
        {
            var error = ValidateAppraisalRequest();
            if (error != null) return error;
            if (!SiteAccess.Can(SiteAccess.Current(Request), MajordomeItem.Inventory))
                return AppraisalJson(403, new { message = "Sign in with a role that has Inventory access." });
            var stockKey = (stock ?? "").Trim().ToUpperInvariant();
            if (stockKey.Length == 0 || stockKey.Length > 10)
                return AppraisalJson(400, new { message = "Check the inventory stock number." });
            if (latestId <= 0)
                return AppraisalJson(400, new { message = "Reopen Price History before requesting another appraisal." });

            var vehicle = FindCachedVehicleForStock(stockKey);
            if (vehicle == null)
                return AppraisalJson(404, new { message = "This vehicle is no longer in inventory." });
            var vin = (vehicle.VIN ?? "").Trim().ToUpperInvariant();
            if (!Regex.IsMatch(vin, @"\A[A-HJ-NPR-Z0-9]{17}\z"))
                return AppraisalJson(400, new { message = "This vehicle needs a valid VIN for an appraisal." });
            if (requested && !string.Equals(vin, confirmedVin, StringComparison.OrdinalIgnoreCase))
                return AppraisalJson(409, new { message = "Reopen Price History and confirm the current VIN before appraising." });

            try
            {
                ActionResult appraisalError = null;
                var rows = await new InventoryAppraisalStore().GetOrCreateAsync(stockKey, vin, requested, latestId, async () =>
                {
                    var miles = vehicle.Mileage;
                    if (miles < 0 || miles > 2000000)
                    {
                        appraisalError = AppraisalJson(400, new { message = "Check the vehicle's odometer reading before appraising." });
                        return null;
                    }
                    var profile = SiteProfileStore.Current;
                    var outcome = await FetchInventoryAppraisalAsync(vin, miles, profile.ZipCode, profile.ResearchRadiusMiles, includeMarketReport: false);
                    appraisalError = outcome.Response;
                    return outcome.Quote;
                });
                return appraisalError ?? AppraisalJson(200, new
                {
                    appraisals = rows.Select(row => new
                    {
                        id = row.Id, appraisedAtUtc = row.AppraisedAtUtc, estimatedPrice = row.EstimatedPrice,
                        suggestedPrice = row.SuggestedPrice, miles = row.Miles
                    })
                });
            }
            catch (Exception ex) when (ex is SqlException || ex is TimeoutException)
            {
                return InventoryAppraisalStorageError(ex);
            }
        }

        private ActionResult InventoryAppraisalStorageError(Exception error)
        {
            if (error is TimeoutException)
                return AppraisalJson(409, new { message = "An appraisal is already running for this vehicle. Try again shortly." });
            Log(error);
            return AppraisalJson(503, new { message = "The saved appraisal history is unavailable. Try again shortly." });
        }

        private async Task<(InventoryAppraisal Quote, ActionResult Response)> FetchInventoryAppraisalAsync(
            string vin, int miles, string zip, int radius, bool includeMarketReport)
        {
            var scope = new JObject { ["vin"] = vin, ["miles"] = miles, ["zip"] = zip, ["radius"] = radius, ["dealer_type"] = "independent" };
            var path = includeMarketReport ? "" : BuildAppraisalEstimatePath(vin, miles, zip, radius);
            InventoryAppraisal quote = null;
            var response = await RequestAppraisalAsync(path, includeMarketReport ? scope : null,
                includeMarketReport ? HttpMethod.Post : HttpMethod.Get, result =>
                {
                    var data = includeMarketReport ? result["data"] as JObject : result;
                    quote = data == null ? null : ReadInventoryAppraisal(data, vin, miles, zip, radius);
                    if (quote == null)
                        return includeMarketReport ? AppraisalJson(200, result)
                            : AppraisalJson(422, new { message = "MarketCheck returned no usable appraisal estimate." });
                    var report = includeMarketReport ? result : new JObject { ["data"] = data, ["request"] = scope };
                    quote.ReportJson = report.ToString(Formatting.None);
                    return null;
                });
            return (quote, response);
        }

        private static InventoryAppraisal ReadInventoryAppraisal(JObject result, string vin, int miles, string zip, int radius)
        {
            var rawPrice = (string)(result["marketcheck_price"] as JValue);
            if (!decimal.TryParse(rawPrice, NumberStyles.Float, CultureInfo.InvariantCulture, out var suggestedPrice)
                || suggestedPrice < 0.01m || suggestedPrice > 9999999999999999.99m)
                return null;

            var comparables = (result["comparables"] as JObject)?["listings"] as JArray;
            var scope = new JObject { ["vin"] = vin, ["miles"] = miles, ["radius"] = radius };
            var selected = AppraisalComparableScope.Select(comparables, scope, "MarketCheck Current");
            var askingPrice = ((JArray)selected["listings"]).Where(row => !(bool)row["referenceOnly"])
                .Select(row => (decimal?)row["price"]).Average();
            return new InventoryAppraisal
            {
                SuggestedPrice = decimal.Round(suggestedPrice, 2, MidpointRounding.AwayFromZero),
                EstimatedPrice = askingPrice.HasValue ? decimal.Round(askingPrice.Value, 2, MidpointRounding.AwayFromZero) : (decimal?)null,
                Miles = miles, Zip = zip, Radius = radius
            };
        }

        private static string BuildAppraisalEstimatePath(string vin, int miles, string zip, int radius)
        {
            return FormattableString.Invariant($"/{vin}/json?miles={miles}&zip={Uri.EscapeDataString(zip ?? "")}&radius={radius}");
        }

        [HttpPost]
        public Task<ActionResult> AppraisalBid(decimal? expectedSellingPriceUsd, decimal? currentHammerBidUsd)
        {
            return SendAppraisalAsync("/auction-budget", new { expectedSellingPriceUsd, currentHammerBidUsd });
        }

        private bool CanUseAppraisal()
        {
            return SiteAccess.Can(SiteAccess.Current(Request), MajordomeItem.Appraisal);
        }

        private ActionResult ValidateAppraisalRequest()
        {
            if (!CanUseAppraisal()) return AppraisalJson(403, new { message = "Sign in with a role that has Appraisal access." });
            try
            {
                System.Web.Helpers.AntiForgery.Validate();
            }
            catch (HttpAntiForgeryException)
            {
                return AppraisalJson(403, new { message = "The appraisal form could not be verified. Refresh the page and try again." });
            }
            if (!ModelState.IsValid) return AppraisalJson(400, new { message = "Check the values and try again." });
            return null;
        }

        private Task<ActionResult> SendAppraisalAsync(string routeSuffix, object payload, HttpMethod method = null)
        {
            var error = ValidateAppraisalRequest();
            return error != null ? Task.FromResult(error) : RequestAppraisalAsync(routeSuffix, payload, method);
        }

        private async Task<ActionResult> RequestAppraisalAsync(string routeSuffix, object payload, HttpMethod method,
            Func<JObject, ActionResult> selectResult = null)
        {
            var key = ServiceConfiguration.Get("AutoDealer:ApiKey")?.Trim();
            var configuredUrl = ServiceConfiguration.Get("AutoDealer:AppraisalBaseUrl");
            if (string.IsNullOrWhiteSpace(key) || !Uri.TryCreate(configuredUrl, UriKind.Absolute, out var origin)
                || origin.Scheme != Uri.UriSchemeHttps || !string.IsNullOrEmpty(origin.UserInfo)
                || !string.IsNullOrEmpty(origin.Query) || !string.IsNullOrEmpty(origin.Fragment))
                return AppraisalJson(503, new { message = "AutoDealer.dev appraisal is not configured." });

            try
            {
                var url = new Uri(origin, "/api/service/price-research" + routeSuffix);
                using (var request = new HttpRequestMessage(method ?? HttpMethod.Post, url))
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
                    request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                    request.Headers.UserAgent.ParseAdd("GTXAutoGroup/1.0");
                    if (payload != null)
                    {
                        request.Headers.ExpectContinue = false;
                        request.Content = new StringContent(JsonConvert.SerializeObject(payload), Encoding.UTF8, "application/json");
                    }
                    using (var response = await AppraisalClient.SendAsync(request))
                    {
                        if (!response.IsSuccessStatusCode)
                        {
                            Response.AppendHeader("X-GTX-Appraisal-Error", "autodealer-http-" + (int)response.StatusCode);
                            switch (response.StatusCode)
                            {
                                case HttpStatusCode.BadRequest:
                                    return AppraisalJson(400, new { message = "Check your appraisal inputs and try again." });
                                case HttpStatusCode.Unauthorized:
                                case HttpStatusCode.Forbidden:
                                    return await AppraisalRejectionAsync(response);
                                case (HttpStatusCode)429:
                                    return AppraisalJson(429, new { message = "The AutoDealer.dev request limit has been reached." });
                                case HttpStatusCode.ServiceUnavailable:
                                    return AppraisalJson(503, new { message = "AutoDealer.dev reports that appraisal is unavailable. Check the MarketCheck configuration on AutoDealer.dev." });
                                case HttpStatusCode.GatewayTimeout:
                                    return AppraisalJson(504, new { message = "The appraisal request timed out. Please try again." });
                                default:
                                    return AppraisalJson(502, new { message = "AutoDealer.dev could not complete this appraisal request." });
                            }
                        }

                        var result = JObject.Parse(await response.Content.ReadAsStringAsync());
                        if (routeSuffix.Length == 0)
                        {
                            var data = result["data"] as JObject;
                            var scope = result["request"] as JObject;
                            if (data != null && scope != null) {
                                data["marketCheckReferences"] = await GetAppraisalReferencesAsync(origin, key, data, scope);
                            }
                            result = new JObject { ["data"] = data, ["demand"] = result["demand"], ["request"] = scope };
                        }
                        return selectResult != null ? selectResult(result) : AppraisalJson(200, result);
                    }
                }
            }
            catch (TaskCanceledException)
            {
                Response.AppendHeader("X-GTX-Appraisal-Error", "autodealer-timeout");
                return AppraisalJson(504, new { message = "The appraisal request timed out. Please try again." });
            }
            catch (HttpRequestException ex)
            {
                var cause = ex.InnerException as WebException ?? ex.GetBaseException() as WebException;
                Response.AppendHeader("X-GTX-Appraisal-Error", cause == null ? "autodealer-transport" : "autodealer-transport-" + cause.Status);
                return AppraisalJson(502, new { message = "The AutoDealer.dev appraisal service could not be reached." });
            }
            catch (JsonException)
            {
                Response.AppendHeader("X-GTX-Appraisal-Error", "autodealer-invalid-json");
                return AppraisalJson(502, new { message = "AutoDealer.dev returned an unreadable appraisal response." });
            }
        }

        private async Task<ActionResult> AppraisalRejectionAsync(HttpResponseMessage response)
        {
            string ray = null;
            if (response.Headers.TryGetValues("CF-Ray", out var rays))
            {
                ray = rays.FirstOrDefault(value => Regex.IsMatch(value, @"\A[0-9a-fA-F]{16}(?:-[A-Z]{3})?\z"));
                if (ray != null)
                    Response.AppendHeader("X-GTX-Appraisal-Upstream-Ray", ray);
            }

            var mediaType = response.Content?.Headers.ContentType?.MediaType;
            string code = null;
            if (string.Equals(mediaType, "application/json", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mediaType, "application/problem+json", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    var body = JObject.Parse(await response.Content.ReadAsStringAsync());
                    var token = (body["error"] as JObject)?["code"] ?? body["error_name"];
                    if (token?.Type == JTokenType.String && Regex.IsMatch((string)token, @"\A[a-z0-9_]{1,64}\z"))
                        code = (string)token;
                }
                catch (JsonException)
                {
                    // Keep the status visible even if the upstream error body is unreadable.
                }
            }

            if (code != null) Response.AppendHeader("X-GTX-Appraisal-Upstream-Code", code);
            var responseType = string.Equals(mediaType, "text/html", StringComparison.OrdinalIgnoreCase) ? "HTML response"
                : "no API error code";
            var details = code ?? responseType;
            if (ray != null) details += ", Ray ID " + ray;

            // Cloudflare can replace a 502 response and hide our diagnostic message.
            return AppraisalJson(424, new { message = $"AutoDealer.dev denied the appraisal request (HTTP {(int)response.StatusCode}, {details})." });
        }

        private static async Task<JObject> GetAppraisalReferencesAsync(Uri origin, string key, JObject data, JObject scope)
        {
            var current = (data["comparables"] as JObject)?["listings"] as JArray ?? new JArray();
            var recent = (data["recent_comparables"] as JObject)?["listings"] as JArray ?? new JArray();
            var selectedCurrent = AppraisalComparableScope.Select(current, scope, "MarketCheck Current");
            var selectedRecent = AppraisalComparableScope.Select(recent, scope, "MarketCheck Recent", 100);
            JObject expanded = null;
            if ((int)selectedCurrent["strictCount"] < 5 || (int)selectedRecent["strictCount"] < 5)
            {
                try
                {
                    using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30)))
                    using (var request = new HttpRequestMessage(HttpMethod.Post, new Uri(origin, "/api/service/price-research/auction-comparables")))
                    {
                        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
                        request.Headers.UserAgent.ParseAdd("GTXAutoGroup/1.0");
                        request.Headers.ExpectContinue = false;
                        request.Content = new StringContent(scope.ToString(Formatting.None), Encoding.UTF8, "application/json");
                        using (var response = await AppraisalClient.SendAsync(request, timeout.Token))
                            if (response.IsSuccessStatusCode)
                                expanded = JObject.Parse(await response.Content.ReadAsStringAsync());
                    }
                }
                catch (Exception ex) when (ex is HttpRequestException || ex is OperationCanceledException || ex is JsonException)
                {
                    // Original results remain usable when a wider search cannot complete.
                }
            }
            if (expanded != null)
            {
                selectedCurrent = AppraisalComparableScope.Select(new JArray(current.Concat(expanded["current"] as JArray ?? new JArray())), scope, "MarketCheck Current", (int?)expanded["currentRadiusLimit"] ?? 5000);
                selectedRecent = AppraisalComparableScope.Select(new JArray(recent.Concat(expanded["recent"] as JArray ?? new JArray())), scope, "MarketCheck Recent", 100);
            }
            else if ((int)selectedCurrent["strictCount"] < 5 || (int)selectedRecent["strictCount"] < 5)
            {
                selectedCurrent["note"] = (string)selectedCurrent["note"] + " The additional MarketCheck lookup was unavailable; showing the original provider results.";
                selectedRecent["note"] = (string)selectedRecent["note"] + " The additional MarketCheck lookup was unavailable; showing the original provider results.";
            }
            return new JObject
            {
                ["vehicle"] = expanded?["vehicle"], ["current"] = selectedCurrent, ["recent"] = selectedRecent
            };
        }

        private ActionResult AppraisalJson(int status, object value)
        {
            Response.Cache.SetCacheability(HttpCacheability.NoCache);
            Response.Cache.SetNoStore();
            Response.StatusCode = status;
            Response.TrySkipIisCustomErrors = true;
            return Content(JsonConvert.SerializeObject(value), "application/json", Encoding.UTF8);
        }
    }
}
