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
    internal sealed class SessionAcquisitionIpInfo
    {
        private static readonly Lazy<Reader> CityDatabase = new Lazy<Reader>(() => OpenDatabase("dbip-city-lite.mmdb"));
        private static readonly Lazy<Reader> NetworkDatabase = new Lazy<Reader>(() => OpenDatabase("dbip-asn-lite.mmdb"));
        private static int cityWarningWritten;
        private static int networkWarningWritten;

        internal string CountryCode { get; private set; }
        internal string Region { get; private set; }
        internal string City { get; private set; }
        internal string NetworkProvider { get; private set; }

        internal static SessionAcquisitionIpInfo Lookup(string clientIp)
        {
            if (!IPAddress.TryParse(clientIp, out var address)) return null;
            if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
            if (IPAddress.IsLoopback(address)) return null;

            var location = Find(CityDatabase, address, "location", ref cityWarningWritten);
            var network = Find(NetworkDatabase, address, "network provider", ref networkWarningWritten);
            if (location == null && network == null) return null;

            var country = GetField<Dictionary<string, object>>(location, "country");
            var city = GetField<Dictionary<string, object>>(location, "city");
            var subdivisions = GetField<List<object>>(location, "subdivisions");
            var region = subdivisions != null && subdivisions.Count > 0
                ? subdivisions[0] as Dictionary<string, object>
                : null;

            return new SessionAcquisitionIpInfo
            {
                CountryCode = Bound(GetField<string>(country, "iso_code"), 2),
                Region = Bound(GetField<string>(GetField<Dictionary<string, object>>(region, "names"), "en"), 100),
                City = Bound(GetField<string>(GetField<Dictionary<string, object>>(city, "names"), "en"), 120),
                NetworkProvider = Bound(GetField<string>(network, "autonomous_system_organization"), 200)
            };
        }

        private static Dictionary<string, object> Find(Lazy<Reader> database, IPAddress address, string lookup, ref int warningWritten)
        {
            try
            {
                return database.Value?.Find<Dictionary<string, object>>(address);
            }
            catch (Exception ex)
            {
                if (Interlocked.Exchange(ref warningWritten, 1) == 0)
                    Trace.TraceWarning("Session acquisition {0} lookup is unavailable ({1}).", lookup, ex.GetType().Name);
                return null;
            }
        }

        private static Reader OpenDatabase(string fileName)
        {
            var path = HostingEnvironment.MapPath("~/App_Data/" + fileName)
                ?? Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "App_Data", fileName);
            return File.Exists(path) ? new Reader(path, FileAccessMode.MemoryMapped) : null;
        }

        private static T GetField<T>(Dictionary<string, object> record, string name) where T : class
        {
            return record != null && record.TryGetValue(name, out var field) ? field as T : null;
        }

        private static string Bound(string value, int maxLength)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            var trimmed = value.Trim();
            return trimmed.Length <= maxLength ? trimmed : trimmed.Substring(0, maxLength);
        }
    }
}
