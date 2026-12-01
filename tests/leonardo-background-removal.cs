using GTX.Common;
using Newtonsoft.Json.Linq;
using System;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

internal static class LeonardoBackgroundRemovalTests {
    private const string ApiKey = "synthetic-leonardo-key";
    private const string AssetUrl = "https://assets.example.test/result.png?signature=synthetic";
    private const string SourceUrl = "https://photos.example.test/stock/photo.jpg?v=123";
    private static readonly byte[] SourceBytes = { 1, 2, 3 };
    private static readonly byte[] PreviewBytes = { 10, 20, 30 };

    private static int Main() {
        try {
            Run().GetAwaiter().GetResult();
            return 0;
        }
        catch (Exception ex) {
            Console.Error.WriteLine(ex);
            return 1;
        }
    }

    private static async Task Run() {
        await CheckAccount("{\"user_details\":[{\"apiPaidTokens\":37,\"apiSubscriptionTokens\":5,\"paidTokens\":999}]}", 42m);
        await CheckAccount("{\"user_details\":[{\"apiPaidTokens\":0,\"apiSubscriptionTokens\":null}]}", 0m);
        await CheckAccount("{\"user_details\":[{\"apiPaidTokens\":null,\"paidTokens\":999,\"subscriptionTokens\":40}]}", null);
        await CheckAccountFailure(HttpStatusCode.Unauthorized, "Majordome > Services > Remove Background");
        await CheckAccountFailure(HttpStatusCode.Forbidden, "denied access to the balance (HTTP 403)");

        Check(LeonardoBackgroundRemoval.EstimateRemainingImages(33235m) == 474m, "Estimate must round down to whole removals.");
        Check(LeonardoBackgroundRemoval.EstimateRemainingImages(70m) == 1m, "An exact image charge must count as one removal.");
        Check(LeonardoBackgroundRemoval.EstimateRemainingImages(69m) == 0m && LeonardoBackgroundRemoval.EstimateRemainingImages(-1m) == 0m,
            "A balance below one image must report zero removals.");
        Check(LeonardoBackgroundRemoval.EstimateRemainingImages(null) == null, "An unreported balance must leave the estimate unavailable.");

        await CheckPreview(null, new JObject { ["amount"] = "0.1047", ["unit"] = "DOLLARS" }, 0.1047m, "DOLLARS");
        await CheckPreview(null, new JObject { ["amount"] = "0.1047", ["unit"] = "DOLLARS" }, 0.1047m, "DOLLARS", wrapped: true);
        await CheckPreview(SourceUrl, new JObject { ["amount"] = 2, ["unit"] = "CREDITS" }, 2m, "CREDITS");
        await CheckPreview(SourceUrl, new JObject { ["amount"] = "0.1047", ["unit"] = "UNRECOGNIZED" }, null, null);
        await CheckPreview(null, new JObject { ["amount"] = 2, ["unit"] = "CREDITS" }, 2m, "CREDITS", inline: true);

        await CheckFailure(HttpStatusCode.Unauthorized, "{\"error\":\"Authentication hook unauthorized this request\",\"code\":\"access-denied\"}", "Majordome > Services > Remove Background");
        await CheckFailure(HttpStatusCode.Forbidden, "non-JSON provider failure", "HTTP 403");
        await CheckFailure(HttpStatusCode.OK, "{\"errors\":[{\"message\":\"Unsupported image\",\"extensions\":{\"statusCode\":400}}]}", "Unsupported image");
        await CheckFailure(HttpStatusCode.OK, "{\"errors\":[{\"extensions\":{\"code\":\"INSUFFICIENT_CREDITS\"}}]}", "insufficient API credit", true);
        await CheckFailure(HttpStatusCode.OK, "{\"errors\":[{\"extensions\":{\"statusCode\":402}}]}", "insufficient API credit", true);
        await CheckFailure(HttpStatusCode.PaymentRequired, "{}", "insufficient API credit", true);
        await CheckFailure((HttpStatusCode)429, "{}", "rate limiting");
        await CheckFailure(HttpStatusCode.OK, "{\"results\":[],\"blockedCount\":1}", "content policy");
        await CheckFailure(HttpStatusCode.OK, "{\"generateSync\":{\"results\":[],\"blockedCount\":1}}", "content policy");
        await CheckFailure(HttpStatusCode.OK, "{\"results\":[]}", "did not return a background-removal image");
        await CheckFailure(HttpStatusCode.OK, "{\"results\":[{\"url\":\"http://assets.example.test/result.png\"}]}", "usable background-removal image URL");
        await CheckFailure(HttpStatusCode.OK, "{\"results\":[{\"dataB64\":\"invalid-inline-image-data\"}]}", "unreadable image data");
        await CheckFailure(HttpStatusCode.OK, ResultBody(null), "image download returned HTTP 403", assetStatus: HttpStatusCode.Forbidden);

        Console.WriteLine("PASS: Leonardo API credit balances, vehicle options, local and remote sources, credential-free downloads, costs, and provider failures.");
    }

    private static async Task CheckAccount(string body, decimal? expectedCredits) {
        var handler = new Handler(request => {
            Check(request.Method == HttpMethod.Get && request.RequestUri.AbsoluteUri == "https://cloud.leonardo.ai/api/rest/v1/me",
                "Balance must use the read-only Leonardo account endpoint.");
            Check(request.Headers.Authorization?.Scheme == "Bearer" && request.Headers.Authorization.Parameter == ApiKey,
                "The account request must use the trimmed Leonardo API key.");
            Check(request.Headers.Accept.Any(header => header.MediaType == "application/json"),
                "The account request must ask Leonardo for JSON.");
            return Task.FromResult(JsonResponse(HttpStatusCode.OK, body));
        });
        using (var client = new HttpClient(handler)) {
            var credits = await new LeonardoBackgroundRemoval(client).GetAvailableCreditsAsync(" " + ApiKey + " ");
            Check(credits == expectedCredits && handler.Calls == 1, "Balance must count only the API credit fields Leonardo reports.");
        }
    }

    private static async Task CheckAccountFailure(HttpStatusCode status, string expectedMessage) {
        const string providerResponse = "Provider detail must not be shown.";
        using (var client = new HttpClient(new Handler(_ => Task.FromResult(JsonResponse(status, providerResponse))))) {
            try {
                await new LeonardoBackgroundRemoval(client).GetAvailableCreditsAsync(ApiKey);
                throw new InvalidOperationException("Expected Leonardo to reject the account lookup.");
            }
            catch (LeonardoBackgroundRemoval.RequestException ex) {
                Check(ex.Message.Contains(expectedMessage) && !ex.Message.Contains(providerResponse),
                    "The account lookup must explain the access error without exposing the provider response.");
            }
        }
    }

    private static async Task CheckPreview(string imageUrl, JObject cost, decimal? expectedAmount, string expectedUnit,
            bool inline = false, bool wrapped = false) {
        var handler = new Handler(async request => {
            if (request.Method == HttpMethod.Get) {
                Check(request.RequestUri.AbsoluteUri == AssetUrl, "Download must use the returned presigned result URL.");
                Check(request.Headers.Authorization == null && !request.Headers.Contains("X-Api-Key"), "Download must not receive the API credential.");
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(PreviewBytes) };
            }

            Check(request.Method == HttpMethod.Post && request.RequestUri.AbsoluteUri == "https://cloud.leonardo.ai/api/rest/v2/generationssync",
                "Generation must use the Leonardo Sync endpoint.");
            Check(request.Headers.Authorization?.Scheme == "Bearer" && request.Headers.Authorization.Parameter == ApiKey,
                "Generation must send the trimmed Leonardo key as a Bearer credential.");
            Check(request.Headers.Accept.Any(header => header.MediaType == "application/json"), "Generation must ask Leonardo for JSON.");
            Check(request.Content.Headers.ContentType?.MediaType == "application/json", "Generation must use JSON.");
            var body = JObject.Parse(await request.Content.ReadAsStringAsync());
            Check((string)body["model"] == "remove-bg" && (bool)body["ephemeral"], "Generation must select ephemeral background removal.");
            var parameters = body["parameters"];
            Check((string)parameters["size"] == "auto" && (string)parameters["type"] == "car" &&
                (string)parameters["shadow_type"] == "car" && (int)parameters["shadow_opacity"] == 80 &&
                (string)parameters["bg_color"] == "d9dde2" && (string)parameters["format"] == "png",
                "Generation must preserve the existing vehicle photo options.");
            var input = ((JArray)parameters["guidances"]["image_reference"]).Single()["image"];
            if (imageUrl == null) {
                Check((string)input["type"] == "BASE64" && (string)input["data"] == Convert.ToBase64String(SourceBytes) && input["url"] == null,
                    "A local image must be sent as raw base64 without a URL.");
            }
            else {
                Check((string)input["type"] == "URL" && (string)input["url"] == imageUrl && input["data"] == null,
                    "A remote image must be sent as a URL without inline data.");
            }
            return JsonResponse(HttpStatusCode.OK, ResultBody(cost, inline, wrapped));
        });

        using (var client = new HttpClient(handler)) {
            var preview = await new LeonardoBackgroundRemoval(client).GenerateAsync(" " + ApiKey + " ", imageUrl, imageUrl == null ? SourceBytes : null);
            Check(handler.Calls == (inline ? 1 : 2) && preview.Bytes.SequenceEqual(PreviewBytes),
                "The preview must use the returned image without requesting another generation.");
            Check(preview.CostAmount == expectedAmount && preview.CostUnit == expectedUnit, "The provider's documented amount and unit must be preserved together.");
        }
    }

    private static async Task CheckFailure(HttpStatusCode status, string body, string message, bool paymentRequired = false, HttpStatusCode? assetStatus = null) {
        var handler = new Handler(request => Task.FromResult(request.Method == HttpMethod.Get
            ? JsonResponse(assetStatus ?? throw new InvalidOperationException("Unexpected image download after a provider error."), "{}")
            : JsonResponse(status, body)));
        using (var client = new HttpClient(handler)) {
            try {
                await new LeonardoBackgroundRemoval(client).GenerateAsync(ApiKey, SourceUrl, null);
                throw new InvalidOperationException("Expected Leonardo to reject the request.");
            }
            catch (LeonardoBackgroundRemoval.RequestException ex) {
                Check(ex.UserMessage.Contains(message) && ex.PaymentRequired == paymentRequired, "Unexpected Leonardo error: " + ex.Message);
                Check(!ex.Message.Contains("invalid-inline-image-data") && !ex.Message.Contains("http://assets.example.test/"),
                    "Diagnostics must exclude URLs and inline image data.");
                Check(handler.Calls == (assetStatus.HasValue ? 2 : 1), "Provider failures must not retry a potentially billable generation.");
            }
        }
    }

    private static string ResultBody(JObject cost, bool inline = false, bool wrapped = false) {
        var result = inline
            ? new JObject { ["dataB64"] = Convert.ToBase64String(PreviewBytes) }
            : new JObject { ["url"] = AssetUrl };
        var payload = new JObject { ["results"] = new JArray(result) };
        if (cost != null) payload["cost"] = cost;
        return wrapped ? new JObject { ["generateSync"] = payload }.ToString() : payload.ToString();
    }

    private static HttpResponseMessage JsonResponse(HttpStatusCode status, string body) =>
        new HttpResponseMessage(status) { Content = new StringContent(body) };

    private static void Check(bool condition, string message) {
        if (!condition) throw new InvalidOperationException(message);
    }

    private sealed class Handler : HttpMessageHandler {
        private readonly Func<HttpRequestMessage, Task<HttpResponseMessage>> respond;

        internal Handler(Func<HttpRequestMessage, Task<HttpResponseMessage>> respond) {
            this.respond = respond;
        }

        internal int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) {
            Calls++;
            return respond(request);
        }
    }
}
