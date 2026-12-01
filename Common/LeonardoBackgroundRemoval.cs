using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System;
using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace GTX.Common {
    internal sealed class LeonardoBackgroundRemoval {
        internal const int MaxInlineImageBytes = 7 * 1024 * 1024;
        private const string Endpoint = "https://cloud.leonardo.ai/api/rest/v2/generationssync";
        private const string AccountEndpoint = "https://cloud.leonardo.ai/api/rest/v1/me";
        internal static readonly LeonardoBackgroundRemoval Instance = new LeonardoBackgroundRemoval(
            new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) {
                Timeout = TimeSpan.FromSeconds(45),
                MaxResponseContentBufferSize = 128 * 1024 * 1024
            });

        private readonly HttpClient client;

        internal LeonardoBackgroundRemoval(HttpClient client) {
            this.client = client;
        }

        internal async Task<decimal?> GetAvailableCreditsAsync(string apiKey) {
            using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8)))
            using (var request = new HttpRequestMessage(HttpMethod.Get, AccountEndpoint)) {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey.Trim());
                using (var response = await client.SendAsync(request, timeout.Token).ConfigureAwait(false)) {
                    response.EnsureSuccessStatusCode();
                    var payload = JObject.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                    var details = (payload["user_details"] as JArray)?.First as JObject;
                    if (details == null) {
                        throw new RequestException("Leonardo did not return API account details.");
                    }

                    var paid = ReadCreditCount(details["apiPaidTokens"]);
                    var subscription = ReadCreditCount(details["apiSubscriptionTokens"]);
                    return paid.HasValue || subscription.HasValue
                        ? (paid ?? 0m) + (subscription ?? 0m)
                        : (decimal?)null;
                }
            }
        }

        private static decimal? ReadCreditCount(JToken value) {
            return long.TryParse((string)(value as JValue), NumberStyles.Integer, CultureInfo.InvariantCulture, out var count)
                ? (decimal?)count
                : null;
        }

        internal async Task<Preview> GenerateAsync(string apiKey, string imageUrl, byte[] imageBytes) {
            var image = imageUrl == null
                ? new JObject { ["type"] = "BASE64", ["data"] = Convert.ToBase64String(imageBytes) }
                : new JObject { ["type"] = "URL", ["url"] = imageUrl };
            var body = new JObject {
                ["model"] = "remove-bg",
                ["ephemeral"] = true,
                ["public"] = false,
                ["parameters"] = new JObject {
                    ["size"] = "auto",
                    ["type"] = "car",
                    ["shadow_type"] = "car",
                    ["shadow_opacity"] = 80,
                    ["bg_color"] = "d9dde2",
                    ["format"] = "png",
                    ["guidances"] = new JObject {
                        ["image_reference"] = new JArray(new JObject { ["image"] = image })
                    }
                }
            };

            JObject payload;
            using (var request = new HttpRequestMessage(HttpMethod.Post, Endpoint)) {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey.Trim());
                request.Content = new StringContent(body.ToString(Formatting.None), Encoding.UTF8, "application/json");
                using (var response = await client.SendAsync(request).ConfigureAwait(false)) {
                    var responseText = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                    try {
                        payload = JObject.Parse(responseText);
                    }
                    catch (JsonException) {
                        if (!response.IsSuccessStatusCode) {
                            throw new RequestException((int)response.StatusCode);
                        }
                        throw new RequestException("Leonardo returned an invalid response.");
                    }

                    var error = (payload["errors"] as JArray)?.First as JObject;
                    if (!response.IsSuccessStatusCode || error != null || payload["error"]?.Type == JTokenType.String) {
                        var extensions = error?["extensions"] as JObject;
                        var message = (string)(error?["message"] as JValue) ?? (string)(payload["error"] as JValue);
                        var status = (int)response.StatusCode;
                        if (response.IsSuccessStatusCode &&
                            int.TryParse((string)(extensions?["statusCode"] as JValue), out var errorStatus) &&
                            errorStatus >= 400 && errorStatus < 600) {
                            status = errorStatus;
                        }
                        throw new RequestException(status, message, (string)(extensions?["code"] as JValue));
                    }
                }
            }

            var result = (payload["results"] as JArray)?.First as JObject;
            if (!Uri.TryCreate((string)(result?["url"] as JValue), UriKind.Absolute, out var resultUrl) ||
                resultUrl.Scheme != Uri.UriSchemeHttps || !resultUrl.IsDefaultPort || resultUrl.UserInfo.Length != 0) {
                var blocked = int.TryParse((string)(payload["blockedCount"] as JValue), out var blockedCount) && blockedCount > 0;
                throw new RequestException(blocked
                    ? "Leonardo blocked this image under its content policy."
                    : "Leonardo did not return a usable background-removal image URL.");
            }

            // The provider's presigned URL already authorizes this download.
            byte[] bytes;
            using (var response = await client.GetAsync(resultUrl).ConfigureAwait(false)) {
                if (!response.IsSuccessStatusCode) {
                    throw new RequestException($"The Leonardo image download returned HTTP {(int)response.StatusCode}.");
                }
                bytes = await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
            }
            if (bytes.Length == 0) {
                throw new RequestException("Leonardo returned an empty image.");
            }

            var cost = payload["cost"] as JObject;
            var costUnit = (string)(cost?["unit"] as JValue);
            if ((costUnit == "DOLLARS" || costUnit == "CREDITS") &&
                decimal.TryParse((string)(cost?["amount"] as JValue), NumberStyles.Float, CultureInfo.InvariantCulture, out var amount) &&
                amount >= 0m) {
                return new Preview(bytes, amount, costUnit);
            }
            return new Preview(bytes, null, null);
        }

        internal sealed class Preview {
            internal Preview(byte[] bytes, decimal? costAmount, string costUnit) {
                Bytes = bytes;
                CostAmount = costAmount;
                CostUnit = costUnit;
            }

            internal byte[] Bytes { get; }
            internal decimal? CostAmount { get; }
            internal string CostUnit { get; }
        }

        internal sealed class RequestException : Exception {
            internal RequestException(string message) : base(message) { }

            internal RequestException(int status, string message = null, string code = null)
                : base(FormatMessage(status, message, code)) {
                PaymentRequired = IsPaymentRequired(status, code);
            }

            internal bool PaymentRequired { get; }

            private static bool IsPaymentRequired(int status, string code) =>
                status == (int)HttpStatusCode.PaymentRequired ||
                string.Equals(code, "INSUFFICIENT_CREDITS", StringComparison.OrdinalIgnoreCase);

            private static string FormatMessage(int status, string message, string code) {
                if (IsPaymentRequired(status, code)) {
                    return "Leonardo rejected the request due to insufficient API credit. Check the balance in Leonardo API Access.";
                }
                if (status == 429) {
                    return "Leonardo is rate limiting background removal. Wait briefly before retrying.";
                }
                if (string.IsNullOrWhiteSpace(message)) {
                    return status >= 400
                        ? $"Leonardo rejected the background-removal request (HTTP {status})."
                        : "Leonardo rejected the background-removal request.";
                }
                return "Leonardo rejected the background-removal request: " + message.Substring(0, Math.Min(message.Length, 300));
            }
        }
    }
}
