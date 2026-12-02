using Newtonsoft.Json;
using System;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading.Tasks;

namespace GTX.Common
{
    internal static class MarketCheckQuotaReader
    {
        private static readonly HttpClient Client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
        {
            Timeout = TimeSpan.FromSeconds(8)
        };

        internal static async Task<(string Status, MarketCheckQuotaSnapshot Quota)> GetAsync()
        {
            var key = ServiceConfiguration.Get("AutoDealer:ApiKey")?.Trim();
            var url = ServiceConfiguration.Get("AutoDealer:AppraisalBaseUrl");
            if (string.IsNullOrEmpty(key) || !Uri.TryCreate(url, UriKind.Absolute, out var origin)
                || origin.Scheme != Uri.UriSchemeHttps || !string.IsNullOrEmpty(origin.UserInfo)
                || !string.IsNullOrEmpty(origin.Query) || !string.IsNullOrEmpty(origin.Fragment))
                return ("unconfigured", null);

            try
            {
                using (var request = new HttpRequestMessage(HttpMethod.Get, new Uri(origin, "/api/service/price-research/marketcheck-quota")))
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
                    request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                    request.Headers.UserAgent.ParseAdd("GTXAutoGroup/1.0");
                    using (var response = await Client.SendAsync(request))
                    {
                        if (response.IsSuccessStatusCode)
                        {
                            var quota = JsonConvert.DeserializeObject<MarketCheckQuotaSnapshot>(await response.Content.ReadAsStringAsync());
                            if (quota != null) return ("ok", quota);
                        }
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
        public long? Remaining { get; set; }
        public long? Limit { get; set; }
        public DateTime? ResetAt { get; set; }
        public DateTime? ObservedAt { get; set; }
    }
}
