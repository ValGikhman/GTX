using Newtonsoft.Json;
using System;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;

namespace GTX.Common
{
    internal static class MarketCheckQuotaReader
    {
        private static readonly HttpClient Client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });

        internal static Task<(string Status, MarketCheckQuotaSnapshot Quota)> GetAsync() => ReadAsync(HttpMethod.Get);

        internal static Task<(string Status, MarketCheckQuotaSnapshot Quota)> CheckLiveAsync() => ReadAsync(HttpMethod.Post);

        private static async Task<(string Status, MarketCheckQuotaSnapshot Quota)> ReadAsync(HttpMethod method)
        {
            var key = ServiceConfiguration.Get("AutoDealer:ApiKey")?.Trim();
            var url = ServiceConfiguration.Get("AutoDealer:AppraisalBaseUrl");
            if (string.IsNullOrEmpty(key) || !Uri.TryCreate(url, UriKind.Absolute, out var origin)
                || origin.Scheme != Uri.UriSchemeHttps || !string.IsNullOrEmpty(origin.UserInfo)
                || !string.IsNullOrEmpty(origin.Query) || !string.IsNullOrEmpty(origin.Fragment))
                return ("unconfigured", null);

            try
            {
                using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(method == HttpMethod.Post ? 22 : 8)))
                using (var request = new HttpRequestMessage(method, new Uri(origin, "/api/service/price-research/marketcheck-quota")))
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
                    request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                    request.Headers.UserAgent.ParseAdd("GTXAutoGroup/1.0");
                    using (var response = await Client.SendAsync(request, timeout.Token))
                    {
                        if (response.IsSuccessStatusCode)
                        {
                            var quota = JsonConvert.DeserializeObject<MarketCheckQuotaSnapshot>(await response.Content.ReadAsStringAsync());
                            if (quota != null) return ("ok", quota);
                        }
                        if (method == HttpMethod.Post && response.StatusCode == HttpStatusCode.Conflict)
                            return ("busy", null);
                    }
                }
            }
            catch (Exception ex) when (ex is HttpRequestException || ex is TaskCanceledException || ex is JsonException)
            {
                return ("unavailable", null);
            }

            return ("unavailable", null);
        }
    }

    internal sealed class MarketCheckQuotaSnapshot
    {
        public bool CanCheckLive { get; set; }
        public long? Remaining { get; set; }
        public long? Limit { get; set; }
        public DateTime? ResetAt { get; set; }
        public DateTime? ObservedAt { get; set; }
    }
}
