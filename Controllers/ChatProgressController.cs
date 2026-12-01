using GTX.Common;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Runtime.Caching;
using System.Web.Mvc;
using System.Web.SessionState;

namespace GTX.Controllers
{
    [SessionState(SessionStateBehavior.Disabled)]
    public sealed class ChatProgressController : Controller
    {
        private const string Prefix = "GTX:ChatMarketProgress:";
        private const int CrewMessageCapacity = 100;
        private static readonly TimeSpan CrewMessageLifetime = TimeSpan.FromMinutes(5);
        private static readonly object CrewMessageLock = new object();
        private static readonly List<CrewMessage> CrewMessages = new List<CrewMessage>();

        private sealed class CrewMessage
        {
            public string Id { get; set; }
            public string Text { get; set; }
            public long PublishedAt { get; set; }
        }

        [HttpGet]
        public ActionResult Market(string id)
        {
            Response.Cache.SetNoStore();
            var progress = Guid.TryParseExact(id, "N", out var requestId)
                ? MemoryCache.Default.Get(Prefix + requestId.ToString("N"))
                : null;
            return Json(progress ?? false, JsonRequestBehavior.AllowGet);
        }

        [HttpGet]
        public ActionResult Crew(long? since, int? roleId)
        {
            Response.Cache.SetNoStore();
            if (!ChatBotSettings.Enabled) return HttpNotFound();
            var role = SiteAccess.Current(Request);
            if (!SiteAccess.CanReceiveCrewMessages(role) || role.Id != roleId)
                return new HttpStatusCodeResult(HttpStatusCode.Forbidden);
            if (since.GetValueOrDefault() <= 0) return new HttpStatusCodeResult(HttpStatusCode.BadRequest);

            lock (CrewMessageLock)
            {
                PruneExpiredCrewMessages(DateTimeOffset.UtcNow);
                var messages = CrewMessages.Where(message => message.PublishedAt >= since.Value)
                    .Select(message => new { id = message.Id, text = message.Text }).ToArray();
                return Json(messages, JsonRequestBehavior.AllowGet);
            }
        }

        internal static void PublishCrewMessage(string text)
        {
            lock (CrewMessageLock)
            {
                var now = DateTimeOffset.UtcNow;
                PruneExpiredCrewMessages(now);
                if (CrewMessages.Count == CrewMessageCapacity) CrewMessages.RemoveAt(0);
                CrewMessages.Add(new CrewMessage
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = text,
                    PublishedAt = now.ToUnixTimeMilliseconds()
                });
            }
        }

        private static void PruneExpiredCrewMessages(DateTimeOffset now)
        {
            var cutoff = now.Subtract(CrewMessageLifetime).ToUnixTimeMilliseconds();
            CrewMessages.RemoveAll(message => message.PublishedAt < cutoff);
        }

        internal static void StartMarket(Guid? requestId)
        {
            Start(requestId, true);
        }

        internal static void StartMarketAppraisal(Guid? requestId)
        {
            Start(requestId, "market-appraisal");
        }

        internal static void StartCarGurus(Guid? requestId)
        {
            Start(requestId, "cargurus");
        }

        internal static void StartDataOne(Guid? requestId)
        {
            Start(requestId, "dataone");
        }

        private static void Start(Guid? requestId, object progress)
        {
            if (requestId.HasValue)
                MemoryCache.Default.Set(Prefix + requestId.Value.ToString("N"), progress, DateTimeOffset.UtcNow.AddMinutes(1));
        }

        internal static void Clear(Guid? requestId)
        {
            if (requestId.HasValue)
                MemoryCache.Default.Remove(Prefix + requestId.Value.ToString("N"));
        }
    }
}
