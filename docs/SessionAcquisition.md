# Session acquisition

GTX records the first public page visit for each ASP.NET session. Each row records the start time, landing path, referring domain, campaign attribution, and available browser, device, language, IP, location, and network provider data. A session that starts on a vehicle detail page also records the vehicle's stock number.

Session Acquisition uses the visitor address sent by Cloudflare when the IIS connection comes from a [published Cloudflare proxy range](https://www.cloudflare.com/ips/). If Cloudflare sends no usable visitor address, the IP field is blank. Direct visits use the address IIS sees. The report uses the original landing attribution even when a visitor opens another campaign during the same session.

## Setup

1. Run [CreateSessionAcquisition.sql](../Scripts/Sql/CreateSessionAcquisition.sql) against the intended GTX database before deploying. The script creates or upgrades the table and preserves existing records. The feature uses the existing GTX database connection.
2. For approximate country, region, and city, extract the latest MMDB download to `App_Data/dbip-city-lite.mmdb` before starting the app. Give the IIS app pool read access. Restart the app after replacing the database so it opens the new copy. Location may be blank without a matching IP, and VPNs or proxies can affect the estimate. [Download DB-IP City Lite](https://db-ip.com/db/download/ip-to-city-lite)
3. For network provider names, extract the latest ASN Lite MMDB to `App_Data/dbip-asn-lite.mmdb`. Give the app pool read access and restart the app after placing or updating the file. This offline lookup provides the organization operating the IP network. A provider may appear under its registered company name, and VPN usage can show the VPN network. [Download DB-IP ASN Lite](https://db-ip.com/db/download/ip-to-asn-lite)

Location and network provider data are provided by [IP Geolocation by DB-IP](https://db-ip.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Include the DB-IP credit link on any web page that uses or displays these results. [DB-IP licensing terms](https://db-ip.com/db/lite.php)

## Ad links and reporting

Enable Google Ads auto-tagging. Give paid social destination links a platform, paid medium, and campaign. For example, use `https://usedcarscincinnati.com/Inventory/All?utm_source=facebook&utm_medium=paid_social&utm_campaign=winter_inventory`. Use the matching platform for Instagram or other social campaigns. Verify redirects preserve the tags. [Google Ads auto-tagging](https://support.google.com/google-ads/answer/3095550) [Campaign URL parameters](https://support.google.com/analytics/answer/10917952)

Without paid evidence, a recognized search referrer is treated as likely organic and a social referrer or `fbclid` as social. Visits with no usable tags or external referrer are reported as direct, which may include traffic whose referrer was omitted.

Open **Majordome > Session Acquisition** with the Majordome account. The chart and grid use the same inclusive UTC date range, defaulting to today and the previous 29 days. The chart shows Google Ads, Meta, and Other. Google Ads includes Google ad click IDs and Google traffic with paid campaign tags. Meta includes identified Facebook, Instagram, and other Meta traffic. Other includes Google organic search, other sources, and direct or unknown traffic.

Select a donut slice to filter the grid. Each category is broken down by UTC date, source, and landing page, with separate rows for different landing stocks. The grid shows up to 500 groups. Expanded rows show each visit's campaign, attribution signal, referring site, browser, device, estimated location, public IP, and available network provider. [ReportSessionAcquisition.sql](../Scripts/Sql/ReportSessionAcquisition.sql) queries the same groups in SQL Server.

Grant raw session log access to staff who need it. If a 30-day IP retention policy is approved, this example clears older addresses and preserves the session rows. It can run as a scheduled SQL job.

```sql
UPDATE dbo.SessionAcquisition
SET ClientIp = NULL
WHERE StartedUtc < DATEADD(DAY, -30, SYSUTCDATETIME())
    AND ClientIp IS NOT NULL;
```
