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
    internal sealed class SessionAcquisitionLocation
    {
        private static readonly Lazy<Reader> Database = new Lazy<Reader>(OpenDatabase);
        private static int databaseWarningWritten;

        internal string CountryCode { get; private set; }
        internal string Region { get; private set; }
        internal string City { get; private set; }

        internal static SessionAcquisitionLocation Lookup(string clientIp)
        {
            if (!IPAddress.TryParse(clientIp, out var address) || IPAddress.IsLoopback(address)) return null;
            if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();

            try
            {
                var record = Database.Value?.Find<Dictionary<string, object>>(address);
                if (record == null) return null;

                var country = GetField<Dictionary<string, object>>(record, "country");
                var city = GetField<Dictionary<string, object>>(record, "city");
                var subdivisions = GetField<List<object>>(record, "subdivisions");
                var region = subdivisions != null && subdivisions.Count > 0
                    ? subdivisions[0] as Dictionary<string, object>
                    : null;

                return new SessionAcquisitionLocation
                {
                    CountryCode = Bound(GetField<string>(country, "iso_code"), 2),
                    Region = Bound(GetField<string>(GetField<Dictionary<string, object>>(region, "names"), "en"), 100),
                    City = Bound(GetField<string>(GetField<Dictionary<string, object>>(city, "names"), "en"), 120)
                };
            }
            catch (Exception ex)
            {
                if (Interlocked.Exchange(ref databaseWarningWritten, 1) == 0)
                    Trace.TraceWarning("Session acquisition location lookup is unavailable ({0}).", ex.GetType().Name);
                return null;
            }
        }

        private static Reader OpenDatabase()
        {
            const string fileName = "dbip-city-lite.mmdb";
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
