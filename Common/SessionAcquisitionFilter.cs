using GTX.Models;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Web;
using System.Web.Hosting;
using System.Web.Mvc;

namespace GTX.Common
{
    internal sealed class SessionAcquisitionFilter : IResultFilter
    {
        internal const string StartedUtcKey = "GTX.SessionAcquisition.StartedUtc";
        private const string PendingKey = "GTX.SessionAcquisition.Pending";
        private const string RedirectKey = "GTX.SessionAcquisition.Redirect";
        private static readonly SemaphoreSlim OutstandingWrites = new SemaphoreSlim(128);
        private static readonly SemaphoreSlim WriteSlots = new SemaphoreSlim(16);
        private static readonly HashSet<string> NonLandingActions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "Home/NeedLogin", "Home/Documentation", "Inventory/DetailsCard", "Blogs/Index", "Specials/Index"
        };
        private static readonly HashSet<string> PublicControllers = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "Home", "Inventory", "Blogs", "Specials", "Mobile"
        };
        private static long nextWarningUtcTicks;

        private readonly Action<Func<CancellationToken, Task>> queue;
        private readonly Func<SessionAcquisition, CancellationToken, Task> insert;

        internal SessionAcquisitionFilter()
            : this(HostingEnvironment.QueueBackgroundWorkItem, (entry, token) => new SessionAcquisitionStore().InsertAsync(entry, token))
        {
        }

        internal SessionAcquisitionFilter(Action<Func<CancellationToken, Task>> queue,
            Func<SessionAcquisition, CancellationToken, Task> insert)
        {
            this.queue = queue;
            this.insert = insert;
        }

        public void OnResultExecuting(ResultExecutingContext context) { }

        public void OnResultExecuted(ResultExecutedContext context)
        {
            if (context.Canceled || context.Exception != null || context.IsChildAction) return;

            var page = context.Result as ViewResult;
            var isRedirect = context.Result is RedirectResult || context.Result is RedirectToRouteResult;
            if (page == null && !isRedirect) return;

            try
            {
                var controller = context.RouteData.Values["controller"] as string;
                var action = context.RouteData.Values["action"] as string;
                if (!PublicControllers.Contains(controller) || NonLandingActions.Contains(controller + "/" + action)) return;

                var request = context.HttpContext.Request;
                var session = context.HttpContext.Session;
                if (session == null || !IsNavigation(request)) return;

                var response = context.HttpContext.Response;
                if (isRedirect && response.StatusCode >= 300 && response.StatusCode < 400)
                {
                    if (session[PendingKey] == null && TryGetLocalDestination(request.Url, response.RedirectLocation, out var destination))
                    {
                        var entry = CaptureLanding(request, session);
                        if (entry.Evidence != "none") session[RedirectKey] = new RedirectLanding(destination, entry);
                    }
                    return;
                }

                if (page == null || response.StatusCode < 200 || response.StatusCode >= 300) return;
                var pending = session[PendingKey] as PendingAcquisition;
                if (pending == null)
                {
                    var entry = CaptureLanding(request, session);
                    if (string.Equals(controller, "Inventory", StringComparison.OrdinalIgnoreCase)
                        && string.Equals(action, "Details", StringComparison.OrdinalIgnoreCase))
                    {
                        var stock = (page.Model as BaseModel)?.CurrentVehicle?.VehicleDetails?.Stock;
                        if (!string.IsNullOrWhiteSpace(stock)) entry.LandingStock = stock.Trim();
                    }
                    pending = new PendingAcquisition(entry);
                    session[PendingKey] = pending;
                    session.Remove(RedirectKey);
                }

                QueueWrite(pending);
            }
            catch (Exception ex)
            {
                ReportFailure(ex);
            }
        }

        private static SessionAcquisition CaptureLanding(HttpRequestBase request, HttpSessionStateBase session)
        {
            var startedUtc = session[StartedUtcKey] as DateTime? ?? DateTime.UtcNow;
            var current = SessionAcquisitionAttribution.Capture(request, Guid.NewGuid(), startedUtc);
            var redirected = session[RedirectKey] as RedirectLanding;
            if (redirected == null || Uri.Compare(request.Url, redirected.Destination, UriComponents.HttpRequestUrl,
                UriFormat.UriEscaped, StringComparison.Ordinal) != 0)
                return current;

            redirected.Entry.LandingPath = current.LandingPath;
            return redirected.Entry;
        }

        private static bool TryGetLocalDestination(Uri source, string location, out Uri destination)
        {
            destination = null;
            return source != null && !string.IsNullOrEmpty(location) && Uri.TryCreate(source, location, out destination)
                && (destination.Scheme == Uri.UriSchemeHttp || destination.Scheme == Uri.UriSchemeHttps)
                && string.Equals(source.IdnHost, destination.IdnHost, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsNavigation(HttpRequestBase request)
        {
            if (!string.Equals(request.HttpMethod, "GET", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(request.Headers["X-Requested-With"], "XMLHttpRequest", StringComparison.OrdinalIgnoreCase)) return false;

            var destination = request.Headers["Sec-Fetch-Dest"];
            if (!string.IsNullOrEmpty(destination) && !string.Equals(destination, "document", StringComparison.OrdinalIgnoreCase)) return false;
            if (Contains(request.Headers["Sec-Purpose"], "prefetch") || Contains(request.Headers["Purpose"], "prefetch")) return false;

            return !SessionAcquisitionAttribution.IsCrawler(request.UserAgent);
        }

        private static bool Contains(string value, string term)
        {
            return value != null && value.IndexOf(term, StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private void QueueWrite(PendingAcquisition pending)
        {
            lock (pending)
            {
                if (pending.NextAttemptUtc > DateTime.UtcNow || !OutstandingWrites.Wait(0)) return;
                pending.NextAttemptUtc = DateTime.MaxValue;
            }

            try
            {
                queue(async token =>
                {
                    try
                    {
                        await WriteSlots.WaitAsync(token).ConfigureAwait(false);
                        try
                        {
                            await insert(pending.Entry, token).ConfigureAwait(false);
                            pending.Entry = null;
                        }
                        finally
                        {
                            WriteSlots.Release();
                        }
                    }
                    catch (Exception ex)
                    {
                        ScheduleRetry(pending);
                        ReportFailure(ex);
                    }
                    finally
                    {
                        OutstandingWrites.Release();
                    }
                });
            }
            catch
            {
                ScheduleRetry(pending);
                OutstandingWrites.Release();
                throw;
            }
        }

        private static void ScheduleRetry(PendingAcquisition pending)
        {
            lock (pending) pending.NextAttemptUtc = DateTime.UtcNow.AddSeconds(30);
        }

        private static void ReportFailure(Exception error)
        {
            var now = DateTime.UtcNow;
            var previous = Interlocked.Read(ref nextWarningUtcTicks);
            if (now.Ticks >= previous && Interlocked.CompareExchange(ref nextWarningUtcTicks, now.AddMinutes(1).Ticks, previous) == previous)
                Trace.TraceWarning("Session acquisition logging is unavailable ({0}).", error.GetType().Name);
        }

        private sealed class PendingAcquisition
        {
            internal PendingAcquisition(SessionAcquisition entry) { Entry = entry; }
            internal SessionAcquisition Entry { get; set; }
            internal DateTime NextAttemptUtc { get; set; }
        }

        private sealed class RedirectLanding
        {
            internal RedirectLanding(Uri destination, SessionAcquisition entry)
            {
                Destination = destination;
                Entry = entry;
            }
            internal Uri Destination { get; }
            internal SessionAcquisition Entry { get; }
        }
    }
}
