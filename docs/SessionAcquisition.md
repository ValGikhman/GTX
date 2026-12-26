# Session acquisition

GTX records the first public page visit for each ASP.NET session. Each row records the start time, landing path, referring domain, campaign attribution, and available browser, device, language, IP, and network provider data. A session that starts on a vehicle detail page also records the vehicle's stock number.

Session Acquisition uses the visitor address sent by Cloudflare when the IIS connection comes from a [published Cloudflare proxy range](https://www.cloudflare.com/ips/). If Cloudflare sends no usable visitor address, the IP field is blank. Direct visits use the address IIS sees. The report uses the original landing attribution even when a visitor opens another campaign during the same session.

## Setup

1. Run [CreateSessionAcquisition.sql](../Scripts/Sql/CreateSessionAcquisition.sql) against the intended GTX database before deploying. The script creates or upgrades the table and preserves existing records. The feature uses the existing GTX database connection.
2. For network provider names, extract the latest ASN Lite MMDB to `App_Data/dbip-asn-lite.mmdb`. Give the app pool read access and restart the app after placing or updating the file. This offline lookup provides the organization operating the IP network. A provider may appear under its registered company name, and VPN usage can show the VPN network. [Download DB-IP ASN Lite](https://db-ip.com/db/download/ip-to-asn-lite)
3. For country names, extract the Country Lite MMDB to `App_Data/dbip-country-lite.mmdb`. Give the app pool read access and restart the app after placing or updating it. The report estimates country from the saved IP when staff expand a row. New and historical sessions use the same lookup. A VPN can change the estimate. [Download DB-IP Country Lite](https://db-ip.com/db/download/ip-to-country-lite)

Country and network provider data are provided by [DB-IP](https://db-ip.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Include the DB-IP credit link on any web page that uses or displays these results. [DB-IP licensing terms](https://db-ip.com/db/lite.php)

## Ad links and reporting

Enable Google Ads auto-tagging. Give paid social destination links a platform, paid medium, and campaign. For example, use `https://usedcarscincinnati.com/Inventory/All?utm_source=facebook&utm_medium=paid_social&utm_campaign=winter_inventory`. Use the matching platform for Instagram or other social campaigns. Verify redirects preserve the tags. [Google Ads auto-tagging](https://support.google.com/google-ads/answer/3095550) [Campaign URL parameters](https://support.google.com/analytics/answer/10917952)

Without paid evidence, a recognized search referrer is treated as likely organic and a social referrer or `fbclid` as social. Visits with no usable tags or external referrer are reported as direct, which may include traffic whose referrer was omitted.

Open **Majordome > Session Acquisition** with the Majordome account. The chart and grid use the browser time zone for the inclusive date range, defaulting to today and the previous 29 days in that zone. Session timestamps are stored in UTC. The report uses UTC when it cannot identify the browser time zone. The chart shows Google Ads, Meta, and Other. Google Ads includes Google ad click IDs and Google traffic with paid campaign tags. Meta includes identified Facebook, Instagram, and other Meta traffic. Other includes Google organic search, other sources, and direct or unknown traffic.

The ad session totals show Google Ads and Meta Ads for the selected dates. Meta Ads requires an explicitly tagged Meta ad source or a Meta campaign with a paid medium. A Meta referrer or `fbclid` alone remains part of the broader Meta chart category. Each number counts new sessions on GTX. For total ad clicks, use the platform's reporting.

Select a slice or legend label to filter by traffic category, browser, device, or country. The Country legend opens as a dropdown ordered by session count, highest first. Filters work together and apply to expanded sessions. Select the same slice or legend label again to clear that filter. The chart counts show the full selected date range. The Country chart lists visits without a country match under Unknown.

The grid groups sessions by browser local date and traffic category. Each date with matching sessions shows Google Ads, Meta, and Other, with a zero count for categories that have no matches that day. Selecting a traffic category shows only that category. Expanded rows list visits newest first, then by source, campaign, and landing page when start times tie. Details include the local start time, source, landing page and stock when available, campaign, attribution signal, referring site, browser, device, and public IP. Country and network provider appear when available. The referring site comes from the request's referrer header. A same-site referrer on a Direct / unknown visit is labeled Internal navigation.

The manual SQL Server report uses UTC dates and shows the three traffic categories for each day with sessions. [ReportSessionAcquisition.sql](../Scripts/Sql/ReportSessionAcquisition.sql)

Grant raw session log access to staff who need it. If a 30-day IP retention policy is approved, this example clears older addresses and preserves the session rows. It can run as a scheduled SQL job.

```sql
UPDATE dbo.SessionAcquisition
SET ClientIp = NULL
WHERE StartedUtc < DATEADD(DAY, -30, SYSUTCDATETIME())
    AND ClientIp IS NOT NULL;
```
