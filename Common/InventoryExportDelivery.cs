using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Cache;
using System.Security.Authentication;
using System.Text.RegularExpressions;
using System.Threading;

namespace GTX.Common {
    internal enum InventoryDeliveryResult {
        AlreadyPublished,
        Published,
        PublishedNotVerified,
        UploadFailed,
        PublicationUnconfirmed,
        PublishedFileMismatch
    }

    internal sealed class InventoryExportDelivery {
        private const int TransferTimeoutMilliseconds = 20000;
        private const int ConfirmationTimeoutMilliseconds = 5000;
        private const int VerificationRetryDelayMilliseconds = 1000;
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

        internal InventoryDeliveryResult Send(byte[] content, string fileName, Action<string> reportProgress = null) {
            var targetUrl = feedUrl.AbsolutePath.EndsWith("/", StringComparison.Ordinal)
                ? new Uri(feedUrl, Uri.EscapeDataString(fileName))
                : feedUrl;
            reportProgress?.Invoke("Checking the published inventory file...");
            if (TryReadPublishedFile(targetUrl, content, ConfirmationTimeoutMilliseconds)?.Matches == true) {
                return InventoryDeliveryResult.AlreadyPublished;
            }

            // Keep partial transfers away from the filename the provider imports.
            var stagingUrl = new Uri(targetUrl, "inventory-" + Guid.NewGuid().ToString("N") + ".tmp");
            var uploadAttempted = false;
            var failure = InventoryDeliveryResult.UploadFailed;
            try {
                reportProgress?.Invoke("Uploading the temporary inventory file...");
                var upload = CreateRequest(stagingUrl, WebRequestMethods.Ftp.UploadFile);
                RunRequest(upload, () => {
                    // The server can create the staging file before the data stream opens.
                    uploadAttempted = true;
                    using (var stream = upload.GetRequestStream()) {
                        stream.Write(content, 0, content.Length);
                    }
                    using (upload.GetResponse()) { }
                });

                // Rename after the server acknowledges the upload. Verify at the published path.
                var rename = CreateRequest(stagingUrl, WebRequestMethods.Ftp.Rename);
                rename.RenameTo = Uri.UnescapeDataString(targetUrl.Segments.Last());
                failure = InventoryDeliveryResult.PublicationUnconfirmed;
                reportProgress?.Invoke("Publishing " + fileName + "...");
                RunRequest(rename, () => { using (rename.GetResponse()) { } });
            }
            catch (Exception ex) when (ex is WebException || ex is IOException || ex is AuthenticationException) {
                var webError = ex as WebException;
                var ftpStatus = (webError?.Response as FtpWebResponse)?.StatusCode;
                Trace.TraceWarning("Inventory delivery {0}. Error type: {1}. Network status: {2}. FTP status: {3}.",
                    failure, ex.GetType().Name, webError?.Status, ftpStatus);
                webError?.Response?.Dispose();

                // A lost rename reply can follow a successful publish. Verify the result without repeating the rename.
                var published = false;
                if (failure == InventoryDeliveryResult.PublicationUnconfirmed) {
                    reportProgress?.Invoke("Checking whether " + fileName + " was published...");
                    published = TryReadPublishedFile(targetUrl, content, ConfirmationTimeoutMilliseconds)?.Matches == true;
                }
                if (uploadAttempted) RemoveStagedFile(stagingUrl);
                return published ? InventoryDeliveryResult.Published : failure;
            }

            reportProgress?.Invoke("Verifying the published inventory file...");
            var readback = VerifyPublishedFile(targetUrl, content);
            if (readback?.Matches == true) return InventoryDeliveryResult.Published;
            if (readback.HasValue) {
                Trace.TraceWarning("The published inventory file differs from the generated CSV. Expected bytes: {0}. Retrieved bytes: {1}.",
                    content.LongLength, readback.Value.BytesRead);
                return InventoryDeliveryResult.PublishedFileMismatch;
            }

            Trace.TraceWarning("The provider confirmed publication. Inventory readback was unavailable.");
            return InventoryDeliveryResult.PublishedNotVerified;
        }

        private void RemoveStagedFile(Uri url) {
            try {
                var delete = CreateRequest(url, WebRequestMethods.Ftp.DeleteFile, ConfirmationTimeoutMilliseconds);
                RunRequest(delete, () => { using (delete.GetResponse()) { } });
            }
            catch (Exception ex) when (ex is WebException || ex is IOException || ex is AuthenticationException) {
                (ex as WebException)?.Response?.Dispose();
                Trace.TraceWarning("Inventory export staging file could not be cleaned up. Error type: {0}.", ex.GetType().Name);
            }
        }

        private (bool Matches, long BytesRead)? VerifyPublishedFile(Uri url, byte[] content) {
            var firstReadback = TryReadPublishedFile(url, content, TransferTimeoutMilliseconds);
            if (firstReadback?.Matches == true) return firstReadback;

            // Give the provider time to return the new file. Retain evidence of a completed read if the retry is unavailable.
            Thread.Sleep(VerificationRetryDelayMilliseconds);
            return TryReadPublishedFile(url, content, ConfirmationTimeoutMilliseconds) ?? firstReadback;
        }

        private (bool Matches, long BytesRead)? TryReadPublishedFile(Uri url, byte[] content, int timeout) {
            try {
                var download = CreateRequest(url, WebRequestMethods.Ftp.DownloadFile, timeout);
                download.CachePolicy = new RequestCachePolicy(RequestCacheLevel.BypassCache);
                var readback = (Matches: false, BytesRead: 0L);
                RunRequest(download, () => {
                    using (var response = download.GetResponse())
                    using (var stream = response.GetResponseStream()) {
                        readback = CompareContent(stream, content);
                    }
                });
                return readback;
            }
            catch (Exception ex) when (ex is WebException || ex is IOException || ex is AuthenticationException) {
                var webError = ex as WebException;
                var ftpResponse = webError?.Response as FtpWebResponse;
                Trace.TraceInformation("Published inventory readback was unavailable. Error type: {0}. Network status: {1}. FTP status: {2}.",
                    ex.GetType().Name, webError?.Status, ftpResponse?.StatusCode);
                webError?.Response?.Dispose();
                return null;
            }
        }

        private static (bool Matches, long BytesRead) CompareContent(Stream stream, byte[] content) {
            var buffer = new byte[8192];
            long offset = 0;
            var matches = true;
            int count;
            // Read through the end so an outdated file doesn't abort the provider's transfer before the upload starts.
            while ((count = stream.Read(buffer, 0, buffer.Length)) > 0) {
                if (matches && (offset + count > content.Length || !buffer.AsSpan(0, count).SequenceEqual(content.AsSpan((int)offset, count))))
                    matches = false;
                offset += count;
            }
            return (matches && offset == content.Length, offset);
        }

        private static void RunRequest(FtpWebRequest request, Action operation) {
            // FtpWebRequest.Timeout alone does not bound the complete upload or download stream.
            using (var deadline = new CancellationTokenSource(request.Timeout))
            using (deadline.Token.Register(() => {
                try { request.Abort(); }
                catch (Exception ex) { Trace.TraceWarning("FTPS request cancellation failed. Error type: {0}.", ex.GetType().Name); }
            })) {
                try { operation(); }
                catch (Exception ex) when (deadline.IsCancellationRequested &&
                    (ex is WebException || ex is IOException || ex is ObjectDisposedException)) {
                    (ex as WebException)?.Response?.Dispose();
                    throw new WebException("The FTPS step exceeded its deadline.", ex, WebExceptionStatus.Timeout, null);
                }
            }
        }

        private FtpWebRequest CreateRequest(Uri url, string method, int timeout = TransferTimeoutMilliseconds) {
            var request = (FtpWebRequest)WebRequest.Create(url);
            request.Method = method;
            request.Credentials = credentials;
            request.EnableSsl = true;
            request.UseBinary = true;
            request.UsePassive = true;
            request.KeepAlive = false;
            request.Proxy = null;
            request.Timeout = timeout;
            request.ReadWriteTimeout = timeout;
            return request;
        }
    }
}
