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
        private static readonly Lazy<Reader> NetworkDatabase = new Lazy<Reader>(() => OpenDatabase("dbip-asn-lite.mmdb"));
        private static readonly Lazy<Reader> CountryDatabase = new Lazy<Reader>(() => OpenDatabase("dbip-country-lite.mmdb"));
        private static int networkWarningWritten;
        private static int countryWarningWritten;

        internal static string LookupNetworkProvider(string clientIp)
        {
            var address = ParseLookupAddress(clientIp);
            if (address == null) return null;

            var network = FindRecord(NetworkDatabase, address, "network provider", ref networkWarningWritten);
            return Bound(ReadField<string>(network, "autonomous_system_organization"), 200);
        }

        internal static string LookupCountry(string clientIp)
        {
            var address = ParseLookupAddress(clientIp);
            // Older records can contain a Cloudflare proxy address instead of the visitor's address.
            if (address == null || SessionAcquisitionClientIp.IsCloudflareProxy(address)) return null;

            var record = FindRecord(CountryDatabase, address, "country", ref countryWarningWritten);
            var country = ReadField<Dictionary<string, object>>(record, "country");
            var names = ReadField<Dictionary<string, object>>(country, "names");
            return ReadField<string>(names, "en");
        }

        private static IPAddress ParseLookupAddress(string clientIp)
        {
            if (!IPAddress.TryParse(clientIp, out var address)) return null;
            if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
            return IPAddress.IsLoopback(address) ? null : address;
        }

        private static Dictionary<string, object> FindRecord(Lazy<Reader> database, IPAddress address, string lookupName,
            ref int warningWritten)
        {
            try
            {
                return database.Value?.Find<Dictionary<string, object>>(address);
            }
            catch (Exception ex)
            {
                if (Interlocked.Exchange(ref warningWritten, 1) == 0)
                    Trace.TraceWarning("Session acquisition {0} lookup is unavailable ({1}).", lookupName, ex.GetType().Name);
                return null;
            }
        }

        private static T ReadField<T>(Dictionary<string, object> record, string key) where T : class
        {
            return record != null && record.TryGetValue(key, out var value) ? value as T : null;
        }

        private static Reader OpenDatabase(string fileName)
        {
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
