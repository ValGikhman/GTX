using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Authentication;
using System.Text.RegularExpressions;
using System.Threading;

namespace GTX.Common {
    internal enum InventoryDeliveryResult {
        Published,
        UploadFailed,
        UploadSizeUnconfirmed,
        IncompleteUpload,
        PublicationUnconfirmed
    }

    internal sealed class InventoryExportDelivery {
        private const int TransferTimeoutMilliseconds = 20000;
        private const int SizeTimeoutMilliseconds = 5000;
        private const int CleanupTimeoutMilliseconds = 5000;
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
            var result = SendOnce(targetUrl, content, reportProgress);
            if (result != InventoryDeliveryResult.IncompleteUpload) return result;

            reportProgress?.Invoke("Retrying the incomplete upload...");
            return SendOnce(targetUrl, content, reportProgress);
        }

        private InventoryDeliveryResult SendOnce(Uri targetUrl, byte[] content, Action<string> reportProgress) {
            // Keep partial transfers away from the filename the provider imports.
            var stagingUrl = new Uri(targetUrl, "inventory-" + Guid.NewGuid().ToString("N") + ".tmp");
            var uploadAttempted = false;
            var failure = InventoryDeliveryResult.UploadFailed;
            try {
                reportProgress?.Invoke("Uploading the temporary inventory file...");
                var upload = CreateRequest(stagingUrl, WebRequestMethods.Ftp.UploadFile);
                upload.KeepAlive = true;
                RunRequest(upload, () => {
                    // The server can create the staging file before the data stream opens.
                    uploadAttempted = true;
                    using (var stream = upload.GetRequestStream()) {
                        stream.Write(content, 0, content.Length);
                    }
                    using (upload.GetResponse()) { }
                });

                failure = InventoryDeliveryResult.UploadSizeUnconfirmed;
                reportProgress?.Invoke("Checking the uploaded byte count...");
                var uploadedBytes = ReadStagedSize(stagingUrl);
                if (uploadedBytes != content.LongLength) {
                    Trace.TraceWarning("Inventory upload size mismatch. Sent {0} bytes. The server reported {1} bytes.",
                        content.LongLength, uploadedBytes);
                    RemoveStagedFile(stagingUrl);
                    return InventoryDeliveryResult.IncompleteUpload;
                }

                var fileName = Uri.UnescapeDataString(targetUrl.Segments.Last());
                var rename = CreateRequest(stagingUrl, WebRequestMethods.Ftp.Rename);
                rename.RenameTo = fileName;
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

                if (uploadAttempted) RemoveStagedFile(stagingUrl);
                return failure;
            }

            return InventoryDeliveryResult.Published;
        }

        private long ReadStagedSize(Uri url) {
            // Keep the binary upload control connection open for SIZE and rename.
            var size = CreateRequest(url, WebRequestMethods.Ftp.GetFileSize, SizeTimeoutMilliseconds);
            size.KeepAlive = true;
            var length = -1L;
            RunRequest(size, () => {
                using (var response = (FtpWebResponse)size.GetResponse()) {
                    if (response.StatusCode == FtpStatusCode.FileStatus) length = response.ContentLength;
                }
            });
            if (length < 0) throw new IOException("The provider did not report the temporary file size.");
            return length;
        }

        private void RemoveStagedFile(Uri url) {
            try {
                var delete = CreateRequest(url, WebRequestMethods.Ftp.DeleteFile, CleanupTimeoutMilliseconds);
                RunRequest(delete, () => { using (delete.GetResponse()) { } });
            }
            catch (Exception ex) when (ex is WebException || ex is IOException || ex is AuthenticationException) {
                (ex as WebException)?.Response?.Dispose();
                Trace.TraceWarning("Inventory export staging file could not be cleaned up. Error type: {0}.", ex.GetType().Name);
            }
        }

        private static void RunRequest(FtpWebRequest request, Action operation) {
            // FtpWebRequest.Timeout alone does not bound the complete upload stream.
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
            request.ConnectionGroupName = nameof(InventoryExportDelivery);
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
