/*
    Run against the GTX database after applying CreateSessionAcquisition.sql.
    Edit the two dates to choose a UTC reporting window. The default covers
    today and the previous 29 calendar days. The end date is exclusive.
    Each UTC date with sessions includes all three traffic categories.
*/

DECLARE @TodayUtc DATE = CONVERT(DATE, SYSUTCDATETIME());
DECLARE @StartDateUtc DATE = DATEADD(DAY, -29, @TodayUtc);
DECLARE @EndDateUtcExclusive DATE = DATEADD(DAY, 1, @TodayUtc);

IF @StartDateUtc >= @EndDateUtcExclusive
    THROW 51000, 'The start date must precede the exclusive end date.', 1;

WITH DailyCounts AS (
    SELECT
        CONVERT(DATE, StartedUtc) AS DateUtc,
        COUNT_BIG(CASE WHEN TrafficChannel = 'google_ads' THEN 1 END) AS GoogleAdsSessions,
        COUNT_BIG(CASE WHEN TrafficChannel = 'meta' THEN 1 END) AS MetaSessions,
        COUNT_BIG(CASE WHEN TrafficChannel = 'other' THEN 1 END) AS OtherSessions
    FROM dbo.SessionAcquisition
    WHERE StartedUtc >= @StartDateUtc
        AND StartedUtc < @EndDateUtcExclusive
    GROUP BY CONVERT(DATE, StartedUtc)
)
SELECT daily.DateUtc, category.TrafficChannel, category.TrafficCategory, category.Sessions
FROM DailyCounts AS daily
CROSS APPLY (VALUES
    (1, 'google_ads', 'Google Ads', daily.GoogleAdsSessions),
    (2, 'meta', 'Meta', daily.MetaSessions),
    (3, 'other', 'Other', daily.OtherSessions)
) AS category(SortOrder, TrafficChannel, TrafficCategory, Sessions)
ORDER BY daily.DateUtc DESC, category.SortOrder;
