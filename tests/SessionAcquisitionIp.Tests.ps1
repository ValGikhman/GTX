# Run after building GTX, using Windows PowerShell (.NET Framework).
$ErrorActionPreference = 'Stop'
$binPath = Join-Path (Split-Path $PSScriptRoot -Parent) 'bin'
$assembly = [Reflection.Assembly]::LoadFrom((Join-Path $binPath 'GTX.dll'))
$attribution = $assembly.GetType('GTX.Common.SessionAcquisitionAttribution', $true)
$capture = $attribution.GetMethod('Capture', [Reflection.BindingFlags]'NonPublic, Static')
$clientIp = $capture.ReturnType.GetProperty('ClientIp', [Reflection.BindingFlags]'NonPublic, Instance')

Add-Type -ReferencedAssemblies System.Web.dll -TypeDefinition @'
using System;
using System.Collections.Specialized;
using System.Web;

public sealed class SessionAcquisitionTestRequest : HttpRequestBase
{
    private readonly string peer;
    private readonly NameValueCollection headers = new NameValueCollection();
    private readonly NameValueCollection query = new NameValueCollection();

    public SessionAcquisitionTestRequest(string peer) { this.peer = peer; }
    public override NameValueCollection Headers { get { return headers; } }
    public override NameValueCollection QueryString { get { return query; } }
    public override string UserHostAddress { get { return peer; } }
    public override string Path { get { return "/"; } }
    public override Uri Url { get { return new Uri("https://example.test/"); } }
    public override Uri UrlReferrer { get { return null; } }
    public override string[] UserLanguages { get { return null; } }
    public override string UserAgent { get { return null; } }
}
'@

function Assert-ClientIp {
    param(
        [string]$Case,
        [string]$Peer,
        $Expected,
        [string[]]$ConnectingIp = @(),
        [string]$ConnectingIpv6
    )
    $request = [SessionAcquisitionTestRequest]::new($Peer)
    foreach ($value in $ConnectingIp) { $request.Headers.Add('CF-Connecting-IP', $value) }
    if ($ConnectingIpv6) { $request.Headers.Add('CF-Connecting-IPv6', $ConnectingIpv6) }
    $request.Headers.Add('X-Forwarded-For', '192.0.2.100')
    $record = $capture.Invoke($null, @($request, [Guid]::NewGuid(), [DateTime]::UtcNow))
    $actual = $clientIp.GetValue($record)
    if ($actual -cne $Expected) { throw "$Case expected [$Expected] but got [$actual]." }
}

Assert-ClientIp 'Direct visit ignores spoofed forwarding' '198.51.100.7' '198.51.100.7' '203.0.113.7'
Assert-ClientIp 'Cloudflare IPv4' '104.22.151.133' '203.0.113.7' '203.0.113.7'
Assert-ClientIp 'Cloudflare IPv6' '2606:4700::1234' '203.0.113.7' '203.0.113.7'
Assert-ClientIp 'Cloudflare mapped IPv4' '::ffff:104.22.151.133' '203.0.113.7' '203.0.113.7'
Assert-ClientIp 'Cloudflare accepts IPv6 visitor' '104.23.255.255' '2001:db8::1' '2001:DB8::1'
Assert-ClientIp 'Outside Cloudflare published ranges' '104.28.0.1' '104.28.0.1' '203.0.113.7'
Assert-ClientIp 'Outside Cloudflare IPv6 prefix' '2a06:98c8::1' '2a06:98c8::1' '203.0.113.7'
Assert-ClientIp 'Pseudo IPv4 restores IPv6 visitor' '104.24.0.1' '2001:db8::1' '241.0.0.1' '2001:db8::1'
Assert-ClientIp 'IPv6 override only applies to Pseudo IPv4' '104.24.0.1' '203.0.113.7' '203.0.113.7' '2001:db8::1'
Assert-ClientIp 'Cloudflare without visitor header' '104.22.151.133' $null
Assert-ClientIp 'Cloudflare worker placeholder' '104.22.151.133' $null '2a06:98c0:3600::103'
Assert-ClientIp 'Pseudo IPv4 without a usable IPv6 visitor' '104.22.151.133' $null '241.0.0.1' '203.0.113.7'
Assert-ClientIp 'Repeated visitor headers' '104.22.151.133' $null @('203.0.113.7', '203.0.113.8')

foreach ($invalid in '203.0.113.7,203.0.113.8', '127.1', '0x7f000001', '[2001:db8::1]:443', 'fe80::1%5') {
    Assert-ClientIp "Invalid visitor header $invalid" '104.22.151.133' $null $invalid
}

Write-Output 'PASS: Session Acquisition records the client IP from trusted Cloudflare peers and ignores untrusted or unusable forwarding.'
