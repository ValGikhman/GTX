# Session acquisition

GTX records the first public page visit for each ASP.NET session. Each row records the start time, landing path, referring domain, campaign attribution, and available browser, device, language, IP, and location data.

Session Acquisition uses the visitor address sent by Cloudflare when the IIS connection comes from a [published Cloudflare proxy range](https://www.cloudflare.com/ips/). If Cloudflare sends no usable visitor address, the IP field is blank. Direct visits use the address IIS sees. The report uses the original landing attribution even when a visitor opens another campaign during the same session.

## Setup

1. Run [CreateSessionAcquisition.sql](../Scripts/Sql/CreateSessionAcquisition.sql) against the intended GTX database before deploying the application version with session logging. The script can run again without overwriting records. The feature uses the existing GTX database connection.
2. For approximate country, region, and city, extract the latest MMDB download to `App_Data/dbip-city-lite.mmdb` before starting the app. Give the IIS app pool read access. Restart the app after replacing the database so it opens the new copy. Location may be blank without a matching IP, and VPNs or proxies can affect the estimate. [Download DB-IP City Lite](https://db-ip.com/db/download/ip-to-city-lite)

Location data is provided by [IP Geolocation by DB-IP](https://db-ip.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Include the DB-IP credit link on any web page that uses or displays the location results. [DB-IP licensing terms](https://db-ip.com/db/lite.php)

## Ad links and reporting

Enable Google Ads auto-tagging. Give paid social destination links a platform, paid medium, and campaign. For example, use `https://usedcarscincinnati.com/Inventory/All?utm_source=facebook&utm_medium=paid_social&utm_campaign=winter_inventory`. Use the matching platform for Instagram or other social campaigns. Verify redirects preserve the tags. [Google Ads auto-tagging](https://support.google.com/google-ads/answer/3095550) [Campaign URL parameters](https://support.google.com/analytics/answer/10917952)

Without paid evidence, a recognized search referrer is treated as likely organic and a social referrer or `fbclid` as social. Visits with no usable tags or external referrer are reported as direct, which may include traffic whose referrer was omitted.

Open **Majordome > Session Acquisition** with the Majordome account. The chart and grid use the same start and end dates in UTC, and both dates are inclusive. The chart groups all matching sessions by attribution signal, which is how GTX detected where a visit came from. Use the chart type menu to change the view. The grid shows up to 500 daily breakdown rows. The page defaults to today and the previous 29 calendar days. Expand a row to see its campaign, attribution signal, and individual sessions. Individual details can include the referring site, browser, device, approximate location, and IP address. [ReportSessionAcquisition.sql](../Scripts/Sql/ReportSessionAcquisition.sql) is also available for querying the same aggregates directly in SQL Server.

Grant raw session log access to staff who need it. If a 30-day IP retention policy is approved, this example clears older addresses and preserves the session rows. It can run as a scheduled SQL job.

```sql
UPDATE dbo.SessionAcquisition
SET ClientIp = NULL
WHERE StartedUtc < DATEADD(DAY, -30, SYSUTCDATETIME())
    AND ClientIp IS NOT NULL;
```
