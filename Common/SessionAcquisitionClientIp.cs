using System;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using System.Web;

namespace GTX.Common
{
    internal static class SessionAcquisitionClientIp
    {
        // Origin proxy ranges published at https://www.cloudflare.com/ips/
        private static readonly (byte[] Address, int PrefixLength)[] CloudflareNetworks =
        {
            Network("103.21.244.0", 22),
            Network("103.22.200.0", 22),
            Network("103.31.4.0", 22),
            Network("104.16.0.0", 13),
            Network("104.24.0.0", 14),
            Network("108.162.192.0", 18),
            Network("131.0.72.0", 22),
            Network("141.101.64.0", 18),
            Network("162.158.0.0", 15),
            Network("172.64.0.0", 13),
            Network("173.245.48.0", 20),
            Network("188.114.96.0", 20),
            Network("190.93.240.0", 20),
            Network("197.234.240.0", 22),
            Network("198.41.128.0", 17),
            Network("2400:cb00::", 32),
            Network("2606:4700::", 32),
            Network("2803:f800::", 32),
            Network("2405:b500::", 32),
            Network("2405:8100::", 32),
            Network("2a06:98c0::", 29),
            Network("2c0f:f248::", 32)
        };

        private static readonly IPAddress CloudflareWorkerAddress = IPAddress.Parse("2a06:98c0:3600::103");
        private static readonly Regex AddressLiteral = new Regex(@"\A[0-9a-fA-F:.]{1,45}\z", RegexOptions.CultureInvariant);

        internal static string Read(HttpRequestBase request)
        {
            var peer = ParseAddress(request.UserHostAddress);
            if (peer == null || !IsCloudflareProxy(peer)) return peer?.ToString();

            // Cloudflare Pseudo IPv4 can replace the visitor's IPv6 address with a Class E address.
            var visitor = ReadHeader(request, "CF-Connecting-IP");
            if (visitor?.AddressFamily == AddressFamily.InterNetwork && visitor.GetAddressBytes()[0] >= 240)
            {
                visitor = ReadHeader(request, "CF-Connecting-IPv6");
                if (visitor?.AddressFamily != AddressFamily.InterNetworkV6) return null;
            }

            return CloudflareWorkerAddress.Equals(visitor) ? null : visitor?.ToString();
        }

        private static IPAddress ReadHeader(HttpRequestBase request, string name)
        {
            var values = request.Headers.GetValues(name);
            return values?.Length == 1 ? ParseAddress(values[0]) : null;
        }

        private static IPAddress ParseAddress(string value)
        {
            value = value?.Trim();
            if (value == null || !AddressLiteral.IsMatch(value) ||
                !IPAddress.TryParse(value, out var address)) return null;
            if (address.AddressFamily == AddressFamily.InterNetwork && address.ToString() != value) return null;
            return address.IsIPv4MappedToIPv6 ? address.MapToIPv4() : address;
        }

        private static (byte[] Address, int PrefixLength) Network(string address, int prefixLength)
        {
            return (IPAddress.Parse(address).GetAddressBytes(), prefixLength);
        }

        internal static bool IsCloudflareProxy(IPAddress peer)
        {
            var address = peer.GetAddressBytes();
            foreach (var network in CloudflareNetworks)
            {
                if (InNetwork(address, network.Address, network.PrefixLength)) return true;
            }
            return false;
        }

        private static bool InNetwork(byte[] address, byte[] network, int prefixLength)
        {
            if (address.Length != network.Length) return false;
            var fullBytes = prefixLength / 8;
            for (var i = 0; i < fullBytes; i++)
            {
                if (address[i] != network[i]) return false;
            }

            var remainingBits = prefixLength % 8;
            return remainingBits == 0 || ((address[fullBytes] ^ network[fullBytes]) >> (8 - remainingBits)) == 0;
        }
    }
}
