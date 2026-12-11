using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Cache;
using System.Security.Authentication;
using System.Text.RegularExpressions;

namespace GTX.Common {
    internal sealed class InventoryExportDelivery {
        private readonly Uri feedUrl;
        private readonly NetworkCredential credentials;

        private InventoryExportDelivery(Uri feedUrl, string username, string password) {
            this.feedUrl = feedUrl;
            credentials = new NetworkCredential(username, password);
        }

        internal static InventoryExportDelivery ForProvider(InventoryExportProvider provider) {
            var prefix = provider + ":Inventory";
            if (!ServiceConfiguration.Enabled(prefix + "Enabled")) return null;

            var username = ServiceConfiguration.Get(prefix + "Username");
            var password = ServiceConfiguration.Get(prefix + "Password");
            if (string.IsNullOrWhiteSpace(ServiceConfiguration.Get(prefix + "DealerId")) ||
                string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(password) ||
                !TryParseFeedUrl(ServiceConfiguration.Get(prefix + "FeedUrl"), out var feedUrl)) return null;

            // Keep existing AutoRaptor destinations while using the filename their import watches.
            if (provider == InventoryExportProvider.AutoRaptor && !feedUrl.AbsolutePath.EndsWith("/", StringComparison.Ordinal))
                feedUrl = new Uri(feedUrl, ".");

            return new InventoryExportDelivery(feedUrl, username.Trim(), password);
        }

        internal static bool TryParseFeedUrl(string value, out Uri feedUrl) {
            feedUrl = null;
            var address = (value ?? string.Empty).Trim();
            if (address.IndexOfAny(new[] { '?', '#' }) >= 0 ||
                !Uri.TryCreate(address, UriKind.Absolute, out var uri) ||
                uri.Scheme != Uri.UriSchemeFtp || !uri.IsWellFormedOriginalString() ||
                string.IsNullOrEmpty(uri.Host) || !string.IsNullOrEmpty(uri.UserInfo) ||
                Uri.UnescapeDataString(uri.AbsolutePath).Any(char.IsControl) ||
                (!uri.AbsolutePath.EndsWith("/", StringComparison.Ordinal) &&
                 !Regex.IsMatch(uri.Segments.Last(), @"\A[A-Za-z0-9_-][A-Za-z0-9._-]*\.csv\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)))
                return false;

            feedUrl = uri;
            return true;
        }

        internal bool Send(byte[] content, string fileName) {
            var targetUrl = feedUrl.AbsolutePath.EndsWith("/", StringComparison.Ordinal)
                ? new Uri(feedUrl, Uri.EscapeDataString(fileName))
                : feedUrl;
            // Keep partial transfers away from the filename the provider imports.
            var stagingUrl = new Uri(targetUrl, "inventory-" + Guid.NewGuid().ToString("N") + ".tmp");
            var started = false;
            try {
                var upload = CreateRequest(stagingUrl, WebRequestMethods.Ftp.UploadFile);
                using (var stream = upload.GetRequestStream()) {
                    started = true;
                    stream.Write(content, 0, content.Length);
                }
                using (upload.GetResponse()) { }

                if (!MatchesRemoteFile(stagingUrl, content)) {
                    Trace.TraceWarning("The staged inventory upload differed from the generated CSV.");
                    throw new IOException("The staged inventory upload did not match the generated CSV.");
                }

                var rename = CreateRequest(stagingUrl, WebRequestMethods.Ftp.Rename);
                rename.RenameTo = Uri.UnescapeDataString(targetUrl.Segments.Last());
                using (rename.GetResponse()) { }
            }
            catch (Exception ex) when (started && (ex is WebException || ex is IOException || ex is AuthenticationException)) {
                try {
                    using (CreateRequest(stagingUrl, WebRequestMethods.Ftp.DeleteFile).GetResponse()) { }
                }
                catch (Exception cleanupError) when (cleanupError is WebException || cleanupError is IOException || cleanupError is AuthenticationException) {
                    (cleanupError as WebException)?.Response?.Dispose();
                    Trace.TraceWarning("Inventory export staging file could not be cleaned up. Error type: {0}", cleanupError.GetType().Name);
                }
                throw;
            }

            try {
                if (MatchesRemoteFile(targetUrl, content)) return true;
                Trace.TraceWarning("The published inventory file differed from the generated CSV.");
            }
            catch (Exception ex) when (ex is WebException || ex is IOException || ex is AuthenticationException) {
                (ex as WebException)?.Response?.Dispose();
                Trace.TraceWarning("The published inventory file could not be read back. Error type: {0}.", ex.GetType().Name);
            }
            return false;
        }

        private bool MatchesRemoteFile(Uri url, byte[] content) {
            var download = CreateRequest(url, WebRequestMethods.Ftp.DownloadFile);
            download.CachePolicy = new RequestCachePolicy(RequestCacheLevel.BypassCache);
            using (var response = download.GetResponse())
            using (var stream = response.GetResponseStream()) {
                return MatchesContent(stream, content);
            }
        }

        private static bool MatchesContent(Stream stream, byte[] content) {
            var buffer = new byte[8192];
            var offset = 0;
            while (offset < content.Length) {
                var count = stream.Read(buffer, 0, Math.Min(buffer.Length, content.Length - offset));
                if (count == 0 || !buffer.AsSpan(0, count).SequenceEqual(content.AsSpan(offset, count)))
                    return false;
                offset += count;
            }
            return stream.ReadByte() == -1;
        }

        private FtpWebRequest CreateRequest(Uri url, string method) {
            var request = (FtpWebRequest)WebRequest.Create(url);
            request.Method = method;
            request.Credentials = credentials;
            request.EnableSsl = true;
            request.UseBinary = true;
            request.UsePassive = true;
            request.KeepAlive = false;
            request.Proxy = null;
            request.Timeout = 20000;
            request.ReadWriteTimeout = 20000;
            return request;
        }
    }
}
