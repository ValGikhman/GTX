using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;
using System.Web.Hosting;
using MaxMind.Db;

namespace GTX.Common
{
    internal static class SessionAcquisitionIpInfo
    {
        private static readonly Lazy<Reader> NetworkDatabase = new Lazy<Reader>(OpenNetworkDatabase);
        private static int networkWarningWritten;

        internal static string LookupNetworkProvider(string clientIp)
        {
            if (!IPAddress.TryParse(clientIp, out var address)) return null;
            if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
            if (IPAddress.IsLoopback(address)) return null;

            try
            {
                var network = NetworkDatabase.Value?.Find<Dictionary<string, object>>(address);
                return network != null && network.TryGetValue("autonomous_system_organization", out var organization)
                    ? Bound(organization as string, 200)
                    : null;
            }
            catch (Exception ex)
            {
                if (Interlocked.Exchange(ref networkWarningWritten, 1) == 0)
                    Trace.TraceWarning("Session acquisition network provider lookup is unavailable ({0}).", ex.GetType().Name);
                return null;
            }
        }

        private static Reader OpenNetworkDatabase()
        {
            const string fileName = "dbip-asn-lite.mmdb";
            var path = HostingEnvironment.MapPath("~/App_Data/" + fileName)
                ?? Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "App_Data", fileName);
            return File.Exists(path) ? new Reader(path, FileAccessMode.MemoryMapped) : null;
        }

        private static string Bound(string value, int maxLength)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            var trimmed = value.Trim();
            return trimmed.Length <= maxLength ? trimmed : trimmed.Substring(0, maxLength);
        }
    }
}
