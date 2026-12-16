using System;
using System.Collections.Specialized;
using System.Net;
using System.Text.RegularExpressions;
using System.Web;

namespace GTX.Common
{
    [Serializable]
    internal sealed class SessionAcquisition
    {
        internal Guid EventId { get; set; }
        internal DateTime StartedUtc { get; set; }
        internal string LandingPath { get; set; }
        internal string ReferrerHost { get; set; }
        internal string Source { get; set; }
        internal string Medium { get; set; }
        internal string Campaign { get; set; }
        internal string CampaignId { get; set; }
        internal string Content { get; set; }
        internal string Term { get; set; }
        internal string Evidence { get; set; }
        internal string Browser { get; set; }
        internal string BrowserMajorVersion { get; set; }
        internal string OperatingSystem { get; set; }
        internal string DeviceType { get; set; }
        internal string Language { get; set; }
        internal string ClientIp { get; set; }
    }

    internal static class SessionAcquisitionAttribution
    {
        private static readonly Regex GoogleSearchHost = new Regex(
            @"^(?:www\.)?google\.(?:com|(?:co|com)\.[a-z]{2}|[a-z]{2})$", RegexOptions.CultureInvariant);
        private static readonly Regex ClickId = new Regex(@"\A[A-Za-z0-9._~-]{1,1024}\z", RegexOptions.CultureInvariant);
        private static readonly Regex LanguageTag = new Regex(@"\A[a-zA-Z]{1,8}(?:-[a-zA-Z0-9]{1,8})*\z", RegexOptions.CultureInvariant);
        private static readonly Regex ControlCharacters = new Regex(@"[\p{Cc}\p{Cf}]", RegexOptions.CultureInvariant);
        private static readonly Regex Crawler = new Regex(
            @"bot\b|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-externalagent|headlesschrome",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        // Chromium-based browsers also send a Chrome token, so use their own tokens first.
        private static readonly (string Name, Regex Version)[] Browsers =
        {
            BrowserPattern("Facebook in-app", "FBAV/"),
            BrowserPattern("Instagram in-app", "Instagram "),
            BrowserPattern("Edge", "Edg/|EdgA/|EdgiOS/|Edge/"),
            BrowserPattern("Opera", "OPR/|OPiOS/|Opera/"),
            BrowserPattern("Samsung Internet", "SamsungBrowser/"),
            BrowserPattern("Silk", "Silk/"),
            BrowserPattern("DuckDuckGo", "DuckDuckGo/"),
            BrowserPattern("Chrome", "Chrome/|CriOS/"),
            BrowserPattern("Chromium", "Chromium/"),
            BrowserPattern("Firefox", "Firefox/|FxiOS/"),
            BrowserPattern("Safari", "Version/"),
            BrowserPattern("Internet Explorer", "MSIE |rv:")
        };

        private static (string Name, Regex Version) BrowserPattern(string name, string tokens)
        {
            return (name, new Regex("(?:" + tokens + ")([0-9]{1,12})", RegexOptions.CultureInvariant));
        }

        internal static bool IsCrawler(string userAgent)
        {
            return !string.IsNullOrEmpty(userAgent) && Crawler.IsMatch(userAgent);
        }

        internal static SessionAcquisition Capture(HttpRequestBase request, Guid eventId, DateTime startedUtc)
        {
            var query = request.QueryString;
            var result = new SessionAcquisition
            {
                EventId = eventId,
                StartedUtc = startedUtc,
                LandingPath = Bounded(request.Path, 512) ?? "/",
                ReferrerHost = ReadReferrerHost(request),
                Campaign = Bounded(OneValue(query, "utm_campaign"), 128),
                CampaignId = Bounded(OneValue(query, "utm_id"), 128),
                Content = Bounded(OneValue(query, "utm_content"), 128),
                Term = Bounded(OneValue(query, "utm_term"), 128),
                ClientIp = NormalizeIp(request.UserHostAddress),
                Language = ReadLanguage(request.UserLanguages)
            };

            Classify(result, query, NormalizeHost(request.Url));
            ReadDevice(result, request.UserAgent);
            return result;
        }

        private static void Classify(SessionAcquisition result, NameValueCollection query, string landingHost)
        {
            if (HasClickId(query, "gclid")) SetSource(result, "google", "paid", "gclid");
            else if (HasClickId(query, "gbraid")) SetSource(result, "google", "paid", "gbraid");
            else if (HasClickId(query, "wbraid")) SetSource(result, "google", "paid", "wbraid");
            else if (HasClickId(query, "ttclid")) SetSource(result, "tiktok", "paid_social", "ttclid");
            else if (HasClickId(query, "msclkid")) SetSource(result, "bing", "paid", "msclkid");
            else ClassifyCampaignOrReferral(result, query, landingHost);
        }

        private static void ClassifyCampaignOrReferral(SessionAcquisition result, NameValueCollection query, string landingHost)
        {
            var host = SameSite(result.ReferrerHost, landingHost) ? null : result.ReferrerHost;
            var socialSource = SocialReferrer(host);
            var searchSource = SearchReferrer(host);
            var hasMetaClick = HasClickId(query, "fbclid");
            var source = NormalizeSource(Bounded(OneValue(query, "utm_source"), 253)?.ToLowerInvariant());
            var medium = Bounded(OneValue(query, "utm_medium"), 64)?.ToLowerInvariant();

            if (source != null || medium != null)
            {
                source = source ?? socialSource ?? searchSource ?? (hasMetaClick ? "meta" : host) ?? "(unknown)";
                SetSource(result, source, NormalizeMedium(medium, source), "utm");
            }
            else if (hasMetaClick)
            {
                SetSource(result, socialSource ?? "meta", "social", "fbclid");
            }
            else if (socialSource != null)
            {
                SetSource(result, socialSource, "social", "referrer");
            }
            else if (searchSource != null)
            {
                SetSource(result, searchSource, "organic", "referrer");
            }
            else if (host != null)
            {
                SetSource(result, host, "referral", "referrer");
            }
            else
            {
                SetSource(result, "(direct)", "(none)", "none");
            }
        }

        private static void SetSource(SessionAcquisition result, string source, string medium, string evidence)
        {
            result.Source = source;
            result.Medium = medium;
            result.Evidence = evidence;
        }

        private static string NormalizeSource(string source)
        {
            switch (source)
            {
                case "fb": return "facebook";
                case "ig":
                case "insta": return "instagram";
                case "msg": return "messenger";
                case "an": return "audience-network";
                case "x": return "twitter";
                default: return SocialReferrer(source) ?? SearchReferrer(source) ?? source;
            }
        }

        private static string NormalizeMedium(string medium, string source)
        {
            var isSocial = source == "facebook" || source == "instagram" || source == "meta" || source == "tiktok"
                || source == "twitter" || source == "linkedin" || source == "reddit" || source == "youtube"
                || source == "snapchat" || source == "pinterest" || source == "messenger" || source == "audience-network"
                || source == "threads";
            switch (medium)
            {
                case "paid_social":
                case "paid-social":
                case "paid social":
                case "paidsocial": return "paid_social";
                case "paid":
                case "cpc":
                case "ppc":
                case "cpm": return isSocial ? "paid_social" : medium;
                case "organic_social":
                case "social": return "social";
                case "organic_search": return "organic";
                default: return medium ?? (isSocial ? "social" : "(unknown)");
            }
        }

        private static string SocialReferrer(string host)
        {
            if (IsHost(host, "facebook.com") || IsHost(host, "fb.com") || IsHost(host, "fb.me")) return "facebook";
            if (IsHost(host, "instagram.com") || IsHost(host, "instagr.am")) return "instagram";
            if (IsHost(host, "tiktok.com")) return "tiktok";
            if (IsHost(host, "twitter.com") || IsHost(host, "x.com") || IsHost(host, "t.co")) return "twitter";
            if (IsHost(host, "linkedin.com") || IsHost(host, "lnkd.in")) return "linkedin";
            if (IsHost(host, "reddit.com") || IsHost(host, "redd.it")) return "reddit";
            if (IsHost(host, "youtube.com") || IsHost(host, "youtu.be")) return "youtube";
            if (IsHost(host, "snapchat.com")) return "snapchat";
            if (IsHost(host, "pinterest.com") || IsHost(host, "pin.it")) return "pinterest";
            if (IsHost(host, "messenger.com")) return "messenger";
            if (IsHost(host, "threads.com") || IsHost(host, "threads.net")) return "threads";
            return null;
        }

        private static string SearchReferrer(string host)
        {
            if (host != null && GoogleSearchHost.IsMatch(host)) return "google";
            if (IsHost(host, "bing.com")) return "bing";
            if (IsHost(host, "search.yahoo.com")) return "yahoo";
            if (IsHost(host, "duckduckgo.com")) return "duckduckgo";
            return null;
        }

        private static bool SameSite(string host, string landingHost)
        {
            return host != null && landingHost != null && (IsHost(host, landingHost) || IsHost(landingHost, host));
        }

        private static bool IsHost(string host, string domain)
        {
            return host != null && (host == domain || host.EndsWith("." + domain, StringComparison.Ordinal));
        }

        private static string ReadReferrerHost(HttpRequestBase request)
        {
            try
            {
                var uri = request.UrlReferrer;
                return uri != null && uri.IsAbsoluteUri && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
                    ? NormalizeHost(uri)
                    : null;
            }
            catch (UriFormatException)
            {
                return null;
            }
        }

        private static string NormalizeHost(Uri uri)
        {
            if (uri == null || !uri.IsAbsoluteUri) return null;
            return Bounded(uri.IdnHost.TrimEnd('.').ToLowerInvariant(), 253);
        }

        private static string NormalizeIp(string value)
        {
            IPAddress address;
            if (!IPAddress.TryParse(value, out address)) return null;
            if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
            return new IPAddress(address.GetAddressBytes()).ToString();
        }

        private static string ReadLanguage(string[] languages)
        {
            if (languages == null) return null;
            foreach (var preference in languages)
            {
                if (preference == null) continue;
                var qualifier = preference.IndexOf(';');
                var language = (qualifier < 0 ? preference : preference.Substring(0, qualifier)).Trim();
                if (language.Length <= 32 && LanguageTag.IsMatch(language)) return language.ToLowerInvariant();
            }
            return null;
        }

        private static void ReadDevice(SessionAcquisition result, string userAgent)
        {
            result.Browser = "Unknown";
            result.OperatingSystem = "Unknown";
            result.DeviceType = "Unknown";
            if (string.IsNullOrWhiteSpace(userAgent)) return;
            if (userAgent.Length > 1024) userAgent = userAgent.Substring(0, 1024);

            if (IsCrawler(userAgent))
            {
                result.DeviceType = "Bot";
                return;
            }

            foreach (var browser in Browsers)
            {
                if (browser.Name == "Safari" && !HasToken(userAgent, "Safari/")) continue;
                if (browser.Name == "Internet Explorer" && !HasToken(userAgent, "MSIE ") && !HasToken(userAgent, "Trident/")) continue;
                var version = browser.Version.Match(userAgent);
                if (!version.Success) continue;
                result.Browser = browser.Name;
                result.BrowserMajorVersion = version.Groups[1].Value;
                break;
            }

            if (HasToken(userAgent, "Windows Phone")) result.OperatingSystem = "Windows Phone";
            else if (HasToken(userAgent, "Android")) result.OperatingSystem = "Android";
            else if (HasToken(userAgent, "iPhone") || HasToken(userAgent, "iPad") || HasToken(userAgent, "iPod")) result.OperatingSystem = "iOS";
            else if (HasToken(userAgent, "CrOS")) result.OperatingSystem = "Chrome OS";
            else if (HasToken(userAgent, "Windows")) result.OperatingSystem = "Windows";
            else if (HasToken(userAgent, "Macintosh") || HasToken(userAgent, "Mac OS X")) result.OperatingSystem = "macOS";
            else if (HasToken(userAgent, "Linux")) result.OperatingSystem = "Linux";

            if (HasToken(userAgent, "iPad") || HasToken(userAgent, "Tablet")
                || (result.OperatingSystem == "Android" && !HasToken(userAgent, "Mobile"))) result.DeviceType = "Tablet";
            else if (HasToken(userAgent, "Mobile") || result.OperatingSystem == "iOS" || result.OperatingSystem == "Windows Phone") result.DeviceType = "Mobile";
            else if (result.OperatingSystem != "Unknown") result.DeviceType = "Desktop";
        }

        private static bool HasToken(string value, string token)
        {
            return value.IndexOf(token, StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static bool HasClickId(NameValueCollection query, string name)
        {
            var value = OneValue(query, name);
            return value != null && value.Length <= 1024 && ClickId.IsMatch(value);
        }

        private static string OneValue(NameValueCollection query, string name)
        {
            var values = query?.GetValues(name);
            return values != null && values.Length == 1 ? values[0] : null;
        }

        private static string Bounded(string value, int length)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            value = ControlCharacters.Replace(value, string.Empty).Trim();
            if (value.Length <= length) return value.Length == 0 ? null : value;
            if (char.IsHighSurrogate(value[length - 1])) length--;
            return value.Substring(0, length);
        }
    }
}
